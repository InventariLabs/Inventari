"""The stock screen's rows — one page of shelves, in words.

Unlike the picking reads (``_stock_quant_query``) it resolves names in the same
statement, counts the whole answer and never subtracts a reservation from the
quantity it prints.

A row is a group: a product on a shelf, in one batch, of one owner, from the
records and reservation rows (ADR-022). The page walks the anchors in print
order, summing each one's records beside it, and stops once full; the count is
taken off the records.
"""

from __future__ import annotations

import hashlib
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import (
    ColumnElement,
    CompoundSelect,
    Numeric,
    Uuid,
    and_,
    cast,
    func,
    literal,
    literal_column,
    or_,
    select,
    true,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import StockQuantRowDTO
from app.core.db_utils import code_ilike, count_window, escape_ilike, in_ids
from app.models.item import Item
from app.models.partner import Partner
from app.models.product_barcode import ProductBarcode
from app.models.product_template import ProductTemplate
from app.models.stock_anchor import StockAnchor
from app.models.stock_lot import (
    LotStatus,
    StockLot,
    effective_status_expression,
)
from app.models.stock_reservation import StockReservation
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.services.analytics._common import org_today_async
from app.services.storage._partners import places_at_partners
from app.services.storage._queries import descendant_ids_async

# Rendered into the statement, never bound: after five runs Postgres may plan a
# prepared statement generically, and with a bound ``0`` or ``LIMIT`` it sorts
# every anchor of the organization to print fifty rows.
_NAN: ColumnElement[Decimal] = literal_column("'NaN'::numeric")
_ZERO: ColumnElement[Decimal] = literal_column('0')


def _holds() -> ColumnElement[bool]:
    """A record that holds something: more than nothing, and a number.

    No record holds less than nothing (``ck_items_quantity_nonneg``), so a
    group holds stock exactly when one record holds more than zero, which the
    index tells without summing the group.
    """
    return and_(Item.quantity > _ZERO, Item.quantity != _NAN)


def _product_matches(pattern: str) -> ColumnElement[bool]:
    """What a typed string is matched against on the product's side.

    As the product list searches (``app.services.items._search_terms``), minus
    item-only fields. The caller matches the batch too: it is a column of this
    list and what a recall notice names.
    """
    return or_(
        ProductTemplate.name.ilike(pattern),
        ProductTemplate.brand.ilike(pattern),
        code_ilike(ProductTemplate.barcode, pattern),
        ProductTemplate.sku.ilike(pattern),
    )


def searched_products(organization_id: UUID, pattern: str) -> CompoundSelect[Any]:
    """The products a typed string can reach: by their own fields or by a batch.

    Narrowing to these first keeps a search from summing every other group.
    """
    return (
        select(ProductTemplate.id)
        .where(
            ProductTemplate.organization_id == organization_id,
            _product_matches(pattern),
        )
        .union(
            select(ProductBarcode.template_id).where(
                ProductBarcode.organization_id == organization_id,
                code_ilike(ProductBarcode.barcode, pattern),
            ),
            select(StockLot.product_template_id).where(
                StockLot.organization_id == organization_id,
                StockLot.name.ilike(pattern),
            ),
        )
    )


def _group_id(
    organization_id: UUID,
    product_template_id: UUID,
    storage_location_id: UUID,
    lot_id: UUID | None,
    owner_id: UUID | None,
) -> UUID:
    """The group's id as ``stock_quants_from_records`` spells it.

    Derived as the view derives its row id. Not a secret and not a check.
    """
    key = '/'.join(
        '-' if part is None else str(part)
        for part in (
            organization_id,
            product_template_id,
            storage_location_id,
            lot_id,
            owner_id,
        )
    )
    return UUID(hashlib.md5(key.encode(), usedforsecurity=False).hexdigest())


def _free_stock(
    quantity: Decimal,
    reserved: Decimal,
    lot_status: str | None,
    at_partner: bool = False,
) -> Decimal:
    """What a picker could actually take off this shelf.

    Stock less reservations; nothing at a partner (no draw naming no place is
    offered those goods) or in a batch that is not ACTIVE, which picking
    refuses, so that summing the column promises no unobtainable goods.
    """
    if at_partner:
        return Decimal('0')
    if lot_status is not None and lot_status != LotStatus.ACTIVE:
        return Decimal('0')
    return (quantity or Decimal('0')) - (reserved or Decimal('0'))


async def _count_groups_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    product_template_id: UUID | None,
    location_ids: list[UUID] | None,
    lot_id: UUID | None,
    include_empty: bool,
    pattern: str | None,
    count_up_to: int | None = None,
) -> int:
    """How many rows the whole answer has: the distinct groups of the records.

    These are the groups the page walks, as a record with a product on a shelf
    always has an anchor. ``count_up_to`` stops one group past it: a total above
    it means there are more.
    """
    groups = (
        select(Item.template_id, Item.storage_location_id, Item.lot_id, Item.owner_id)
        .where(
            Item.organization_id == organization_id,
            Item.is_deleted.is_(False),
            Item.template_id.is_not(None),
            Item.storage_location_id.is_not(None),
        )
        .distinct()
    )
    if not include_empty:
        groups = groups.where(_holds())
    if product_template_id is not None:
        groups = groups.where(Item.template_id == product_template_id)
    if location_ids is not None:
        groups = groups.where(in_ids(Item.storage_location_id, location_ids))
    if lot_id is not None:
        groups = groups.where(Item.lot_id == lot_id)
    if pattern is not None:
        groups = (
            groups.where(
                Item.template_id.in_(searched_products(organization_id, pattern))
            )
            .join(ProductTemplate, ProductTemplate.id == Item.template_id)
            .outerjoin(StockLot, StockLot.id == Item.lot_id)
            .where(or_(_product_matches(pattern), StockLot.name.ilike(pattern)))
        )
    if count_up_to is not None:
        groups = groups.limit(count_up_to + 1)
    return (await db.scalar(select(func.count()).select_from(groups.subquery()))) or 0


async def _places_in_path_order_async(
    db: AsyncSession, organization_id: UUID
) -> list[UUID]:
    """Every place of the organization in the order its full path reads: a
    place, then what stands inside it, siblings by name as the database collates."""
    rows = (
        await db.execute(
            select(StorageLocation.id, StorageLocation.parent_id)
            .where(StorageLocation.organization_id == organization_id)
            .order_by(StorageLocation.name, StorageLocation.id)
        )
    ).all()
    known = {row.id for row in rows}
    children: dict[UUID | None, list[UUID]] = {}
    for row in rows:
        parent = row.parent_id if row.parent_id in known else None
        children.setdefault(parent, []).append(row.id)
    ordered: list[UUID] = []
    stack = children.get(None, [])[::-1]
    while stack:
        place = stack.pop()
        ordered.append(place)
        stack.extend(children.get(place, [])[::-1])
    # A cycle of parents has no root; its places are listed last, not dropped.
    reached = set(ordered)
    return [*ordered, *(row.id for row in rows if row.id not in reached)]


def _row_date(
    first: date | None,
    last: date | None,
    has_undated: bool | None,
    batch_date: date | None,
) -> tuple[date | None, bool]:
    """A row's earliest date, and whether part of its stock has another or none.

    A record's own date counts first (an opened package's use-by); an undated
    record stands on its batch's date.
    """
    if has_undated and batch_date is not None:
        first = min(first or batch_date, batch_date)
        last = max(last or batch_date, batch_date)
        has_undated = False
    if first is None:
        return batch_date, False
    return first, bool(has_undated) or first != last


async def list_rows_for_org_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    product_template_id: UUID | None = None,
    location_id: UUID | None = None,
    lot_id: UUID | None = None,
    include_empty: bool = False,
    search: str | None = None,
    limit: int = 200,
    offset: int = 0,
    count_cap: int | None = None,
) -> tuple[list[StockQuantRowDTO], int]:
    """One page of shelves, ordered so that a place reads as a block.

    ``include_empty`` shows groups whose records hold nothing; a group with no
    live record is not a row. ``count_cap`` counts only so far
    (``db_utils.paginate_async``); the caller hands the same cap to
    ``from_slice``.
    """
    location_ids = None
    if location_id is not None:
        location_ids = [
            location_id,
            *await descendant_ids_async(db, organization_id, location_id),
        ]
    pattern = f'%{escape_ilike(search)}%' if search else None

    total = await _count_groups_async(
        db,
        organization_id,
        product_template_id=product_template_id,
        location_ids=location_ids,
        lot_id=lot_id,
        include_empty=include_empty,
        pattern=pattern,
        count_up_to=count_window(offset, limit, count_cap) if count_cap else None,
    )

    # What each group of the anchor holds, grouped as
    # ``stock_quants_from_records`` groups: NaN set aside, numeric(12,3).
    held = func.sum(func.nullif(Item.quantity, _NAN))
    groups = (
        select(
            Item.lot_id.label('lot_id'),
            Item.owner_id.label('owner_id'),
            cast(func.coalesce(held, 0), Numeric(12, 3)).label('quantity'),
            # Only records that hold something speak for the row's dates.
            func.min(Item.effective_expiry_date).filter(_holds()).label('first_date'),
            func.max(Item.effective_expiry_date).filter(_holds()).label('last_date'),
            func.bool_or(Item.effective_expiry_date.is_(None))
            .filter(_holds())
            .label('has_undated'),
        )
        .where(
            Item.organization_id == StockAnchor.organization_id,
            Item.template_id == StockAnchor.product_template_id,
            Item.storage_location_id == StockAnchor.storage_location_id,
            Item.is_deleted.is_(False),
        )
        .group_by(Item.lot_id, Item.owner_id)
    )
    if not include_empty:
        groups = groups.where(_holds())
    if lot_id is not None:
        groups = groups.where(Item.lot_id == lot_id)
    group = groups.lateral('stock_group')

    # The group's promises: the same reservation rows the view sums.
    promised = (
        select(cast(func.sum(StockReservation.quantity), Numeric(12, 3)))
        .where(
            StockReservation.anchor_id == StockAnchor.id,
            StockReservation.lot_id.is_not_distinct_from(group.c.lot_id),
            StockReservation.owner_id.is_not_distinct_from(group.c.owner_id),
        )
        .correlate(StockAnchor, group)
        .scalar_subquery()
    )

    today = await org_today_async(db, organization_id)
    at_partners = places_at_partners(organization_id)
    # The places numbered: the page is read in this order and stops once full.
    places = (
        func.unnest(
            literal(await _places_in_path_order_async(db, organization_id), ARRAY(Uuid))
        )
        .table_valued('location_id', with_ordinality='place_order')
        .render_derived()
    )
    stmt = (
        select(
            StockAnchor.product_template_id,
            StockAnchor.storage_location_id,
            group.c.lot_id,
            group.c.owner_id,
            group.c.quantity,
            group.c.first_date,
            group.c.last_date,
            group.c.has_undated,
            func.least(
                func.coalesce(StockLot.use_by_date, StockLot.expiry_date),
                func.coalesce(StockLot.expiry_date, StockLot.use_by_date),
            ).label('batch_date'),
            promised.label('reserved'),
            ProductTemplate.name.label('product_name'),
            Uom.symbol.label('uom_symbol'),
            StorageLocation.name.label('location_name'),
            StockLot.name.label('lot_name'),
            effective_status_expression(today).label('lot_status'),
            Partner.name.label('at_partner_name'),
        )
        .select_from(places)
        .join(StorageLocation, StorageLocation.id == places.c.location_id)
        .join(StockAnchor, StockAnchor.storage_location_id == StorageLocation.id)
        .join(ProductTemplate, ProductTemplate.id == StockAnchor.product_template_id)
        .join(group, true())
        .outerjoin(StockLot, StockLot.id == group.c.lot_id)
        .outerjoin(Uom, Uom.id == ProductTemplate.uom_id)
        .outerjoin(at_partners, at_partners.c.location_id == StorageLocation.id)
        .outerjoin(Partner, Partner.id == at_partners.c.partner_id)
        .where(
            StorageLocation.organization_id == organization_id,
            StockAnchor.organization_id == organization_id,
        )
        # By place, as a picker walks the building; the anchor keeps namesakes
        # apart.
        .order_by(
            places.c.place_order,
            ProductTemplate.name,
            StockAnchor.id,
            StockLot.name,
        )
        .limit(literal(int(limit), literal_execute=True))
        .offset(literal(int(offset), literal_execute=True))
    )
    if not include_empty:
        # Skip empty places before their anchors are read: dock lanes keep an
        # empty anchor for every product that crossed them and sort near the top.
        stmt = stmt.where(
            select(Item.id)
            .where(
                Item.storage_location_id == StorageLocation.id,
                Item.organization_id == organization_id,
                Item.is_deleted.is_(False),
                _holds(),
            )
            .exists()
        )
    if product_template_id is not None:
        stmt = stmt.where(StockAnchor.product_template_id == product_template_id)
    if location_ids is not None:
        stmt = stmt.where(in_ids(StockAnchor.storage_location_id, location_ids))
    if pattern is not None:
        stmt = stmt.where(
            StockAnchor.product_template_id.in_(
                searched_products(organization_id, pattern)
            ),
            or_(_product_matches(pattern), StockLot.name.ilike(pattern)),
        )

    rows: list[StockQuantRowDTO] = []
    for row in (await db.execute(stmt)).all():
        quantity = row.quantity or Decimal('0')
        reserved = row.reserved or Decimal('0')
        expiry_date, expiry_date_varies = _row_date(
            row.first_date, row.last_date, row.has_undated, row.batch_date
        )
        rows.append(
            StockQuantRowDTO(
                id=_group_id(
                    organization_id,
                    row.product_template_id,
                    row.storage_location_id,
                    row.lot_id,
                    row.owner_id,
                ),
                product_template_id=row.product_template_id,
                location_id=row.storage_location_id,
                lot_id=row.lot_id,
                quantity=quantity,
                reserved_quantity=reserved,
                available_quantity=_free_stock(
                    quantity,
                    reserved,
                    row.lot_status,
                    at_partner=row.at_partner_name is not None,
                ),
                product_name=row.product_name,
                uom_symbol=row.uom_symbol,
                location_name=row.location_name,
                lot_name=row.lot_name,
                lot_status=row.lot_status,
                expiry_date=expiry_date,
                expiry_date_varies=expiry_date_varies,
                at_partner_name=row.at_partner_name,
            )
        )
    return rows, int(total)
