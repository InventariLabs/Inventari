"""The scan rule both WMS directions share, parameterised by ``WmsDirection``.

For a matched line: refuse if the document left CONFIRMED, answer a quantity past
the line's figure, write the count on the session and document lines, close the
session when the last line resolves.

Picking refuses a quantity past the figure. Receiving
(``may_exceed_over_receipt`` not None) allows it within the over-receipt
tolerance, beyond that only to a holder of the permission (``_over_receipt``); a
surplus line carries its reason code either way.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import StockLotDTO
from app.core.public_api import core_api

from ._over_receipt import SURPLUS_CODE, is_surplus
from ._po_receipt_guard import assert_line_over_receipt_allowed_async
from ._types import ScanAnswer
from ._wms_direction import RECEIVING, WmsDirection
from ._wms_session_close import (
    close_session_if_complete_async,
    destination_awaited,
    lot_covers_async,
    lot_tallies_async,
    tally_lot_async,
)
from .models import Document, DocumentLine, DocumentStatus, WmsPickLine, WmsPickSession


def scan_response(
    direction: WmsDirection,
    status: str,
    *,
    line_id: UUID | None = None,
    product_name: str | None = None,
    quantity: float = 0,
    expected_quantity: float = 0,
    uom_symbol: str | None = None,
    bin_location: str | None = None,
    lot_name: str | None = None,
    planned_lot_name: str | None = None,
    expiry_date: date | None = None,
    known_expiry_date: date | None = None,
    lot_known: bool = False,
    shelf: str | None = None,
    shelf_id: UUID | None = None,
    code: str | None = None,
    lot_unclear: bool = False,
    session_complete: bool = False,
    message: str = '',
) -> ScanAnswer:
    """The scan envelope, under the direction's name for the quantity.

    Each router's response model drops the fields its direction does not declare.
    """
    answer: ScanAnswer = {
        'status': status,
        'line_id': str(line_id) if line_id else None,
        'product_name': product_name,
        'expected_quantity': expected_quantity,
        'uom_symbol': uom_symbol,
        'bin_location': bin_location,
        'lot_name': lot_name,
        'planned_lot_name': planned_lot_name,
        'expiry_date': expiry_date,
        'known_expiry_date': known_expiry_date,
        'lot_known': lot_known,
        'shelf': shelf,
        'shelf_id': str(shelf_id) if shelf_id else None,
        'code': code,
        'lot_unclear': lot_unclear,
        'session_complete': session_complete,
        'message': message,
    }
    answer[direction.quantity_key] = quantity
    return answer


async def _lot_the_scan_names_async(
    db: AsyncSession,
    org_id: UUID,
    line: WmsPickLine,
    doc_line: DocumentLine | None,
    template_id: UUID,
    lot_code: str,
    *,
    unnamed_quantity: Decimal,
) -> tuple[bool, StockLotDTO | None]:
    """Check the lot code a scan read off the label against the line's lot.

    Returns ``(accepted, adopted)``. The line's own lot passes with ``adopted``
    None. Another lot of the product is what is physically leaving: it returns as
    ``adopted``, for the caller to put on the line once the scan is accepted.

    Refused: a code no lot of the product answers to; another lot where the
    document names the batch or serial; another lot while part of the line's
    picked quantity names none (it cannot be relabelled).

    Codes match case-insensitively, for handheld scanners; the product's lots are
    all read only when the exact name misses.
    """
    code = lot_code.strip().casefold()
    if not code or code == (line.lot_name or '').casefold():
        return True, None
    if doc_line is not None and (doc_line.batch_number or doc_line.serial_number):
        return False, None
    if unnamed_quantity > 0:
        return False, None
    named = await core_api.stock.get_lot_by_name_async(
        db, org_id, template_id, lot_code.strip()
    )
    if named is None:
        named = next(
            (
                lot
                for lot in await core_api.stock.list_lots_async(db, org_id, template_id)
                if lot.name.casefold() == code
            ),
            None,
        )
    return named is not None, named


async def execute_scan_async(
    db: AsyncSession,
    direction: WmsDirection,
    session: WmsPickSession,
    line: WmsPickLine,
    quantity: Decimal,
    *,
    template_id: UUID | None = None,
    lot_code: str | None = None,
    may_exceed_over_receipt: bool | None = None,
) -> ScanAnswer:
    """Apply one matched scan to its line, and answer what happened.

    ``may_exceed_over_receipt``: ``None`` refuses any excess (picking); ``False``
    or ``True`` allow the over-receipt tolerance and say whether the caller may
    go past it. ``lot_code`` is the batch read off the label; it needs
    ``template_id``.
    """
    doc_line = await db.scalar(
        select(DocumentLine).where(
            DocumentLine.id == line.document_line_id,
        )
    )

    # The line's own document, not the session's first: a session over several
    # goes on after one of them was completed.
    doc = await db.scalar(
        select(Document)
        .where(
            Document.id == (doc_line.document_id if doc_line else session.document_id)
        )
        .with_for_update()
    )
    if doc and doc.status != DocumentStatus.CONFIRMED.value:
        return scan_response(
            direction,
            'rejected',
            message=f'Cannot {direction.verb}: document is {doc.status}',
        )

    # The caller matched the line before the document lock, so it is re-read under
    # its own lock with the identity map refreshed, or the guards see stale data.
    locked_line = await db.scalar(
        select(WmsPickLine)
        .where(WmsPickLine.id == line.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if locked_line is None:
        return scan_response(
            direction,
            'not_found',
            message='The line this scan matched is gone',
        )
    line = locked_line

    tallies = await lot_tallies_async(db, line.id)
    unnamed_quantity = line.picked_quantity - sum(
        (tally.quantity for tally in tallies), Decimal('0')
    )
    adopted: StockLotDTO | None = None
    if lot_code and template_id is not None:
        accepted, adopted = await _lot_the_scan_names_async(
            db,
            session.organization_id,
            line,
            doc_line,
            template_id,
            lot_code,
            unnamed_quantity=unnamed_quantity,
        )
        if not accepted:
            return scan_response(
                direction,
                'wrong_lot',
                line_id=line.id,
                product_name=line.product_name,
                quantity=float(line.picked_quantity),
                expected_quantity=float(line.expected_quantity),
                uom_symbol=line.uom_symbol,
                bin_location=line.bin_location,
                lot_name=line.lot_name,
                message=(
                    f'Lot {lot_code.strip()} is not a lot this line can be '
                    f'picked from — the line expects {line.lot_name or "no lot"}'
                ),
            )

    new_qty = line.picked_quantity + quantity
    over_expected = is_surplus(
        doc_line,
        new_qty,
        line.expected_quantity,
        receiving=direction.kind == RECEIVING.kind,
    )
    if over_expected:
        if may_exceed_over_receipt is None:
            return scan_response(
                direction,
                'over_quantity',
                line_id=line.id,
                product_name=line.product_name,
                quantity=float(line.picked_quantity),
                expected_quantity=float(line.expected_quantity),
                uom_symbol=line.uom_symbol,
                bin_location=line.bin_location,
                lot_name=line.lot_name,
                message=(
                    f'Cannot {direction.verb} {quantity} more — already '
                    f'{line.picked_quantity}/{line.expected_quantity} '
                    f'{line.uom_symbol or ""}'
                ),
            )
        await assert_line_over_receipt_allowed_async(
            db,
            doc.organization_id if doc else session.organization_id,
            doc_line,
            exclude_doc_id=doc.id if doc else None,
            quantity=new_qty,
            expected=line.expected_quantity,
            may_exceed=may_exceed_over_receipt,
        )

    named_lot_id = adopted.id if adopted is not None else line.lot_id
    lot_name = adopted.name if adopted is not None else line.lot_name
    taken_from_lot = sum(
        (tally.quantity for tally in tallies if tally.lot_id == named_lot_id),
        Decimal('0'),
    )
    if named_lot_id is not None and template_id and doc and doc_line:
        # Each batch is booked for what it gave, so a quantity this one cannot
        # give is refused, on a first scan or a continued line: the rest comes
        # from the next batch, scanned with its label.
        if not await lot_covers_async(
            db, doc, doc_line, template_id, named_lot_id, taken_from_lot + quantity
        ):
            # Its own status: the batch named is too small, not the wrong one.
            return scan_response(
                direction,
                'lot_too_small',
                line_id=line.id,
                product_name=line.product_name,
                quantity=float(line.picked_quantity),
                expected_quantity=float(line.expected_quantity),
                uom_symbol=line.uom_symbol,
                bin_location=line.bin_location,
                lot_name=lot_name,
                message=(
                    f'Lot {lot_name} cannot give {taken_from_lot + quantity} '
                    f'{line.uom_symbol or ""} — scan the label of the next '
                    f'lot for the rest'
                ),
            )

    planned_lot_name: str | None = None
    if adopted is not None:
        # Only now, so a refused scan leaves the lot alone. Only the first lot
        # contradicts the plan.
        if line.picked_quantity == 0:
            planned_lot_name = line.lot_name
        line.lot_id = adopted.id
        line.lot_name = adopted.name
        # the date beside the batch is the batch's, not the plan's
        line.expiry_date = min(
            (d for d in (adopted.use_by_date, adopted.expiry_date) if d), default=None
        )
    if named_lot_id is not None and lot_name:
        await tally_lot_async(db, line, named_lot_id, lot_name, quantity)
    line.picked_quantity = new_qty
    # Both directions store 'picked'; only the wire word differs.
    line.status = 'picked' if new_qty >= line.expected_quantity else 'pending'

    if doc_line:
        doc_line.done_quantity = new_qty
        # Overwrites a hand-confirmed mark an earlier session may have left.
        doc_line.unscanned_quantity = line.unscanned_quantity
        if over_expected:
            # A surplus records why, as a short line does; completion keeps it.
            doc_line.discrepancy_code = SURPLUS_CODE
            doc_line.discrepancy_reason = None

    all_lines = (
        await db.scalars(
            select(WmsPickLine).where(WmsPickLine.session_id == session.id)
        )
    ).all()
    session_complete = (
        all(ln.status in ('picked', 'short', 'skipped') for ln in all_lines)
        and destination_awaited(session, all_lines) is None
    )

    # A session left ``active`` would block the document from ever completing.
    await close_session_if_complete_async(
        db, session, short_status=direction.short_status
    )

    await db.flush()

    lot_warning = ''
    if planned_lot_name:
        lot_warning = f' — lot {line.lot_name}, the plan said {planned_lot_name}'

    return scan_response(
        direction,
        direction.done_word,
        line_id=line.id,
        product_name=line.product_name,
        quantity=float(new_qty),
        expected_quantity=float(line.expected_quantity),
        uom_symbol=line.uom_symbol,
        bin_location=line.bin_location,
        lot_name=line.lot_name,
        planned_lot_name=planned_lot_name,
        expiry_date=line.expiry_date,
        session_complete=session_complete,
        message=(
            f'{line.product_name or "Item"} {direction.done_word} — '
            f'{new_qty}/{line.expected_quantity} {line.uom_symbol or ""}'
            f'{lot_warning}'
        ),
    )
