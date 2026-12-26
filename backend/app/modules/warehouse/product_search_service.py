"""Product search service for warehouse module."""

from collections.abc import Mapping, Sequence
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DrawQuestionDTO, ItemDTO, ProductTemplateDTO
from app.core.public_api import core_api

from ._types import ProductHit, StockHit


async def search_products_async(
    db: AsyncSession,
    org_id: UUID,
    query: str,
    limit: int = 10,
) -> list[ProductHit]:
    """Product search ranked by priority."""

    q = query.strip()
    if not q:
        return []

    templates = await core_api.product_templates.search_ranked_async(
        db, org_id, q, limit=limit
    )
    # One lookup per distinct unit, not per hit.
    symbols: dict[UUID, str | None] = {}
    for uom_id in {t.uom_id for t in templates if t.uom_id}:
        uom = await core_api.uoms.get_async(db, uom_id, org_id)
        symbols[uom_id] = uom.symbol if uom else None
    # The price is on stock records, not the template: a line buying again starts
    # from the last cost.
    prices = await core_api.items.latest_purchase_prices_async(
        db, org_id, [t.id for t in templates]
    )
    return [
        _template_dto_to_dict(
            t, symbols.get(t.uom_id) if t.uom_id else None, prices.get(t.id)
        )
        for t in templates
    ]


async def search_stock_items_async(
    db: AsyncSession,
    org_id: UUID,
    query: str,
    location_id: UUID | None = None,
    limit: int = 10,
    merge: bool = False,
    partner_id: UUID | None = None,
    reserved: bool = False,
) -> list[StockHit]:
    """Search the stock on hand, narrowed to *location_id* when there is one.

    A shelf is exact: its own records, nothing below. A zone offers its whole
    subtree, each line pinned to the shelf its record stands on, and every row
    names its shelf. A scrap names no location and searches the whole
    organization's stock, never the catalogue, whose entries no executor can take.

    Records with nothing on them are not offered. ``merge`` folds records
    nothing on the row tells apart (same product and shelf, no date, no serial)
    into one row with the shelf's total: only for executors that pull across
    records (dispatch, scrap; FEFO). A transfer moves a single record and gets
    rows one by one.

    A place at a partner holds goods for that partner only. *partner_id* is the
    one the document serves: other partners' places are left out, and rows at a
    partner's place name the partner.

    ``reserved`` returns instead the matching records whose stock is all
    reserved, one row each whatever ``merge`` says, so a picker can tell
    "reserved" from "not there".
    """

    q = query.strip()
    if not q:
        return []

    storage_ids = None
    if location_id is not None:
        storage_ids = await core_api.locations.zone_shelves_async(
            db, org_id, location_id, serving_partner_id=partner_id
        )

    if merge and not reserved:
        # Summed in SQL before the page is cut; merging after LIMIT would make
        # the total depend on page size.
        summary = await core_api.items.search_stock_summary_async(
            db,
            org_id,
            storage_ids=storage_ids,
            search=q,
            quantity_above=Decimal('0'),
            limit=limit,
        )
        lot_names = await _lot_names_async(
            db,
            org_id,
            [item for item, _offered, merged in summary if not merged],
        )
        rows = [
            _item_dto_to_dict(item, offered=offered, merged=merged, lot_names=lot_names)
            for item, offered, merged in summary
        ]
        rows = await _apply_shelf_claims_async(db, org_id, rows, merge=merge)
    else:
        rows = await _offered_records_async(
            db,
            org_id,
            storage_ids=storage_ids,
            search=q,
            limit=limit,
            reserved=reserved,
        )
    return await _name_the_partners_async(db, org_id, rows, partner_id=partner_id)


async def _offered_records_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    storage_ids: list[UUID] | None,
    search: str,
    limit: int,
    reserved: bool,
) -> list[StockHit]:
    """The first *limit* records a transfer can offer, one row each.

    With ``reserved``, the first *limit* it cannot for that reason. A fully
    reserved record is known only after the page is read, so further pages are
    read until *limit* rows are offered or none remain.
    """
    offered: list[StockHit] = []
    cursor_ts = None
    cursor_id = None
    while len(offered) < limit:
        page = await core_api.items.search_cursor_paginated_async(
            db,
            org_id,
            storage_ids=storage_ids,
            search=search,
            # In SQL, before the LIMIT cut.
            quantity_above=Decimal('0'),
            cursor_ts=cursor_ts,
            cursor_id=cursor_id,
            limit=limit,
        )
        lot_names = await _lot_names_async(db, org_id, page.items)
        rows = [_item_dto_to_dict(i, lot_names=lot_names) for i in page.items]
        offered.extend(
            # Each record says for itself that nothing on it is free.
            await _offer_what_each_record_can_give_async(
                db, org_id, rows, reserved=True
            )
            if reserved
            else await _apply_shelf_claims_async(db, org_id, rows, merge=False)
        )
        if not page.has_more:
            break
        cursor_ts = page.items[-1].created_at
        cursor_id = page.items[-1].id
    return offered[:limit]


async def _lot_names_async(
    db: AsyncSession, org_id: UUID, items: Sequence[ItemDTO]
) -> dict[UUID, str]:
    """The names of the batches those records hold, read in one statement."""
    lot_ids = list({item.lot_id for item in items if item.lot_id is not None})
    if not lot_ids:
        return {}
    return {
        lot.id: lot.name
        for lot in await core_api.stock.get_lots_by_ids_async(db, org_id, lot_ids)
    }


async def _name_the_partners_async(
    db: AsyncSession,
    org_id: UUID,
    rows: list[StockHit],
    *,
    partner_id: UUID | None,
) -> list[StockHit]:
    """Name the partner of a row at a partner's place; drop one at another partner's.

    Only an organization-wide search, or a place itself at another partner, still
    has such rows (a dispatch to *partner_id* would be refused). A search
    serving nobody (a scrap) keeps every row, named.
    """

    at = await core_api.locations.partner_by_place_async(db, org_id)
    names: dict[UUID, str | None] = {}
    kept: list[StockHit] = []
    for row in rows:
        partner = at.get(UUID(row['location_id']))
        if partner is not None:
            if partner_id is not None and partner != partner_id:
                continue
            if partner not in names:
                found = await core_api.partners.get_async(db, org_id, partner)
                names[partner] = found.name if found is not None else None
            row['at_partner_name'] = names[partner]
        kept.append(row)
    return kept


async def _apply_shelf_claims_async(
    db: AsyncSession,
    org_id: UUID,
    rows: list[StockHit],
    *,
    merge: bool,
) -> list[StockHit]:
    """Drop shelves whose stock is spoken for, and re-price rows to match.

    Offering reserved stock would fail at confirmation. A shelf with no quant
    group has no reservation machinery and keeps its rows.

    With ``merge``, a row is capped by its group total and the shelf's claimable
    pool. Without it (a transfer) each row gets what its own record can still
    give. The pool is handed out earliest best-before first, so the offered rows
    never exceed it.
    """

    template_ids = list(
        {UUID(r['product_template_id']) for r in rows if r['product_template_id']}
    )
    if not template_ids:
        return rows

    quants = await core_api.stock.list_quants_async(
        db, org_id, product_template_ids=template_ids
    )
    seen: set[tuple[str | None, str]] = set()
    claimable: dict[tuple[str | None, str], Decimal] = {}
    in_batch: dict[tuple[str | None, str, str | None], Decimal] = {}
    for quant in quants:
        key: tuple[str | None, str] = (
            str(quant.product_template_id),
            str(quant.location_id),
        )
        seen.add(key)
        free = quant.quantity - quant.reserved_quantity
        claimable[key] = claimable.get(key, Decimal('0')) + free
        batch = (*key, str(quant.lot_id) if quant.lot_id else None)
        in_batch[batch] = in_batch.get(batch, Decimal('0')) + free
    _state_what_the_shelf_holds(rows, claimable, in_batch)

    def _keep(row: StockHit) -> bool:
        if not row['product_template_id']:
            return True
        key = (row['product_template_id'], row['location_id'])
        return key not in seen or claimable[key] > 0

    kept = [r for r in rows if _keep(r)]
    if not merge:
        # A transfer names one record per row; a row with nothing free cannot be
        # booked, so it is not offered.
        return await _offer_what_each_record_can_give_async(db, org_id, kept)
    # The pool covers every record on the shelf, dated ones too (those are rows of
    # their own). Hand it out in FEFO order, undated last, subtracting as we go:
    # re-reading it per row would offer the same stock several times. A drained
    # row is not offered, since its line would reserve nothing.
    for row in sorted(kept, key=lambda r: r.get('expiry_date') or '9999-12-31'):
        key = (row['product_template_id'], row['location_id'])
        available = row['available_quantity']
        if key not in seen or available is None:
            continue
        offered = min(available, claimable[key])
        claimable[key] -= offered
        row['available_quantity'] = offered
    bookable = [
        row
        for row in kept
        if row['available_quantity'] is None or row['available_quantity'] > 0
    ]
    await _state_what_a_summed_row_draws_async(db, org_id, bookable)
    return bookable


async def _state_what_a_summed_row_draws_async(
    db: AsyncSession, org_id: UUID, rows: list[StockHit]
) -> None:
    """Put on each summed row all a write-off of it can take.

    That is the free undated stock, more than the row offers while a hold on
    dated stock comes out of the shelf's pool.
    """
    summed = [r for r in rows if r['merged'] and r['product_template_id']]
    free = await core_api.stock.free_for_draws_async(
        db,
        org_id,
        [
            DrawQuestionDTO(
                product_template_id=UUID(r['product_template_id']),
                storage_location_id=UUID(r['location_id']),
                any_owner=True,
                undated=True,
            )
            for r in summed
        ],
    )
    for row, quantity in zip(summed, free, strict=True):
        row['undated_quantity'] = quantity


def _state_what_the_shelf_holds(
    rows: list[StockHit],
    claimable: Mapping[tuple[str | None, str], Decimal],
    in_batch: Mapping[tuple[str | None, str, str | None], Decimal],
) -> None:
    """Put on each row what a draw wider than its own record can take.

    A line may draw on every record of its batch, the shelf's batchless stock or
    the product there; rows cannot be added up (summed rows name no batch, pages
    may be partial).
    """
    for row in rows:
        key = (row['product_template_id'], row['location_id'])
        if key not in claimable:
            continue
        shelf = max(claimable[key], Decimal('0'))
        row['shelf_quantity'] = shelf
        row['batchless_quantity'] = _free_within(shelf, in_batch.get((*key, None)))
        if row['lot_id']:
            row['lot_quantity'] = _free_within(
                shelf, in_batch.get((*key, row['lot_id']))
            )


def _free_within(shelf: Decimal, held: Decimal | None) -> Decimal:
    """A batch's free stock, never more than its shelf has free."""
    return max(min(held or Decimal('0'), shelf), Decimal('0'))


async def _offer_what_each_record_can_give_async(
    db: AsyncSession,
    org_id: UUID,
    rows: list[StockHit],
    *,
    reserved: bool = False,
) -> list[StockHit]:
    """Set each row's ``available_quantity`` from its record's free stock.

    The availability the shelf's list shows too: the record's quantity less the
    group's hold the draw leaves on it.
    Rows with free stock are kept; with ``reserved``, those without.
    """

    wanted_by_shelf: dict[str, set[str]] = {}
    for row in rows:
        if row['item_id']:
            wanted_by_shelf.setdefault(row['location_id'], set()).add(row['item_id'])
    available: dict[str, Decimal] = {}
    for shelf, wanted in wanted_by_shelf.items():
        items = await core_api.locations.list_items_in_location_async(
            db, org_id, UUID(shelf), with_availability=True
        )
        for item in items:
            if str(item.id) in wanted:
                available[str(item.id)] = item.available_quantity or Decimal('0')
    offered: list[StockHit] = []
    for row in rows:
        item_id = row['item_id']
        if item_id is None:
            offered.append(row)
            continue
        if item_id not in available:
            continue
        free = available[item_id]
        if (free <= 0) is not reserved:
            continue
        row['available_quantity'] = free
        offered.append(row)
    return offered


def _template_dto_to_dict(
    tpl: ProductTemplateDTO,
    uom_symbol: str | None,
    purchase_price: Decimal | None = None,
) -> ProductHit:
    return {
        'product_template_id': str(tpl.id),
        'item_id': None,
        'available_quantity': None,
        'name': tpl.name,
        'sku': tpl.sku,
        'barcode': tpl.barcode,
        'brand': tpl.brand,
        'uom_id': str(tpl.uom_id) if tpl.uom_id else None,
        'uom_symbol': uom_symbol,
        'purchase_price': purchase_price,
        'image_url': tpl.image_url,
        'is_stub': bool(tpl.meta_data.get('is_stub', False))
        if tpl.meta_data
        else False,
    }


def _item_dto_to_dict(
    item: ItemDTO,
    offered: Decimal | None = None,
    merged: bool = False,
    lot_names: Mapping[UUID, str] | None = None,
) -> StockHit:
    return {
        'product_template_id': str(item.template_id) if item.template_id else None,
        'item_id': str(item.id),
        'available_quantity': offered if offered is not None else item.quantity,
        'merged': merged,
        'lot_id': str(item.lot_id) if item.lot_id and not merged else None,
        'batch_number': (
            lot_names.get(item.lot_id)
            if not merged and lot_names and item.lot_id is not None
            else None
        ),
        # The day the record was added, as the product card prints it (not an
        # instant a browser would shift). A merged row is a total and names none.
        'added_date': None if merged else item.added_date,
        'name': item.name,
        'sku': None,
        'barcode': item.barcode,
        'brand': item.brand,
        'uom_id': str(item.uom_id) if item.uom_id else None,
        'uom_symbol': item.uom_symbol or (item.uom.symbol if item.uom else None),
        'image_url': None,
        'is_stub': False,
        'expiry_date': item.expiry_date.isoformat() if item.expiry_date else None,
        'serial_number': item.serial_number,
        # The record's own label, typed in the search; a merged row has none.
        'label_code': None if merged else item.label_code,
        'location_id': str(item.location_id),
        'location_name': item.location_name,
        'at_partner_name': None,
    }
