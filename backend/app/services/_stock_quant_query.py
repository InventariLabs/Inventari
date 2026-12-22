"""Stock read operations: the lot and owner rules, the shelves, what picking plans from.

Read-only, kept apart from the write-side ``_stock_quant_ops`` so catalog
browse endpoints can depend on this lighter surface without pulling in the
draw and the movement pass. Everything here reads the records — directly or
through ``stock_quants_from_records`` — and the reservation rows; the quant
table is gone.
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Mapping, Sequence
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy import ColumnElement, Row, func, literal_column, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import PickGroupDTO, ShelfContentsDTO
from app.core.db_utils import in_ids
from app.core.exceptions import ServiceRejectionError
from app.core.module_ownership import outside_module_products
from app.core.open_package import is_marked_open
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.stock_lot import (
    LotStatus,
    StockLot,
    effective_status_expression,
)
from app.services.analytics._common import org_today_async
from app.services.stock_strategy import resolve_removal_strategy


def earliest_lot_date(*fallbacks: Any) -> Any:
    """The date FEFO orders a batch by.

    ``use_by_date`` (food safety) and ``expiry_date`` (quality) both count
    and the earlier one triggers first; a batch with only one of them is
    ordered by that one. *fallbacks* are the dates to read when the batch
    has none (a record's own date). Undated stock has none, and callers
    sort it last.
    """
    return func.coalesce(
        func.least(StockLot.use_by_date, StockLot.expiry_date),
        StockLot.use_by_date,
        StockLot.expiry_date,
        *fallbacks,
    )


def active_lot_predicate(lot_column: Any, today: date) -> ColumnElement[bool]:
    """OR predicate: stock is consumable when it has no lot or an ACTIVE lot.

    Shared by the picking/strategy reads — quarantined/held/recalled
    lots must never be picked, and neither must one past its date. The date
    is read through ``effective_status_expression`` rather than the column,
    because nothing ever wrote EXPIRED into the column: FEFO hands out the
    earliest date first, which is precisely the wrong answer once that date
    has gone by.

    *lot_column* is the batch of whatever is being filtered — a record's
    (``Item.lot_id``) for a draw planned from the records. *today* is the
    organization's day: a batch is good until the end of its date where the
    organization is, not where the server is.
    """
    active_lot_ids = (
        select(StockLot.id)
        .where(effective_status_expression(today) == LotStatus.ACTIVE.value)
        .scalar_subquery()
    )
    return or_(
        lot_column.is_(None),
        lot_column.in_(active_lot_ids),
    )


async def assert_lot_consumable_async(
    db: AsyncSession, lot_id: UUID, organization_id: UUID | None = None
) -> None:
    """Refuse a lot that is not ACTIVE, naming the status that blocks it.

    The twin of ``active_lot_predicate`` for the path that names one lot
    instead of searching for candidates. A predicate can only narrow a
    search, and an operator typing a batch number is not searching — so the
    same rule has to be asked as a question here, or it holds on one path
    and not on the other.

    ``organization_id`` scopes the lookup. Without it the fetch was by bare
    id, and the message names the batch: someone guessing an id learned that
    the row exists, what another organization calls it, and what state it is
    in. Outside this organization the answer is the same as for a lot that
    does not exist — nothing.

    A deleted lot is not this function's business: the caller
    is about to find no records of it anyway, and says so better.
    """
    conditions = [StockLot.id == lot_id]
    if organization_id is not None:
        conditions.append(StockLot.organization_id == organization_id)
    lot = await db.scalar(select(StockLot).where(*conditions))
    if lot is None:
        return
    today = (
        await org_today_async(db, organization_id)
        if organization_id is not None
        else datetime.now(UTC).date()
    )
    status = lot.effective_status_at(today)
    if status != LotStatus.ACTIVE:
        raise ServiceRejectionError(
            'stock_lot_not_consumable', lot=lot.name, status=status
        )


def owner_predicate(owner_id: UUID | None, owner_column: Any) -> ColumnElement[bool]:
    """Owner filter: default (None) = own stock only (``owner_id IS NULL``).

    Pass a partner UUID to consume consignment stock owned by that partner.
    *owner_column* is the owner of whatever is being filtered — a record's
    for a draw.
    """
    return cast(
        ColumnElement[bool],
        owner_column.is_(None) if owner_id is None else owner_column == owner_id,
    )


async def list_quants_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID | None = None,
    storage_location_id: UUID | None = None,
    product_template_ids: list[UUID] | None = None,
    storage_location_ids: list[UUID] | None = None,
    drawable_only: bool = False,
    hidden_tags: set[str] | None = None,
) -> list[Row[Any]]:
    """What stands on the shelves, as the records tell it.

    One row per product, shelf, batch and owner, read from
    ``stock_quants_from_records``: the live records summed per group, with
    the group's reservation rows beside them. The rows carry the columns the
    quant table had, so a reader that once read the table reads them the
    same way. ``id`` is the group's: nothing may write or lock by it.

    A record standing on no shelf would make a row no shelf holds. The
    schema forbids such a record today (``items.storage_location_id`` is
    NOT NULL); the filter keeps it away from every reader of availability if
    that ever changes.

    ``product_template_ids`` is the batch twin of ``product_template_id``
    (callers resolving many templates must not issue one query each), and
    ``storage_location_ids`` the same twin of ``storage_location_id``.

    ``drawable_only`` keeps out the batches a draw refuses — held,
    quarantined, recalled or past their date (``active_lot_predicate``) —
    for a reader that promises what can be taken, so that its answer and the
    draw's agree. Asked of no place, it keeps out the places at a partner
    too, which a draw that names no place passes over.
    """
    from app.models.stock_quants_from_records import stock_quants_from_records
    from app.services.storage._partners import not_at_a_partner

    view = stock_quants_from_records
    stmt = select(view).where(
        view.c.organization_id == organization_id,
        view.c.storage_location_id.is_not(None),
        outside_module_products(
            view.c.product_template_id, organization_id, hidden_tags
        ),
    )
    if drawable_only:
        stmt = stmt.where(
            active_lot_predicate(
                view.c.lot_id, await org_today_async(db, organization_id)
            )
        )
        if not storage_location_id and storage_location_ids is None:
            stmt = stmt.where(
                not_at_a_partner(organization_id, view.c.storage_location_id)
            )
    if product_template_id:
        stmt = stmt.where(view.c.product_template_id == product_template_id)
    elif product_template_ids:
        stmt = stmt.where(in_ids(view.c.product_template_id, product_template_ids))
    if storage_location_id:
        stmt = stmt.where(view.c.storage_location_id == storage_location_id)
    elif storage_location_ids is not None:
        stmt = stmt.where(in_ids(view.c.storage_location_id, storage_location_ids))
    return list((await db.execute(stmt)).all())


async def quantities_by_shelf_async(
    db: AsyncSession,
    organization_id: UUID,
    storage_location_ids: list[UUID] | None = None,
    hidden_tags: set[str] | None = None,
) -> dict[UUID, dict[UUID, Decimal]]:
    """Shelf -> product -> quantity, summed in the database.

    What a fill is computed from: the groups of :func:`list_quants_async`
    added up per shelf and product, batches and owners together. Reading
    every group to add them up in Python cost a second for one zone at a
    hundred thousand products and held every group in memory for the
    organization's overview. ``storage_location_ids`` narrows to those
    shelves; ``None`` is the whole organization.
    """
    from app.models.stock_quants_from_records import stock_quants_from_records

    view = stock_quants_from_records
    stmt = select(
        view.c.storage_location_id,
        view.c.product_template_id,
        func.sum(view.c.quantity),
    ).where(
        view.c.organization_id == organization_id,
        view.c.storage_location_id.is_not(None),
        view.c.product_template_id.is_not(None),
        outside_module_products(
            view.c.product_template_id, organization_id, hidden_tags
        ),
    )
    if storage_location_ids is not None:
        stmt = stmt.where(in_ids(view.c.storage_location_id, storage_location_ids))
    stmt = stmt.group_by(view.c.storage_location_id, view.c.product_template_id)
    shelves: dict[UUID, dict[UUID, Decimal]] = {}
    for shelf, template_id, quantity in (await db.execute(stmt)).all():
        shelves.setdefault(shelf, {})[template_id] = quantity or Decimal('0')
    return shelves


async def _anchor_id_for_group_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    storage_location_id: UUID,
) -> UUID | None:
    """The row that locks this group — or None, for a shelf nothing stocked.

    An anchor is created when the first write locks its group, so a group
    seen read-only may have none. The pick line takes None and keeps the
    lot: nothing breaks, the line simply cannot be matched by group yet.
    """
    from app.models.stock_anchor import StockAnchor

    return cast(
        UUID | None,
        await db.scalar(
            select(StockAnchor.id).where(
                StockAnchor.organization_id == organization_id,
                StockAnchor.product_template_id == product_template_id,
                StockAnchor.storage_location_id == storage_location_id,
            )
        ),
    )


async def find_best_pick_group_for_picking_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    storage_location_id: UUID | None = None,
    owner_id: UUID | None = None,
    *,
    except_document_id: UUID | None = None,
) -> PickGroupDTO | None:
    """The group and lot picking plans from: the shelf the product's strategy reaches first.

    The answer comes from ``stock_quants_from_records`` — the records'
    side of the world, where the availability a picker needs is counted.
    FIFO orders by the group's oldest record; FEFO by the earliest date of
    its batch, undated stock last, the group's oldest record breaking a
    tie — the same two orders the draw itself follows, so the batch a
    picker is sent to is the batch the draw would take. A lot that is not
    ACTIVE is no more pickable here than it was there, and a shelf the
    caller did not ask for is excluded the same way.

    *except_document_id* is the document this line will be picked for. Its
    own reservation rows are not counted against it: confirmation holds the
    strategy's first lot for the document, and reading that hold as
    somebody else's would send the picker to the next lot with the document
    holding the first one. Every other document's holds still count, as
    they do in the draw plan and in the lot-capacity check.
    """
    from app.models.product_template import ProductTemplate
    from app.models.stock_anchor import StockAnchor
    from app.models.stock_quants_from_records import stock_quants_from_records
    from app.models.stock_reservation import StockReservation
    from app.services.storage._partners import not_at_a_partner

    view = stock_quants_from_records
    active_lots = (
        select(StockLot.id)
        .where(
            effective_status_expression(await org_today_async(db, organization_id))
            == LotStatus.ACTIVE.value
        )
        .scalar_subquery()
    )
    available = view.c.quantity > view.c.reserved_quantity
    if except_document_id is not None:
        own_hold = (
            select(func.coalesce(func.sum(StockReservation.quantity), 0))
            .join(StockAnchor, StockAnchor.id == StockReservation.anchor_id)
            .where(
                StockReservation.organization_id == view.c.organization_id,
                StockAnchor.product_template_id == view.c.product_template_id,
                StockAnchor.storage_location_id == view.c.storage_location_id,
                StockReservation.lot_id.is_not_distinct_from(view.c.lot_id),
                StockReservation.owner_id.is_not_distinct_from(view.c.owner_id),
                StockReservation.document_id == except_document_id,
            )
            .correlate(view)
            .scalar_subquery()
        )
        available = view.c.quantity + own_hold > view.c.reserved_quantity
    conditions = [
        view.c.organization_id == organization_id,
        view.c.product_template_id == product_template_id,
        view.c.storage_location_id.isnot(None),
        available,
        or_(view.c.lot_id.is_(None), view.c.lot_id.in_(active_lots)),
        (
            view.c.owner_id.is_(None)
            if owner_id is None
            else view.c.owner_id == owner_id
        ),
    ]
    if storage_location_id is not None:
        conditions.append(view.c.storage_location_id == storage_location_id)
    else:
        # The draw passes over the places at a partner when it names no
        # place, so the picker is not sent to one either.
        conditions.append(not_at_a_partner(organization_id, view.c.storage_location_id))
    template = await db.scalar(
        select(ProductTemplate).where(ProductTemplate.id == product_template_id)
    )
    stmt = select(view.c.storage_location_id, view.c.lot_id, view.c.owner_id).where(
        *conditions
    )
    if resolve_removal_strategy(template) == 'FEFO':
        stmt = stmt.outerjoin(StockLot, view.c.lot_id == StockLot.id).order_by(
            earliest_lot_date().asc().nulls_last()
        )
    row = (await db.execute(stmt.order_by(view.c.created_at.asc()).limit(1))).first()
    if row is None:
        return None
    anchor_id = await _anchor_id_for_group_async(
        db, organization_id, product_template_id, row.storage_location_id
    )
    return PickGroupDTO(
        anchor_id=anchor_id,
        product_template_id=product_template_id,
        location_id=row.storage_location_id,
        lot_id=row.lot_id,
        owner_id=row.owner_id,
        expiry_date=await _next_draw_date_async(
            db,
            organization_id,
            product_template_id,
            (row.storage_location_id, row.lot_id, row.owner_id),
            resolve_removal_strategy(template),
        ),
    )


async def _next_draw_date_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    grain: tuple[UUID, UUID | None, UUID | None],
    strategy: str,
) -> date | None:
    """The date of the record a draw takes first from the group.

    Read the way the draw ranks its records, so the date shown to a picker
    is the date of the pack the draw reaches: the batch's when there is one,
    the record's own when there is not.
    """
    from app.models.item import Item
    from app.services._stock_draw import records_in_removal_order

    shelf, lot_id, owner_id = grain
    stmt = (
        select(earliest_lot_date(Item.effective_expiry_date))
        .select_from(Item)
        .where(
            Item.organization_id == organization_id,
            Item.template_id == product_template_id,
            Item.is_deleted.is_(False),
            Item.storage_location_id == shelf,
            Item.lot_id.is_not_distinct_from(lot_id),
            Item.owner_id.is_not_distinct_from(owner_id),
            Item.quantity > 0,
        )
    )
    return cast(
        date | None, await db.scalar(records_in_removal_order(stmt, strategy).limit(1))
    )


#: A record's group as a reservation sees it: shelf, product, batch and owner.
RecordGrain = tuple[UUID | None, UUID | None, UUID | None, UUID | None]


async def lot_dates_async(
    db: AsyncSession,
    organization_id: UUID,
    items: Sequence[Item],
) -> dict[UUID, date]:
    """The date a draw ranks each batch by, for the batches of *items*.

    The same ``earliest_lot_date`` the draw sorts by, read once for the
    batches the records name; a batch with no date is left out.
    """
    lot_ids = list({item.lot_id for item in items if item.lot_id is not None})
    if not lot_ids:
        return {}
    rows = await db.execute(
        select(StockLot.id, earliest_lot_date()).where(
            StockLot.id.in_(lot_ids), StockLot.organization_id == organization_id
        )
    )
    return {lot_id: day for lot_id, day in rows.tuples().all() if day is not None}


def reserved_per_record(
    items: Sequence[Item],
    held: Mapping[RecordGrain, Decimal],
    strategy_of: Callable[[Item], str],
    lot_dates: Mapping[UUID, date] | None = None,
) -> dict[UUID, Decimal]:
    """Split each group's hold across its records, the way a draw leaves it.

    A reservation row names a (shelf, product, batch, owner) group, not a
    record, and a group holds several records whenever a receipt did not top
    one up. A draw takes the group's free part from the first records in
    removal order on — an opened pack first, then the strategy's order — so
    the hold sits on the last ones: the parts sum to the hold and none goes
    beyond its record's quantity. Reading a record's gross quantity as free
    would offer stock a document cannot book, so every screen that offers
    records reads the free part from here.

    *lot_dates* is what ``lot_dates_async`` read: the draw ranks a record by
    its batch's date and only falls back to the record's own, so the split
    has to rank the same way or two records of one dated batch would carry
    the hold in another order than the draw leaves it.
    """
    dates = lot_dates or {}
    left = {grain: Decimal(str(quantity)) for grain, quantity in held.items()}

    def removal_key(item: Item) -> tuple[bool, bool, date, datetime, UUID]:
        opened_first = not is_marked_open(item.meta_data)
        if strategy_of(item) == 'FEFO':
            # Undated stock leaves after dated stock, like the draw's order.
            day = dates.get(item.lot_id) if item.lot_id else None
            day = day or item.effective_expiry_date
            return (
                opened_first,
                day is None,
                day or date.min,
                item.created_at,
                item.id,
            )
        return (opened_first, True, date.min, item.created_at, item.id)

    reserved: dict[UUID, Decimal] = {}
    for item in sorted(items, key=removal_key, reverse=True):
        grain: RecordGrain = (
            item.storage_location_id,
            item.template_id,
            item.lot_id,
            item.owner_id,
        )
        left_here = left.get(grain, Decimal('0'))
        part = min(Decimal(item.quantity or 0), left_here)
        if part > 0:
            left[grain] = left_here - part
        reserved[item.id] = part
    return reserved


async def record_availability_async(
    db: AsyncSession,
    organization_id: UUID,
    items: Sequence[Item],
) -> dict[UUID, tuple[Decimal, Decimal]]:
    """How much of each record is reserved and how much is free.

    One reservation read for the products and shelves in *items*, and each
    product's removal strategy decides which record of its group carries the
    hold (``reserved_per_record``). Returns ``id -> (reserved, available)``.
    """
    template_ids = list({item.template_id for item in items if item.template_id})
    if not template_ids:
        return {item.id: (Decimal('0'), Decimal(item.quantity or 0)) for item in items}
    shelf_ids = list({item.storage_location_id for item in items})
    quants = await list_quants_async(
        db,
        organization_id,
        product_template_ids=template_ids,
        storage_location_ids=shelf_ids,
    )
    held = {
        (
            quant.storage_location_id,
            quant.product_template_id,
            quant.lot_id,
            quant.owner_id,
        ): quant.reserved_quantity
        for quant in quants
    }
    templates = await db.scalars(
        select(ProductTemplate).where(ProductTemplate.id.in_(template_ids))
    )
    strategies = {tpl.id: resolve_removal_strategy(tpl) for tpl in templates}
    # A group can hold records on more than one page of a shelf's list:
    # split each hold over every record of the group, not only the page
    # being read, so the pages never each subtract the same reservation.
    group_items = list(
        await db.scalars(
            select(Item).where(
                Item.organization_id == organization_id,
                Item.is_deleted.is_(False),
                Item.template_id.in_(template_ids),
                Item.storage_location_id.in_(shelf_ids),
            )
        )
    )
    reserved = reserved_per_record(
        group_items,
        held,
        lambda item: (
            strategies[item.template_id] if item.template_id is not None else 'FIFO'
        ),
        await lot_dates_async(db, organization_id, group_items),
    )
    figures: dict[UUID, tuple[Decimal, Decimal]] = {}
    for item in items:
        quantity = Decimal(item.quantity or 0)
        promised = min(reserved.get(item.id, Decimal('0')), quantity)
        figures[item.id] = (promised, quantity - promised)
    return figures


async def shelf_contents_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_ids: Collection[UUID] = (),
) -> list[ShelfContentsDTO]:
    """What stands on every shelf of the organization, one row per shelf.

    The records summed per shelf and product the way
    ``stock_quants_from_records`` sums them — a deleted record holds nothing,
    a NaN quantity is set aside — then told per shelf: how many products
    stand there, the one when it is one, and the quantities of
    *product_template_ids*. Read from the records directly: the view also
    builds each group's id and its reservations, which nobody here asks
    for, and at three hundred thousand records that was most of a second.

    Two statements whatever the size of the floor, and the rows that leave
    the database are one per shelf, not one per product on it. A shelf with
    no record at all has no row.
    """
    from app.models.item import Item

    per_product = (
        select(
            Item.storage_location_id.label('location_id'),
            Item.template_id.label('product_template_id'),
            func.sum(
                func.nullif(Item.quantity, literal_column("'NaN'::numeric"))
            ).label('quantity'),
        )
        .where(
            Item.organization_id == organization_id,
            Item.is_deleted.is_(False),
            Item.template_id.is_not(None),
            Item.storage_location_id.is_not(None),
        )
        .group_by(Item.storage_location_id, Item.template_id)
    )
    stocking = per_product.subquery('per_product')
    standing = stocking.c.quantity > 0
    shelves: dict[UUID, ShelfContentsDTO] = {}
    for row in (
        await db.execute(
            select(
                stocking.c.location_id,
                func.count().filter(standing).label('products'),
                # Read only where one product stands, so the first is the one.
                func.array_agg(stocking.c.product_template_id)
                .filter(standing)[1]
                .label('only_product'),
                func.sum(stocking.c.quantity).filter(standing).label('only_quantity'),
            ).group_by(stocking.c.location_id)
        )
    ).all():
        alone = row.products == 1
        shelves[row.location_id] = ShelfContentsDTO(
            location_id=row.location_id,
            products=row.products,
            only_product_template_id=row.only_product if alone else None,
            only_quantity=row.only_quantity if alone else None,
        )

    if product_template_ids:
        named = per_product.where(in_ids(Item.template_id, product_template_ids))
        for location_id, template_id, quantity in (await db.execute(named)).all():
            shelf = shelves.get(location_id)
            if shelf is not None:
                shelf.quantities[template_id] = quantity or Decimal('0')
    return list(shelves.values())
