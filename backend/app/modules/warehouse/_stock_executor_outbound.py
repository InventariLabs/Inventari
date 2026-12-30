"""Stock executor — outbound operations (dispatch and scrap).

A resolved lot is honoured; otherwise the draw is planned from the records in removal
order (``take_from_the_records_async``), each written once under the anchors.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemAction, QuantConsumptionDTO
from app.core.exceptions import ServiceRejectionError
from app.core.money import quantise
from app.core.public_api import core_api

from . import document_types as dt
from ._stock_executor_helpers import (
    _adopt_card_async,
    _apply_qty_change,
    _base_history,
    _executed_quantity,
    _get_item_or_raise,
    _locked_quantity,
    _post_opening_balance_async,
    _release_the_quarantine_hold_async,
    _require_stock_at,
    _resolve_lot,
    _write_off_takes_async,
    _WriteOffTake,
    line_source_shelf,
)
from .document_line_split import date_line_by_goods_taken_async
from .line_shelf_life import line_expires_from
from .models import Document, DocumentLine, ScrapReasonCode

if TYPE_CHECKING:
    from app.core.contracts import ItemDTO


async def refuse_another_partners_place(
    db: AsyncSession, doc: Document, location_id: UUID | None
) -> None:
    """A dispatch from a place at a partner goes to that partner, and to nobody else.

    The goods there are held back for that partner
    (``core_api.locations.partner_of_place_async``), as draws naming no place already
    respect. A transfer (taking them home) or internal issue is not asked.
    """
    if location_id is None or dt.normalize(doc.type) != dt.OUT:
        return
    org_id = doc.organization_id
    partner_id = await core_api.locations.partner_of_place_async(
        db, org_id, location_id
    )
    if partner_id is None or partner_id == doc.partner_id:
        return
    place = await core_api.locations.get_async(db, org_id, location_id)
    partner = await core_api.partners.get_async(db, org_id, partner_id)
    raise ServiceRejectionError(
        'document_source_at_another_partner',
        place=place.name if place is not None else '',
        partner=partner.name if partner is not None else '',
    )


async def _take_the_line_off_the_records(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    *,
    item: ItemDTO,
    stock_template_id: UUID | None,
    location_id: UUID | None,
    executed_quantity: Decimal,
    lot_id: UUID | None,
    user_id: UUID,
    require_active_lot: bool = True,
    takes: Sequence[_WriteOffTake] | None = None,
) -> list[QuantConsumptionDTO]:
    """Take the line's quantity off the shelf, records first.

    With a ledger (card and shelf named) the draw is planned from the records under the
    anchors, each written once, one movement per batch. Without one it comes off the
    record alone. Returns what the records gave up, grain by grain; none for the latter.
    """
    if stock_template_id is None or location_id is None:
        if item is not None:
            # No ledger mirrors the record: take from the record itself, under its row
            # lock.
            old_qty = await _locked_quantity(db, doc, item.id)
            await _apply_qty_change(
                db,
                doc,
                item.id,
                old_qty - executed_quantity,
                user_id,
                _base_history(doc),
                # A delivery or a write-off uses the stock up; the record it
                # leaves with nothing is filed, not left on a shelf at 0.
                file_when_emptied=True,
            )
        return []

    steps = (
        list(takes)
        if takes is not None
        else [
            _WriteOffTake(
                lot_id=lot_id,
                quantity=executed_quantity,
                require_active_lot=require_active_lot,
            )
        ]
    )
    expires_from = await line_expires_from(db, doc.organization_id, line.meta_data)
    consumed: list[QuantConsumptionDTO] = []
    for step in steps:
        # A scrap takes the goods out by design; an ordinary dispatch of held
        # goods does not and meets the receipt's hold below.
        await _release_the_quarantine_hold_async(
            db,
            doc,
            template_id=stock_template_id,
            shelf_id=location_id,
            quantity=step.quantity,
            lot_id=step.lot_id,
        )
        consumed.extend(
            await core_api.stock.take_from_the_records_async(
                db,
                doc.organization_id,
                stock_template_id,
                location_id,
                step.quantity,
                lot_id=step.lot_id,
                batchless=step.batchless,
                undated=step.undated,
                user_id=user_id,
                source_document_id=doc.id,
                history_changes=_base_history(doc),
                require_active_lot=step.require_active_lot,
                expires_from=expires_from,
                # Owner from the document line (docs/subsystems/STOCK.md): no owner
                # means no restriction, the scope confirmation reserved. An owner column
                # would pass owner_id here and drop any_owner.
                any_owner=True,
                # The literal, not StockMoveReferenceType: a module does not
                # import a core model. The value is StockMoveReferenceType.DOCUMENT's.
                reference_type='document',
                reference_id=doc.id,
                # A record the draw empties is filed under Consumed, not left at 0.
                file_when_emptied=True,
            )
        )
    return consumed


async def dispatch_item(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    user_id: UUID,
    *,
    unit_confirmed_over_template: bool = False,
) -> None:
    """WZ dispatch: decrement item qty, deliver stock, emit StockMove(s)."""
    if not line.item_id:
        raise ServiceRejectionError('document_delivery_lines_reference_items')
    item = await _get_item_or_raise(db, doc.organization_id, line.item_id)
    executed_quantity = _executed_quantity(line)

    stock_template_id = line.product_template_id or item.template_id
    # A record that predates its card holds stock outside the ledger: adopt the card
    # first, as the receipt does.
    adopted = stock_template_id is None
    if adopted:
        stock_template_id = await _adopt_card_async(
            db,
            doc,
            line,
            item,
            user_id=user_id,
            unit_confirmed_over_template=unit_confirmed_over_template,
        )
        line.product_template_id = stock_template_id
        await db.flush()
        # Post the opening so (card, location) keeps one number.
        await _post_opening_balance_async(
            db,
            doc,
            user_id=user_id,
            item=item,
            template_id=stock_template_id,
            location_id=item.location_id or doc.source_location_id,
        )
    # Line unit to stock unit, once, so record and movement agree.
    executed_quantity = await core_api.uoms.to_stock_uom_async(
        db,
        doc.organization_id,
        stock_template_id,
        executed_quantity,
        line.uom_id,
        moving=True,
    )
    # The source first (where the door takes from), the reverse of the opening balance;
    # confirmation refuses a document where they would differ.
    dispatch_location = line_source_shelf(line, doc, item)
    await refuse_another_partners_place(db, doc, dispatch_location)
    await _require_stock_at(
        db,
        doc,
        item=item,
        quantity=executed_quantity,
        template_id=stock_template_id,
        location_id=dispatch_location,
    )
    lot_id = await _resolve_lot(db, doc, line, create_if_missing=False)
    consumed = await _take_the_line_off_the_records(
        db,
        doc,
        line,
        item=item,
        stock_template_id=stock_template_id,
        location_id=dispatch_location,
        executed_quantity=executed_quantity,
        lot_id=lot_id,
        user_id=user_id,
    )
    if line.source_location_id is not None:
        # So a correction lands on this shelf (_correction_landing_location). Written
        # before the split, which copies it.
        line.executed_location_id = dispatch_location
    # What the line took, per line it now stands on: a date split below hands
    # the goods to siblings, and each is valued by what it took.
    taken_by_line = [(line, executed_quantity)]
    # Read only the batches the draw named: this runs per posted line under row locks.
    named_ids = {c.lot_id for c in consumed if c.lot_id is not None}
    if lot_id is not None:
        named_ids.add(lot_id)
    batches = (
        {
            lot.id: lot
            for lot in await core_api.stock.get_lots_by_ids_async(
                db, doc.organization_id, list(named_ids)
            )
        }
        if consumed
        else {}
    )
    if lot_id is None and consumed:
        taken_by_line = await _split_line_by_goods_taken(
            db, doc, line, consumed, batches
        )
    elif lot_id is not None and consumed:
        # A line that names its batch says the date of that batch.
        lot = batches.get(lot_id)
        if lot is not None:
            line.expiry_date = lot.expiry_date
    if stock_template_id and dispatch_location:
        for taken_line, taken_quantity in taken_by_line:
            await core_api.valuation.record_delivery_async(
                db,
                doc.organization_id,
                stock_template_id,
                taken_quantity,
                document_line_id=taken_line.id,
                # A return to the supplier leaves off the delivery it arrived on, at its
                # price; an ordinary dispatch names none and drains FIFO.
                reverses_line_id=taken_line.corrects_line_id,
            )


async def _split_line_by_goods_taken(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    consumed: list[QuantConsumptionDTO],
    batches: dict[UUID, Any],
) -> list[tuple[DocumentLine, Decimal]]:
    """Stand a line that named no batch on one line per date and batch it took.

    Returns every line the goods now stand on with what it took.
    """
    by_part: dict[tuple[UUID | None, date | None], tuple[Decimal, UUID | None]] = {}
    for c in consumed:
        batch = batches.get(c.lot_id) if c.lot_id else None
        part = (c.lot_id, batch.expiry_date if batch else c.expiry_date)
        quantity, record = by_part.get(part, (Decimal('0'), None))
        by_part[part] = (quantity + c.consumed, record or c.record_id)
    return await date_line_by_goods_taken_async(
        db,
        doc,
        line,
        [
            (day, quantity, record, batches[batch_id].name if batch_id else None)
            for (batch_id, day), (quantity, record) in by_part.items()
        ],
    )


async def scrap_item(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    user_id: UUID,
    *,
    unit_confirmed_over_template: bool = False,
) -> None:
    """Scrap: take the goods off the shelf, then decrement the record.

    The record is required: without it the document would complete with no stock moved,
    so the line is refused, as a dispatch refuses it.
    """
    executed_quantity = _executed_quantity(line)
    if not line.item_id:
        raise ServiceRejectionError('document_scrap_lines_reference_items')
    item = await _get_item_or_raise(db, doc.organization_id, line.item_id)

    stock_template_id = line.product_template_id or (item.template_id if item else None)
    # A record that predates its card holds stock outside the ledger: adopt the card
    # first, as the receipt does.
    adopted = stock_template_id is None
    if adopted:
        stock_template_id = await _adopt_card_async(
            db,
            doc,
            line,
            item,
            user_id=user_id,
            unit_confirmed_over_template=unit_confirmed_over_template,
        )
        line.product_template_id = stock_template_id
        await db.flush()
        # Post the opening first, so this writes off stock the register knows.
        await _post_opening_balance_async(
            db,
            doc,
            user_id=user_id,
            item=item,
            template_id=stock_template_id,
            location_id=item.location_id or doc.source_location_id,
        )
    # Line unit to stock unit, once, so record and movement agree.
    executed_quantity = await core_api.uoms.to_stock_uom_async(
        db,
        doc.organization_id,
        stock_template_id,
        executed_quantity,
        line.uom_id,
        moving=True,
    )
    # The source first; confirmation refuses a document where this and the opening's
    # order would differ.
    scrap_location = line_source_shelf(line, doc, item)

    # Check before the cost layer and records are drawn, so a short scrap cannot go
    # negative.
    await _require_stock_at(
        db,
        doc,
        item=item,
        quantity=executed_quantity,
        template_id=stock_template_id,
        location_id=scrap_location,
    )
    takes = await _write_off_takes_async(
        db,
        doc,
        line,
        item,
        template_id=stock_template_id,
        location_id=scrap_location,
        quantity=executed_quantity,
    )
    lot_id = takes[0].lot_id if len(takes) == 1 else None
    consumed = await _take_the_line_off_the_records(
        db,
        doc,
        line,
        item=item,
        stock_template_id=stock_template_id,
        location_id=scrap_location,
        executed_quantity=executed_quantity,
        # A disposal is not a consumption: a named batch is scrapped whatever its state,
        # recalled included, while the strategy branch skips held stock, so none is
        # scrapped by accident.
        lot_id=lot_id,
        user_id=user_id,
        takes=takes,
    )
    if line.source_location_id is not None:
        # As in dispatch_item, and before the split below for the same reason.
        line.executed_location_id = scrap_location
    taken_by_line = [(line, executed_quantity)]
    if consumed:
        # Each line names the record, batch and date actually drawn, so undo, cost layer
        # and waste report name the right ones.
        batches = {
            lot.id: lot
            for lot in await core_api.stock.get_lots_by_ids_async(
                db,
                doc.organization_id,
                [c.lot_id for c in consumed if c.lot_id is not None],
            )
        }
        taken_by_line = await _split_line_by_goods_taken(
            db, doc, line, consumed, batches
        )
    if stock_template_id and scrap_location:
        for taken_line, taken_quantity in taken_by_line:
            # Scrap names a reason for the waste report; a dispatch names none.
            cost = await core_api.valuation.record_delivery_async(
                db,
                doc.organization_id,
                stock_template_id,
                taken_quantity,
                document_line_id=taken_line.id,
                reason=(
                    ScrapReasonCode.DAMAGED.value
                    if doc.reason_code == ScrapReasonCode.DAMAGED.value
                    else ItemAction.DISPOSED.value
                ),
                # The report that asks what was thrown away is per record;
                # without this the layer holds the cost but not whom it cost.
                item_id=taken_line.item_id or item.id,
            )
            # The loss is what the drawn layers cost. A line they cannot value stays
            # unvalued, counted by the total as missing, not zero.
            value = quantise(cost) if cost is not None else None
            taken_line.line_value = value
            taken_line.line_tax = None
            taken_line.line_gross = value
