"""Stock executor — signed-delta operations (correction and adjustment).

Both apply a signed done_quantity delta as one movement pass (single named grain,
``post_movement_async``) with the lot resolved from the document line.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import RecordPostDTO
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api
from app.i18n.service import stated_quantity

from . import document_types as dt
from ._stock_executor_helpers import (
    _adopt_card_async,
    _base_history,
    _get_correction_item_or_raise,
    _get_item_or_raise,
    _is_a_return_async,
    _locked_quantity,
    _post_opening_balance_async,
    _price_per_stock_unit,
    _resolve_lot,
    line_source_shelf,
)
from .models import Document, DocumentLine


async def _move_delta_at(
    db: AsyncSession,
    doc: Document,
    user_id: UUID,
    *,
    template_id: UUID,
    location_id: UUID,
    delta: Decimal,
    lot_id: UUID | None,
    owner_id: UUID | None,
    record_posts: list[RecordPostDTO],
) -> None:
    """Apply a signed delta to one location's stock, and record the move.

    The sign is read once, so movement and records agree on direction on both sides of a
    transfer correction too. The movement takes exactly the named grain, batchless
    included; a removal strategy could correct a batch the original never touched. The
    first call of a transfer correction carries the record posts, so the record is
    stated once, inside the stock's locks.
    """
    await core_api.stock.post_movement_async(
        db,
        doc.organization_id,
        template_id,
        abs(delta),
        from_location_id=location_id if delta < 0 else None,
        to_location_id=location_id if delta > 0 else None,
        lot_id=lot_id,
        owner_id=owner_id,
        require_active_lot=False,
        reference_type='document',
        reference_id=doc.id,
        created_by=user_id,
        records=record_posts,
    )
    # The record posts ride the first pass only: the record is stated once,
    # whatever number of grains the correction restates.
    record_posts.clear()


def _correction_landing_location(
    original_type: str,
    doc: Document,
    item_location: UUID | None,
    *,
    original_line: DocumentLine | None = None,
) -> UUID | None:
    """Where a correction of *original_type* lands its delta.

    Where the original happened (``executed_location_id``), not where the record now
    stands or the document's location: a receipt may top up a record elsewhere, and a
    delta landed on another shelf drifts the reconciliation report. Lines with no
    executed place (unpinned dispatch or write-off, transfer, older documents) fall back
    to the document's location.
    """
    landed = original_line.executed_location_id if original_line else None
    if dt.is_receipt(original_type):
        return landed or doc.target_location_id or item_location
    if dt.is_dispatch(original_type) or dt.is_scrap(original_type):
        # A write-off leaves by its recorded shelf, else the document's: an emptied
        # record filed under Consumed is the wrong place.
        return landed or doc.source_location_id or item_location
    return landed or item_location


async def _lock_what_the_lines_change(
    db: AsyncSession, doc: Document, original: Document, sign: int
) -> None:
    """Lock the records of the lines that change stock, and the cost layers they draw,
    together before the first line is read.

    A line naming no record is refused where it is walked.
    """
    changing = [line for line in doc.lines if line.done_quantity != Decimal('0')]
    await core_api.items.lock_records_async(
        db, doc.organization_id, [line.item_id for line in changing if line.item_id]
    )
    if not dt.is_transfer(original.type):
        # A transfer correction leaves the cost basis alone.
        await core_api.valuation.lock_open_layers_async(
            db,
            doc.organization_id,
            [
                line.product_template_id
                for line in changing
                if line.product_template_id and sign * line.done_quantity < 0
            ],
        )


def _refuse_a_record_left_below_zero(
    line: DocumentLine, held: Decimal, change: Decimal
) -> None:
    """Refuse a correction that takes more off the line's record than it holds, naming
    the product and quantities as the screen does.
    """
    if held + change >= 0:
        return
    raise ServiceRejectionError(
        'document_correction_would_go_negative',
        item=line.name or line.barcode or f'#{line.line_number}',
        current=stated_quantity(held),
        delta=stated_quantity(change),
        result=stated_quantity(held + change),
    )


async def require_correction_fits_records(db: AsyncSession, doc: Document) -> None:
    """Refuse, before the correction is numbered, a delta its records cannot take.

    At completion the document already carries a number, so asking at confirmation keeps
    a refused correction a draft. A quantity entered at completion is checked again
    there. Lines on the same record are weighed together.
    """
    if not doc.corrects_document_id:
        return
    original = (
        (
            await db.execute(
                select(Document).where(
                    Document.id == doc.corrects_document_id,
                    Document.organization_id == doc.organization_id,
                )
            )
        )
        .scalars()
        .first()
    )
    if original is None:
        return
    sign = dt.correction_sign(original.type)
    held_by_record: dict[UUID, Decimal] = {}
    for line in doc.lines:
        if not line.item_id or not line.quantity:
            continue
        record = await core_api.items.get_async(db, doc.organization_id, line.item_id)
        if record is None or record.quantity is None:
            continue
        change = sign * await core_api.uoms.to_stock_uom_async(
            db,
            doc.organization_id,
            line.product_template_id or record.template_id,
            line.quantity,
            line.uom_id,
        )
        held = held_by_record.get(line.item_id, record.quantity)
        _refuse_a_record_left_below_zero(line, held, change)
        held_by_record[line.item_id] = held + change


async def _correction_history_async(
    db: AsyncSession, doc: Document, original: Document
) -> tuple[dict[str, str], bool]:
    """The history of a correction, and whether it restates a customer's return.

    Correcting such a return buys nothing: its rows and layers are a return's.
    """
    # With a reason, like the receipt rows beside it in the history.
    history = {
        **_base_history(doc),
        'corrects_document_number': original.number,
        'corrects_document_type': original.type,
    }
    returned = dt.is_receipt(original.type) and await _is_a_return_async(
        db, doc.organization_id, original.id
    )
    if returned:
        history['returned'] = 'true'
    return history, returned


async def execute_correction(
    db: AsyncSession,
    doc: Document,
    user_id: UUID,
    *,
    unit_confirmed_over_template: bool = False,
) -> None:
    """Apply CORRECTION: signed delta against an original document's stock effect."""
    # A correction restates a single named grain, the lot taken from the original line,
    # so no cross-lot FEFO/FIFO; revisit if corrections must span several unlabeled
    # lots.
    if not doc.corrects_document_id:
        raise ServiceRejectionError('document_correction_missing_original')

    result = await db.execute(
        select(Document).where(
            Document.id == doc.corrects_document_id,
            Document.organization_id == doc.organization_id,
        )
    )
    original = result.scalars().first()
    if not original:
        raise ServiceRejectionError(
            'document_correction_original_not_found',
            document=doc.corrects_document_id,
        )

    # Corrections of receipts/transfers apply delta directly; corrections of
    # dispatches invert it. A single sign multiplier collapses all branches.
    sign = dt.correction_sign(original.type)

    # The line each corrected line restates, by id: a correction lands where
    # that line landed, and a document's target is not the same thing.
    original_lines_by_id = {line.id: line for line in original.lines}

    history_base, returned = await _correction_history_async(db, doc, original)

    await _lock_what_the_lines_change(db, doc, original, sign)

    for line in doc.lines:
        delta = line.done_quantity
        if delta == Decimal('0'):
            # Nothing to correct on this line — the usual case for the lines
            # of the original the correction leaves alone.
            continue
        if not line.item_id:
            # Refused, not skipped like zero deltas, so a correction cannot report
            # itself applied while a line moved nothing.
            raise ServiceRejectionError('document_correction_lines_reference_items')

        # name the product in the failure instead of echoing the raw
        # item UUID — the message reaches the user through the API error toast.
        item = await _get_correction_item_or_raise(db, doc.organization_id, line)
        original_line = (
            original_lines_by_id.get(line.corrects_line_id)
            if line.corrects_line_id
            else None
        )

        stock_template_id = line.product_template_id or item.template_id
        # A record that predates its card holds stock outside the ledger: adopt the card
        # first, as receipt and outbound do.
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
            # The count already held was never in the register: post the opening at the
            # record's home shelf (where the report counts it), else where this delta
            # lands.
            await _post_opening_balance_async(
                db,
                doc,
                user_id=user_id,
                item=item,
                template_id=stock_template_id,
                location_id=item.location_id
                or _correction_landing_location(
                    original.type,
                    doc,
                    item.location_id,
                    original_line=original_line,
                ),
            )
        # Convert to the stock unit, or 500 g of a kilogram product takes back 500 kg.
        delta = await core_api.uoms.to_stock_uom_async(
            db,
            doc.organization_id,
            stock_template_id,
            delta,
            line.uom_id,
            moving=True,
        )
        effective_delta = sign * delta
        old_qty = await _locked_quantity(db, doc, item.id)
        new_qty = old_qty + effective_delta

        _refuse_a_record_left_below_zero(line, old_qty, effective_delta)
        # The line's batch (copied from the corrected line), else the record's:
        # otherwise batchless stock would change under a batched record.
        lot_id = (
            await _resolve_lot(db, doc, line, create_if_missing=False) or item.lot_id
        )
        # The record's number rides the movement pass below, stated inside
        # the stock's locks, where the movement is written.
        record_posts = [
            RecordPostDTO(
                item_id=line.item_id,
                new_quantity=new_qty,
                history=history_base,
                source_document_id=doc.id,
                # Undoing a receipt, or restating an issue upwards, uses the
                # record up like any other door. A transfer only moves it.
                file_when_emptied=effective_delta < 0
                and not dt.is_transfer(original.type),
            )
        ]

        if stock_template_id:
            is_int = dt.is_transfer(original.type)
            if is_int:
                # INT corrections rebalance both the source and the target.
                if doc.target_location_id:
                    await _move_delta_at(
                        db,
                        doc,
                        user_id,
                        template_id=stock_template_id,
                        location_id=doc.target_location_id,
                        delta=effective_delta,
                        lot_id=lot_id,
                        owner_id=item.owner_id,
                        record_posts=record_posts,
                    )
                # The shelf the original transfer took from: a line pinned from
                # a zone reversed where it was pinned.
                source_shelf = line_source_shelf(original_line or line, doc, item)
                if source_shelf is not None:
                    await _move_delta_at(
                        db,
                        doc,
                        user_id,
                        template_id=stock_template_id,
                        location_id=source_shelf,
                        delta=-effective_delta,
                        lot_id=lot_id,
                        owner_id=item.owner_id,
                        record_posts=record_posts,
                    )
            else:
                correction_location = _correction_landing_location(
                    original.type,
                    doc,
                    item.location_id,
                    original_line=original_line,
                )
                if correction_location:
                    await _move_delta_at(
                        db,
                        doc,
                        user_id,
                        template_id=stock_template_id,
                        location_id=correction_location,
                        delta=effective_delta,
                        lot_id=lot_id,
                        owner_id=item.owner_id,
                        record_posts=record_posts,
                    )

            # SVL is per-template. Skip for INT — transfers don't touch cost basis
            # (a transfer correction moves stock between locations, net zero).
            if not is_int:
                if effective_delta > 0:
                    # Goods returning from an overstated dispatch come back at their
                    # outflow cost, which the reversal reads. The line carries the sales
                    # price, so a dispatch-like original states none; with no outflow
                    # (no card at dispatch) the layer uses the organization's rate. A
                    # receipt corrected upwards keeps its line's price, per stock unit.
                    unit_cost = (
                        _price_per_stock_unit(line, effective_delta)
                        if sign > 0
                        else None
                    )
                    await core_api.valuation.record_receipt_async(
                        db,
                        doc.organization_id,
                        stock_template_id,
                        effective_delta,
                        unit_cost,
                        document_line_id=line.id,
                        currency=line.currency or doc.currency,
                        reverses_line_id=line.corrects_line_id,
                        internal=returned,
                        item_id=item.id,
                    )
                else:
                    await core_api.valuation.record_delivery_async(
                        db,
                        doc.organization_id,
                        stock_template_id,
                        abs(effective_delta),
                        document_line_id=line.id,
                        # Back off the delivery they came in on, at its price, not the
                        # oldest layer.
                        reverses_line_id=line.corrects_line_id,
                    )


async def execute_adjustment(
    db: AsyncSession,
    doc: Document,
    user_id: UUID,
    *,
    unit_confirmed_over_template: bool = False,
) -> None:
    """Apply ADJUSTMENT: positive/negative delta to item quantity at item's location."""
    # Adjustments restate a single named grain, lot from the line; revisit if they must
    # span several unlabeled lots.
    for line in doc.lines:
        delta = line.done_quantity
        if delta == Decimal('0'):
            continue

        if not line.item_id:
            raise ServiceRejectionError('document_adjustment_lines_reference_items')

        item = await _get_item_or_raise(db, doc.organization_id, line.item_id)

        stock_template_id = line.product_template_id or item.template_id
        # A record that predates its card holds stock outside the ledger: adopt the card
        # first, as receipt and outbound do.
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
            # Post the opening on the shelf the delta lands on, so (card, location)
            # keeps one number.
            await _post_opening_balance_async(
                db,
                doc,
                user_id=user_id,
                item=item,
                template_id=stock_template_id,
                location_id=item.location_id,
            )
        # The shelf is kept in the product's unit; the line may be written in
        # whatever the person counting had to hand.
        delta = await core_api.uoms.to_stock_uom_async(
            db,
            doc.organization_id,
            stock_template_id,
            delta,
            line.uom_id,
            moving=True,
        )
        old_qty = await _locked_quantity(db, doc, item.id)
        new_qty = old_qty + delta

        if new_qty < 0:
            # Named and stated as the correction above names them: the person
            # at the shelf knows the product, not its record id.
            raise ServiceRejectionError(
                'document_adjustment_would_go_negative',
                item=line.name or item.name or f'#{line.line_number}',
                current=stated_quantity(old_qty),
                delta=stated_quantity(delta),
                result=stated_quantity(new_qty),
            )
        # See the correction above: the line's batch, else the record's own.
        lot_id = (
            await _resolve_lot(db, doc, line, create_if_missing=False) or item.lot_id
        )
        record_posts = [
            RecordPostDTO(
                item_id=line.item_id,
                new_quantity=new_qty,
                history=_base_history(doc),
                source_document_id=doc.id,
            )
        ]

        adjust_location = item.location_id
        if stock_template_id and adjust_location:
            # StockMove for the adjustment (sign-dependent), written by
            # the same pass that states the record.
            await _move_delta_at(
                db,
                doc,
                user_id,
                template_id=stock_template_id,
                location_id=adjust_location,
                delta=delta,
                lot_id=lot_id,
                owner_id=item.owner_id,
                record_posts=record_posts,
            )
            # Keep StockValuationLayer consistent with the stock change.
            if delta > 0:
                if line.unit_price is not None:
                    await core_api.valuation.record_receipt_async(
                        db,
                        doc.organization_id,
                        stock_template_id,
                        delta,
                        # The line's price is per its own unit; the layer is
                        # kept per the stock unit the shelf speaks.
                        _price_per_stock_unit(line, delta),
                        document_line_id=line.id,
                        currency=line.currency or doc.currency,
                        item_id=item.id,
                    )
                else:
                    await core_api.valuation.record_unpriced_receipt_async(
                        db,
                        doc.organization_id,
                        stock_template_id,
                        delta,
                        item_id=item.id,
                    )
            else:
                await core_api.valuation.record_delivery_async(
                    db,
                    doc.organization_id,
                    stock_template_id,
                    abs(delta),
                    document_line_id=line.id,
                )
