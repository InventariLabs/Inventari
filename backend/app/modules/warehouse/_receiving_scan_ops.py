"""Receiving's scan matching — one door, then the shared rule.

A receiving scan arrives by barcode only, and matching a barcode to a line
is what receiving does differently: a line built from the UI carries no
template, so its own stored barcode answers, and a product already received
gets the ``already_received`` answer instead of a silent miss. Everything
after a match is ``_wms_scan_ops.execute_scan_async``, shared by both.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import date
from decimal import Decimal
from typing import Unpack
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.barcode import is_carton_gtin, normalize_barcode
from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import Gs1Code, parse_gs1
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_error_message

from ._lot_expiry_question import delivery_expiry_async, known_expiry_async
from ._lot_parts import (
    LotPart,
    book_parts,
    lot_name_of,
    mark_expiry_cleared,
    merged,
    parts_of,
    record_parts,
    refuse_held_goods_over_several_lots,
    restate_lot_expiry,
    tracking_for,
)
from ._receipt_planning import attach_receipt_plans
from ._receiving_helpers import _get_active_session_async
from ._receiving_session_ops import confirm_short_receive_async
from ._types import ScanAnswer, ShortReceiveDetail
from ._wms_direction import RECEIVING
from ._wms_line_utils import _line_matches_scan, _line_template_id
from ._wms_scan_ops import execute_scan_async, scan_response
from ._wms_shelf import (
    answer_shelf_scan_async,
    refuse_unconfirmed_shelf_async,
    shelf_scan_required,
)
from .document_query_service import get_document
from .models import DocumentLine, WmsPickLine


async def _planned_shelves_async(
    db: AsyncSession, org_id: UUID, document_id: UUID
) -> dict[UUID, UUID | None]:
    """Where each document line is to be put away, by the plan the floor screen shows."""
    doc = await get_document(db, org_id, document_id)
    if doc is None:
        return {}
    await attach_receipt_plans(db, doc)
    return {line.id: getattr(line, 'planned_location_id', None) for line in doc.lines}


async def refuse_short_receive_unconfirmed_async(
    db: AsyncSession,
    session_id: UUID,
    org_id: UUID,
    line_id: UUID,
    quantity: Decimal,
) -> ScanAnswer | None:
    """The scan's shelf refusal for a quantity keyed in by hand.

    The short-receive route — which "Receive full amount" calls — books a
    quantity without a scan, so it answers to the same rule: goods received
    (quantity above zero) need the putaway shelf confirmed; zero stays free.
    """
    if quantity <= 0:
        return None
    session = await _get_active_session_async(db, session_id, org_id)
    if not shelf_scan_required(session):
        return None
    line = await db.scalar(
        select(WmsPickLine).where(
            WmsPickLine.id == line_id, WmsPickLine.session_id == session_id
        )
    )
    if line is None:
        return None
    planned = await _planned_shelves_async(db, org_id, session.document_id)
    return await refuse_unconfirmed_shelf_async(
        db, RECEIVING, session, org_id, line, planned.get(line.document_line_id)
    )


def _needs_lot_expiry(
    doc_line: DocumentLine | None,
    template: object | None,
    batch_number: str | None,
    expiry_date: date | None,
    *,
    expiry_cleared: bool = False,
) -> bool:
    """Whether a quantity booked against this line must first be dated.

    One question for every door that books a received quantity: a FEFO
    product reaches the shelf undated and sorts last unless the lot the goods
    arrive under has a date, from the document line or with the call. A lot
    other than the one the line holds needs a date of its own. The lot may
    stay empty.
    """
    return (
        doc_line is not None
        and tracking_for(
            doc_line,
            doc_line.done_quantity,
            batch_number,
            expiry_date,
            expiry_cleared=expiry_cleared,
        )[1]
        is None
        and core_api.stock.resolve_removal_strategy(template) == 'FEFO'
    )


def _needs_lot_expiry_answer(
    line: WmsPickLine,
    status: str = 'needs_lot_expiry',
    gs1: Gs1Code | None = None,
) -> ScanAnswer:
    """The answer that records nothing and asks for the lot and expiry,
    filled in with what the scanned code carried."""
    return scan_response(
        RECEIVING,
        status,
        lot_name=gs1.lot if gs1 else None,
        expiry_date=gs1.lot_date if gs1 else None,
        code=gs1.product_code if gs1 else None,
        lot_unclear=bool(gs1 and gs1.lot_unclear),
        line_id=line.id,
        product_name=line.product_name,
        quantity=float(line.picked_quantity),
        expected_quantity=float(line.expected_quantity),
        uom_symbol=line.uom_symbol,
        message='Lot and expiry are needed for this product',
    )


def _code_lot_answer(
    line: WmsPickLine,
    doc_line: DocumentLine,
    template: object | None,
    gs1: Gs1Code,
) -> ScanAnswer:
    """The question a scan asks when its code names a lot or a date: the
    person confirms them before anything is booked. A dated product whose
    code carries no date is asked for one."""
    undated = _needs_lot_expiry(doc_line, template, gs1.lot, gs1.lot_date)
    status = 'needs_lot_expiry' if undated else 'confirm_lot'
    return _needs_lot_expiry_answer(line, status, gs1)


def _unknown_code_answer(barcode: str, gs1: Gs1Code | None) -> ScanAnswer:
    """The answer to a code no product carries. A carton's names no product,
    so the person picks the line, and the code's lot and date go with it."""
    code = gs1.product_code if gs1 else normalize_barcode(barcode)
    if is_carton_gtin(code):
        return scan_response(
            RECEIVING,
            'carton_code',
            code=code,
            lot_name=gs1.lot if gs1 else None,
            expiry_date=gs1.lot_date if gs1 else None,
            lot_unclear=bool(gs1 and gs1.lot_unclear),
            message='This is a carton code',
        )
    return scan_response(
        RECEIVING,
        'not_found',
        code=gs1.product_code if gs1 else None,
        message='Product not recognized',
    )


def _lot_expiry_conflict_answer(
    line: WmsPickLine, lot_name: str, stated: date, known: date
) -> ScanAnswer:
    """The answer that records nothing and asks which date is right."""
    return scan_response(
        RECEIVING,
        'lot_expiry_conflict',
        line_id=line.id,
        product_name=line.product_name,
        quantity=float(line.picked_quantity),
        expected_quantity=float(line.expected_quantity),
        uom_symbol=line.uom_symbol,
        lot_name=lot_name,
        expiry_date=stated,
        known_expiry_date=known,
        message=get_error_message(
            'document_lot_expiry_conflict',
            get_current_lang(),
            lot=lot_name,
            product=line.product_name or '',
            known=known.isoformat(),
            stated=stated.isoformat(),
        ),
    )


async def _lines_beside_async(
    db: AsyncSession, doc_line: DocumentLine
) -> list[DocumentLine]:
    """Every line of the document *doc_line* is on, itself included."""
    rows = await db.scalars(
        select(DocumentLine).where(DocumentLine.document_id == doc_line.document_id)
    )
    return list(rows.all())


async def _stated_expiry_async(
    db: AsyncSession,
    org_id: UUID,
    doc_line: DocumentLine | None,
    batch_number: str | None,
    expiry_date: date | None,
    *,
    expiry_suggested: bool,
) -> tuple[date | None, bool]:
    """The date the goods state, ignoring a card's suggestion for a known lot.

    Returns the date and whether a suggestion was dropped. A suggestion is
    kept for a lot not yet on record, whose date it becomes; a lot already
    on record keeps its own date, so the proposal is not a date this
    delivery stated.
    """
    if not expiry_suggested or expiry_date is None or doc_line is None:
        return expiry_date, False
    template_id = _line_template_id(doc_line)
    if template_id is None:
        return expiry_date, False
    lot = batch_number or doc_line.serial_number or doc_line.batch_number
    if not lot:
        return expiry_date, False
    known = await core_api.stock.get_lot_by_name_async(db, org_id, template_id, lot)
    if known is None:
        return expiry_date, False
    return None, True


async def _stated_call_async(
    db: AsyncSession,
    org_id: UUID,
    doc_line: DocumentLine | None,
    batch_number: str | None,
    expiry_date: date | None,
    expiry_named: bool,
    *,
    expiry_suggested: bool,
) -> tuple[date | None, bool]:
    """A count's stated date and whether it still states its date field."""
    if doc_line is None:
        return expiry_date, expiry_named
    stated, dropped = await _stated_expiry_async(
        db,
        org_id,
        doc_line,
        batch_number,
        expiry_date,
        expiry_suggested=expiry_suggested,
    )
    return stated, expiry_named and not dropped


async def _stated_parts_async(
    db: AsyncSession,
    org_id: UUID,
    doc_line: DocumentLine | None,
    parts: list[LotPart],
) -> list[LotPart]:
    """The parts with any card suggestion for a known lot left off."""
    if doc_line is None:
        return parts
    result: list[LotPart] = []
    for part in parts:
        expiry_date, _ = await _stated_expiry_async(
            db,
            org_id,
            doc_line,
            part.batch_number,
            part.expiry_date,
            expiry_suggested=part.expiry_suggested,
        )
        result.append(
            replace(
                part,
                expiry_date=expiry_date,
                expiry_suggested=False,
            )
        )
    return result


async def _ask_about_booking_async(
    db: AsyncSession,
    org_id: UUID,
    line: WmsPickLine,
    doc_line: DocumentLine,
    template: object | None,
    batch_number: str | None,
    expiry_date: date | None,
    rejected_expiry_date: date | None,
    *,
    expiry_cleared: bool = False,
) -> ScanAnswer | None:
    """What has to be answered before goods are booked under a lot and date."""
    if _needs_lot_expiry(
        doc_line,
        template,
        batch_number,
        expiry_date,
        expiry_cleared=expiry_cleared,
    ):
        return _needs_lot_expiry_answer(line)
    if rejected_expiry_date is not None:
        return None
    batch, expiry = tracking_for(
        doc_line,
        doc_line.done_quantity,
        batch_number,
        expiry_date,
        expiry_cleared=expiry_cleared,
    )
    name = doc_line.serial_number or batch
    template_id = _line_template_id(doc_line)
    if not name or not expiry or template_id is None:
        return None
    known = await delivery_expiry_async(
        db, org_id, await _lines_beside_async(db, doc_line), template_id, name
    )
    if known is None or known == expiry:
        return None
    return _lot_expiry_conflict_answer(line, name, expiry, known)


async def _ask_about_parts_async(
    db: AsyncSession,
    org_id: UUID,
    line: WmsPickLine,
    doc_line: DocumentLine,
    template: object | None,
    parts: list[LotPart],
) -> ScanAnswer | None:
    """The same questions for a count stated lot by lot."""
    if core_api.stock.resolve_removal_strategy(template) == 'FEFO' and any(
        part.expiry_date is None for part in parts
    ):
        raise ServiceRejectionError('wms_lot_part_needs_expiry')
    template_id = _line_template_id(doc_line)
    if template_id is None:
        return None
    others = [
        other
        for other in await _lines_beside_async(db, doc_line)
        if other.id != doc_line.id
    ]
    for name in dict.fromkeys(lot_name_of(doc_line, part) for part in parts):
        if not name:
            continue
        stated = [
            part
            for part in parts
            if lot_name_of(doc_line, part) == name and part.expiry_date
        ]
        elsewhere = [
            part
            for other in others
            for part in parts_of(other, other.done_quantity)
            if lot_name_of(other, part) == name and part.expiry_date
        ]
        known = await known_expiry_async(
            db, org_id, template_id, name, [*elsewhere, *stated]
        )
        for part in stated:
            if known and part.expiry_date and part.expiry_date != known:
                return _lot_expiry_conflict_answer(line, name, part.expiry_date, known)
    return None


async def _answer_the_lot_async(
    db: AsyncSession,
    doc_line: DocumentLine,
    lot_name: str | None,
    expiry_date: date | None,
    rejected_expiry_date: date | None,
) -> None:
    """Put a chosen date on every part of the lot this delivery already holds."""
    template_id = _line_template_id(doc_line)
    if lot_name and expiry_date and rejected_expiry_date and template_id:
        restate_lot_expiry(
            await _lines_beside_async(db, doc_line),
            template_id,
            lot_name,
            expiry_date,
            rejected_expiry_date,
        )


def _show_the_lot(line: WmsPickLine, doc_line: DocumentLine) -> None:
    """Name on the session line the lot booked last."""
    parts = parts_of(doc_line, line.picked_quantity)
    if parts and parts[-1].batch_number:
        line.lot_name = parts[-1].batch_number


async def short_receive_async(
    db: AsyncSession,
    session_id: UUID,
    org_id: UUID,
    line_id: UUID,
    quantity: Decimal,
    *,
    batch_number: str | None = None,
    expiry_date: date | None = None,
    expiry_named: bool = False,
    expiry_suggested: bool = False,
    rejected_expiry_date: date | None = None,
    parts: list[LotPart] | None = None,
    **confirm: Unpack[ShortReceiveDetail],
) -> WmsPickLine | ScanAnswer:
    """The one door "Receive full amount" and the short-receive sheet share.

    Returns the booked line, or, as a dict, the scan-style answer that asks
    first and records nothing: the shelf to confirm, the lot and expiry of a
    FEFO product, or which date is right for a lot known with another. The
    questions sit here, not in the route, so a door added later that books a
    quantity through this function cannot skip them. A quantity of zero is
    asked nothing but the shelf rule's own: nothing arrived.

    *parts* states the whole count lot by lot and replaces what the line
    held; without it, what the count adds arrived under *batch_number* and
    *expiry_date*. *expiry_named* says the call included the date field,
    so a null date is a deliberate no-date rather than silence.
    *expiry_suggested* says the date is only the product card's suggestion
    for a new lot, so a lot already on record keeps its own date instead.
    *confirm* is passed on to ``confirm_short_receive_async``.
    """
    if parts is not None:
        parts = merged(parts)
        if sum((part.quantity for part in parts), Decimal('0')) != quantity:
            raise ServiceRejectionError('wms_lot_parts_do_not_add_up')
        # The parts are the count, whatever was scanned before them.
        confirm['replace_scans'] = True
    refusal = await refuse_short_receive_unconfirmed_async(
        db, session_id, org_id, line_id, quantity
    )
    if refusal is not None:
        return refusal
    pending = await db.scalar(
        select(WmsPickLine).where(
            WmsPickLine.id == line_id, WmsPickLine.session_id == session_id
        )
    )
    doc_line = (
        await db.get(DocumentLine, pending.document_line_id)
        if pending is not None
        else None
    )
    received = pending.picked_quantity if pending is not None else Decimal('0')
    if doc_line is not None:
        if parts is None:
            expiry_date, dropped = await _stated_expiry_async(
                db,
                org_id,
                doc_line,
                batch_number,
                expiry_date,
                expiry_suggested=expiry_suggested,
            )
            if dropped:
                expiry_named = False
        else:
            parts = await _stated_parts_async(db, org_id, doc_line, parts)
    cleared = (
        any(part.expiry_date is None for part in parts)
        if parts is not None
        else expiry_named and expiry_date is None
    )
    expiry_cleared = expiry_named and expiry_date is None and parts is None
    if pending is not None and doc_line is not None and quantity > 0:
        template_id = _line_template_id(doc_line)
        template = (
            await core_api.product_templates.get_async(db, org_id, template_id)
            if template_id is not None
            else None
        )
        question = (
            await _ask_about_booking_async(
                db,
                org_id,
                pending,
                doc_line,
                template,
                batch_number,
                expiry_date,
                rejected_expiry_date,
                expiry_cleared=expiry_cleared,
            )
            if parts is None
            else await _ask_about_parts_async(
                db, org_id, pending, doc_line, template, parts
            )
        )
        if question is not None:
            return question
    line = await confirm_short_receive_async(
        db, session_id, org_id, line_id, quantity, **confirm
    )
    # Only an accepted booking records the lots that rode along.
    doc_line = await db.get(DocumentLine, line.document_line_id, populate_existing=True)
    if doc_line is not None:
        if parts is None:
            await _answer_the_lot_async(
                db,
                doc_line,
                doc_line.serial_number or batch_number or doc_line.batch_number,
                expiry_date,
                rejected_expiry_date,
            )
            book_parts(
                doc_line,
                received,
                quantity,
                batch_number,
                expiry_date,
                rejected_expiry_date,
                expiry_cleared=expiry_cleared,
            )
        else:
            for part in parts:
                await _answer_the_lot_async(
                    db,
                    doc_line,
                    lot_name_of(doc_line, part),
                    part.expiry_date,
                    part.rejected_expiry_date,
                )
            record_parts(doc_line, parts)
        if cleared and quantity > 0:
            mark_expiry_cleared(doc_line)
        refuse_held_goods_over_several_lots(
            doc_line.held_quantity, len(parts_of(doc_line, quantity))
        )
        _show_the_lot(line, doc_line)
    await db.flush()
    return line


def _unmatched_answer(received: list[WmsPickLine], product_name: str) -> ScanAnswer:
    """The answer to a product no waiting line wants: *received* are the lines
    of it already dealt with."""
    if not received:
        return scan_response(
            RECEIVING,
            'not_in_document',
            product_name=product_name,
            message='This product is not in the document',
        )
    line = received[0]
    return scan_response(
        RECEIVING,
        'already_received',
        line_id=line.id,
        product_name=line.product_name,
        quantity=float(line.picked_quantity),
        expected_quantity=float(line.expected_quantity),
        uom_symbol=line.uom_symbol,
        message=(
            f'{line.product_name or "Item"} already received — '
            f'{line.picked_quantity}/'
            f'{line.expected_quantity} '
            f'{line.uom_symbol or ""}'
        ),
    )


def _line_for_lot(
    matching: list[WmsPickLine],
    doc_lines: dict[UUID, DocumentLine],
    lot: str | None,
) -> WmsPickLine | None:
    """The line the scanned goods go to, of those for their product: two
    waiting for two lots are told apart by the one that names theirs."""
    named = [
        ln
        for ln in matching
        if lot and doc_lines[ln.document_line_id].batch_number == lot
    ]
    return next(iter(named or matching), None)


async def scan_receive_async(
    db: AsyncSession,
    session_id: UUID,
    org_id: UUID,
    barcode: str | None = None,
    quantity: Decimal = Decimal('1'),
    *,
    batch_number: str | None = None,
    expiry_date: date | None = None,
    expiry_named: bool = False,
    expiry_suggested: bool = False,
    rejected_expiry_date: date | None = None,
    may_exceed_over_receipt: bool = False,
    identify: bool = False,
) -> ScanAnswer:
    session = await _get_active_session_async(db, session_id, org_id)

    all_session_lines = (
        await db.scalars(
            select(WmsPickLine)
            .where(WmsPickLine.session_id == session_id)
            .order_by(WmsPickLine.pick_order)
        )
    ).all()
    pending_lines = [ln for ln in all_session_lines if ln.status == 'pending']
    if not pending_lines:
        return scan_response(
            RECEIVING, 'all_received', message='All lines have been received'
        )

    if not barcode:
        raise ServiceRejectionError('wms_barcode_required')

    planned_shelves: dict[UUID, UUID | None] = {}
    if shelf_scan_required(session):
        planned_shelves = await _planned_shelves_async(db, org_id, session.document_id)
        shelf_answer = await answer_shelf_scan_async(
            db,
            RECEIVING,
            session,
            org_id,
            barcode,
            [planned_shelves.get(ln.document_line_id) for ln in pending_lines],
        )
        if shelf_answer is not None:
            return shelf_answer

    template = await core_api.product_templates.lookup_by_barcode_async(
        db, org_id, barcode
    )

    gs1 = parse_gs1(barcode)
    if not template:
        return _unknown_code_answer(barcode, gs1)

    def _line_matches(doc_line: DocumentLine | None) -> bool:
        return _line_matches_scan(doc_line, template.id, barcode)

    # One query for every DocumentLine the loops below can consult — a
    # per-line SELECT made a missed scan cost one query per session line,
    # twice (once over pending, once over already-received).
    line_ids = [ln.document_line_id for ln in all_session_lines]
    doc_lines = {
        row.id: row
        for row in (
            await db.scalars(select(DocumentLine).where(DocumentLine.id.in_(line_ids)))
        ).all()
    }

    matching = [
        ln for ln in pending_lines if _line_matches(doc_lines.get(ln.document_line_id))
    ]
    matched_line = _line_for_lot(
        matching, doc_lines, batch_number or (gs1.lot if gs1 else None)
    )

    if not matched_line:
        received = [
            ln
            for ln in all_session_lines
            if ln.status in ('picked', 'short', 'skipped')
            and _line_matches(doc_lines.get(ln.document_line_id))
        ]
        return _unmatched_answer(received, template.name)

    if identify:
        # The phone's card counts; this scan only brings the card up. The
        # shelf and the lot are asked when the count is confirmed, through
        # the short-receive door, which asks both the way a scan does. A lot
        # already on record keeps its own date, so its card must not be
        # offered the product card's suggestion for a new one.
        lot = gs1.lot if gs1 else None
        lot_known = bool(
            lot
            and template is not None
            and await core_api.stock.get_lot_by_name_async(db, org_id, template.id, lot)
            is not None
        )
        return scan_response(
            RECEIVING,
            'identified',
            line_id=matched_line.id,
            product_name=matched_line.product_name,
            quantity=float(matched_line.picked_quantity),
            expected_quantity=float(matched_line.expected_quantity),
            uom_symbol=matched_line.uom_symbol,
            lot_name=lot,
            expiry_date=gs1.lot_date if gs1 else None,
            lot_unclear=bool(gs1 and gs1.lot_unclear),
            lot_known=lot_known,
        )

    refusal = await refuse_unconfirmed_shelf_async(
        db,
        RECEIVING,
        session,
        org_id,
        matched_line,
        planned_shelves.get(matched_line.document_line_id),
    )
    if refusal is not None:
        return refusal

    doc_line = doc_lines.get(matched_line.document_line_id)
    expiry_date, expiry_named = await _stated_call_async(
        db,
        org_id,
        doc_line,
        batch_number,
        expiry_date,
        expiry_named,
        expiry_suggested=expiry_suggested,
    )
    # A scan sent with a lot or a date is the confirmed one.
    unconfirmed = batch_number is None and expiry_date is None
    carried = gs1 and (gs1.lot or gs1.lot_date or gs1.lot_unclear)
    if doc_line is not None and unconfirmed and gs1 and carried:
        return _code_lot_answer(matched_line, doc_line, template, gs1)
    if doc_line is not None:
        # A scan carries a code and a quantity, so a FEFO product would reach
        # the shelf undated and sort last, and a known lot could arrive with
        # another date. Nothing is recorded: the same scan is sent again with
        # the answer.
        question = await _ask_about_booking_async(
            db,
            org_id,
            matched_line,
            doc_line,
            template,
            batch_number,
            expiry_date,
            rejected_expiry_date,
            expiry_cleared=expiry_named and expiry_date is None,
        )
        if question is not None:
            return question

    result = await execute_scan_async(
        db,
        RECEIVING,
        session,
        matched_line,
        quantity,
        may_exceed_over_receipt=may_exceed_over_receipt,
    )
    carries_a_lot = batch_number is not None or expiry_date is not None
    if (
        doc_line is not None
        and carries_a_lot
        and result['status'] == RECEIVING.done_word
    ):
        # Only an accepted scan records its lot; one that says nothing is more
        # of the lot booked last, which the count alone already says. Read
        # again: the scan took the document's lock, and another writer of the
        # line may have committed meanwhile.
        await db.refresh(doc_line)
        total = doc_line.done_quantity
        await _answer_the_lot_async(
            db,
            doc_line,
            doc_line.serial_number or batch_number or doc_line.batch_number,
            expiry_date,
            rejected_expiry_date,
        )
        book_parts(
            doc_line,
            total - quantity,
            total,
            batch_number,
            expiry_date,
            rejected_expiry_date,
            expiry_cleared=expiry_named and expiry_date is None,
        )
        if expiry_named and expiry_date is None:
            mark_expiry_cleared(doc_line)
        refuse_held_goods_over_several_lots(
            doc_line.held_quantity, len(parts_of(doc_line, total))
        )
        _show_the_lot(matched_line, doc_line)
        await db.flush()
    return result
