"""Stock read operations: the lot and owner rules, the shelves, what picking plans from.

Read-only, apart from the write side so catalog browse endpoints can depend on
it without the draw and the movement pass. Everything reads the records
(directly or through ``stock_quants_from_records``) and the reservation rows.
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

    The earlier of ``use_by_date`` (food safety) and ``expiry_date`` (quality),
    or the one set. *fallbacks* are read when the batch has neither. Callers
    sort undated stock last.
    """
    return func.coalesce(
        func.least(StockLot.use_by_date, StockLot.expiry_date),
        StockLot.use_by_date,
        StockLot.expiry_date,
        *fallbacks,
    )


def active_lot_predicate(lot_column: Any, today: date) -> ColumnElement[bool]:
    """OR predicate: stock is consumable when it has no lot or an ACTIVE lot.

    Held, quarantined, recalled and past-date lots are never picked. The date
    is read through ``effective_status_expression`` since nothing writes
    EXPIRED into the column. *today* is the organization's day, not the
    server's.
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

    ``active_lot_predicate`` for the path that names one lot, which a predicate
    cannot guard. ``organization_id`` scopes the lookup: the refusal names the
    batch, so another organization's id must get the same answer as a missing
    one, nothing. A missing or deleted lot passes; the caller finds no records
    of it and says so.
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

    A partner UUID selects the consignment stock that partner owns.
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

    One row of ``stock_quants_from_records`` per product, shelf, batch and
    owner, with the group's reservations beside the summed records. ``id`` is
    the group's: nothing may write or lock by it. Records on no shelf are left
    out (the schema forbids them today).

    The list arguments are the batch twins of the single ids, to avoid a query
    per template or shelf.

    ``drawable_only`` keeps out batches a draw refuses (held, quarantined,
    recalled, past date), so a promise of what can be taken agrees with the
    draw. Asked of no place, it also keeps out places at a partner, which such
    a draw passes over.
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

    For fills: batches and owners together. Summing every group in Python cost
    a second for one zone at a hundred thousand products.
    ``storage_location_ids`` None is the whole organization.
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

    Anchors are created by the first write. With None the pick line keeps the
    lot but cannot yet be matched by group.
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

    Read from ``stock_quants_from_records``, so the picker is sent to the batch
    the draw would take: FIFO by the group's oldest record; FEFO by the batch's
    earliest date, undated last, oldest record breaking a tie. A lot that is not
    ACTIVE is skipped, as in the draw, and so is a place not asked for.

    The reservation rows of *except_document_id*, the document the line is
    picked for, are not counted against it: its hold on the first lot would
    send the picker to the next one.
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
        # As the draw: a draw naming no place passes over places at a partner.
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

    Ranked as the draw ranks: the batch's date when there is one, else the
    record's own, so a picker sees the date of the pack the draw reaches.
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

    A batch with no date is left out.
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

    A reservation names a (shelf, product, batch, owner) group, which may hold
    several records. A draw takes the free part from the first records in
    removal order (opened pack first, then the strategy), so the hold sits on
    the last ones, none beyond its record's quantity. Screens offering records
    read the free part from here, or they offer stock a document cannot book.

    *lot_dates* comes from ``lot_dates_async``: the draw ranks by the batch's
    date before the record's own, so the split must too.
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

    Returns ``id -> (reserved, available)``, the hold placed by each product's
    removal strategy (``reserved_per_record``).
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
    # Split each hold over every record of the group, not only the page being
    # read, or each page would subtract the same reservation.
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

    Summed as ``stock_quants_from_records`` sums (a deleted record holds
    nothing, NaN is set aside): how many products stand there, the one when it
    is one, and the quantities of *product_template_ids*. Read from the records
    directly, as the view's ids and reservations cost most of a second at three
    hundred thousand records. Two statements at any floor size; a shelf with no
    record has no row.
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
