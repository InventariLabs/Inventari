from __future__ import annotations

from collections.abc import Collection, Iterable
from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import inspect as sa_inspect
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.dtos import PartnerDTO
from app.core.exceptions import AppException, ServiceRejectionError
from app.core.print_identity import issuer_snapshot
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_error_message

from . import document_types as dt
from ._document_day import document_day_async
from ._lot_parts import restate_lot_expiry
from ._over_receipt import (
    SURPLUS_CODE,
    assert_over_receipt_allowed_async,
    is_surplus,
)
from ._types import UndatedLine
from ._wms_line_utils import _line_template_id, _resolve_uom_symbol
from .document_profile_service import resolve_document_tax_rate
from .inventory_period_service import (
    check_period_for_a_correction_async,
    check_period_not_closed_async,
)
from .models import QUARANTINE_CODES, Document, DocumentLine, TaxHandling
from .schemas import DocumentComplete
from .tax_rate_assignment_service import product_tax_rates_async

if TYPE_CHECKING:
    from app.core.contracts import OrganizationDTO

    from .models import DocumentProfile


class ReceiptExpiryRequiredError(AppException):
    """400 — a FEFO receipt line would go on the shelf undated.

    Completion, which API callers reach directly, asks what the receiving screens ask
    per scan: a structured envelope with a stable code and one row per undated line.
    """

    def __init__(self, lines: list[UndatedLine]) -> None:
        super().__init__(
            status_code=400,
            code='RECEIPT_EXPIRY_REQUIRED',
            message=get_error_message(
                'document_receipt_lines_need_expiry',
                get_current_lang(),
                lines=', '.join(
                    f'{row["line_number"]} ({row["product"]})' for row in lines
                ),
            ),
            extra={'lines': lines},
        )


def answer_lot_expiry(
    doc: Document,
    line: DocumentLine,
    batch_number: str | None,
    expiry_date: date | None,
    rejected_expiry_date: date | None,
) -> None:
    """Put the answer to which date is right for a lot on the document."""
    name = line.serial_number or (batch_number or '').strip() or line.batch_number
    template_id = _line_template_id(line)
    if name and template_id and expiry_date and rejected_expiry_date:
        restate_lot_expiry(
            doc.lines, template_id, name, expiry_date, rejected_expiry_date
        )


def keep_line_tracking(
    line: DocumentLine,
    batch_number: str | None,
    expiry_date: date | None,
) -> None:
    """Put a lot and expiry that arrived with a booking on the line it books.

    Only where the line has none: an earlier answer is never restated.
    """
    if batch_number and line.batch_number is None:
        line.batch_number = batch_number.strip()
    if expiry_date is not None and line.expiry_date is None:
        line.expiry_date = expiry_date


async def resolve_line_tax_rates_async(
    db: AsyncSession,
    org_id: UUID,
    profile: DocumentProfile,
    template_ids: Iterable[UUID | None],
) -> dict[UUID | None, Decimal | None]:
    """The rate each line's goods take under the profile's tax handling.

    The product's or its category's rate first (``product_tax_rates_async``). Otherwise,
    under ``SIMPLE_RATE``, the document's: the profile's entry, or the country's when it
    has none. A profile charging no tax, or no entry and no country row, leaves the line
    untaxed (worth its net).
    """
    wanted = list(dict.fromkeys(template_ids))
    if profile.tax_handling == TaxHandling.NONE:
        return dict.fromkeys(wanted)
    named = await product_tax_rates_async(db, org_id, wanted)
    default = (
        await resolve_document_tax_rate(db, org_id, profile)
        if profile.tax_handling == TaxHandling.SIMPLE_RATE
        else None
    )
    return {
        template_id: (
            named[template_id]
            if template_id is not None and template_id in named
            else default
        )
        for template_id in wanted
    }


async def _apply_line_tax_rates(
    db: AsyncSession,
    org_id: UUID,
    profile: DocumentProfile,
    lines: list[DocumentLine],
) -> None:
    """Put a tax rate on every line that names none, by
    ``resolve_line_tax_rates_async``, the rule a screen's value preview asks.
    """
    if profile.tax_handling == TaxHandling.NONE:
        return
    open_lines = [line for line in lines if line.tax_rate is None]
    if not open_lines:
        return
    rates = await resolve_line_tax_rates_async(
        db, org_id, profile, (line.product_template_id for line in open_lines)
    )
    for line in open_lines:
        line.tax_rate = rates.get(line.product_template_id)


async def _check_document_period_open(
    db: AsyncSession,
    org_id: UUID,
    doc: Document,
    *,
    on: date | None = None,
) -> date:
    """The month a document belongs to has to be open to act on it.

    A correction's date is not editable, so its refusal offers only reopening the month.
    Returns the checked day, for the caller's own refusal.
    """
    if on is None:
        on = await document_day_async(db, org_id, doc)
    if doc.type == dt.CORRECTION:
        await check_period_for_a_correction_async(db, org_id, on)
    else:
        await check_period_not_closed_async(db, org_id, on)
    return on


def _build_partner_snapshot(partner: PartnerDTO) -> dict[str, Any]:
    return {
        'name': partner.name,
        'code': partner.code,
        'tax_id': partner.tax_id,
        'address': partner.address,
        'email': partner.email,
        'phone': partner.phone,
    }


def _freeze_print_details(
    doc: Document, organization: OrganizationDTO | None
) -> dict[str, Any]:
    """What the printout states about the issuer and the places, as of now."""
    return {
        'issuer': issuer_snapshot(organization),
        'source_location': doc.source_location.name if doc.source_location else None,
        'target_location': doc.target_location.name if doc.target_location else None,
    }


def _counted_and_explained(line: DocumentLine) -> bool:
    """Whether the reason on a line answers for how much of it arrived.

    A draft may state held-back goods before anything is counted: that reason is not
    about a shortfall.
    """
    return bool(line.discrepancy_code) and not (
        line.held_quantity and not line.done_quantity
    )


def _default_execution_quantities(lines: Iterable[DocumentLine]) -> None:
    """Complete every line nobody answered for as delivered in full.

    A short line naming a discrepancy is an answer (skipped, or took less and said why):
    filling it would book stock that never arrived and raise no backorder.

    A code on a line exactly at its quantity is stale and cleared. A surplus keeps its
    reason, as a shortage does.
    """
    for line in lines:
        done = line.done_quantity or Decimal('0')
        held = line.held_quantity or Decimal('0')
        if _counted_and_explained(line) and done < line.expected_quantity:
            continue
        if done == 0:
            line.done_quantity = line.expected_quantity
        if line.done_quantity == line.expected_quantity and not held:
            # A line that says part of what arrived is held back keeps the
            # code that says why, even when the delivery itself is full.
            line.discrepancy_code = None
            line.discrepancy_reason = None
        elif is_surplus(line, line.done_quantity, line.expected_quantity):
            if not line.discrepancy_code:
                line.discrepancy_code = SURPLUS_CODE
                line.discrepancy_reason = None


def refuse_a_held_quantity_the_line_cannot_mean(
    document_type: str | None,
    done_quantity: Decimal,
    held_quantity: Decimal,
    discrepancy_code: str | None,
) -> None:
    """The three things a held quantity has to be to be believable.

    Part of what arrived (not negative, not over done), only on a receipt, and with a
    reason: Damage or Quality hold.
    """
    if held_quantity < 0:
        raise ServiceRejectionError(
            'document_held_quantity_negative', quantity=held_quantity
        )
    if held_quantity > done_quantity:
        raise ServiceRejectionError(
            'document_held_quantity_above_received',
            quantity=held_quantity,
            received=done_quantity,
        )
    if held_quantity and not (document_type and dt.is_receipt(document_type)):
        raise ServiceRejectionError('document_held_quantity_needs_receipt')
    if held_quantity and discrepancy_code not in QUARANTINE_CODES:
        raise ServiceRejectionError('document_held_quantity_needs_code')


def _lines_in_words(lines: Iterable[tuple[int, str | None]]) -> str:
    """Each line's number with its goods: a bare number reads as a count."""
    return ', '.join(
        f'{number} ({name})' if name else str(number) for number, name in lines
    )


def _require_every_line_answered(
    doc: Document, answered: Collection[UUID] = ()
) -> None:
    """Refuse a completion that would book unanswered lines as delivered.

    A short line with no reason means nobody answered for it. A client sending no body,
    or naming only some lines, would book stock that never arrived, so it has to say
    ``complete_as_planned``.

    ``answered`` names the lines the body answered (zero is an answer). A line left out
    keeps what a session wrote; one with nothing written and no reason is refused. A
    correction needs no answers: its lines are the deltas.
    """
    if doc.type == 'CORRECTION':
        return

    def reached(line: DocumentLine) -> bool:
        return (line.done_quantity or Decimal('0')) >= line.expected_quantity > 0

    unanswered = [
        (line.line_number, line.name)
        for line in doc.lines
        if line.id not in answered
        and not _counted_and_explained(line)
        and not reached(line)
    ]
    if unanswered:
        raise ServiceRejectionError(
            'document_complete_unanswered_lines',
            lines=_lines_in_words(unanswered),
        )


def _settle_an_execution_line(
    doc: Document,
    line: DocumentLine,
    *,
    done_quantity: Decimal,
    held_quantity: Decimal,
    discrepancy_code: str | None,
    discrepancy_reason: str | None,
    batch_number: str | None,
    expiry_date: date | None,
    rejected_expiry_date: date | None,
) -> None:
    """Settle one line on the quantity, reason and tracking it was answered with.

    Raises a rejected business rule rather than booking a quantity the line cannot mean.
    """
    is_correction = doc.type == 'CORRECTION'
    if not is_correction:
        if done_quantity < 0:
            raise ServiceRejectionError(
                'document_done_quantity_negative', quantity=done_quantity
            )
        refuse_a_held_quantity_the_line_cannot_mean(
            doc.type, done_quantity, held_quantity, discrepancy_code
        )
        # A receipt may exceed its expectation; the tolerance gate in
        # ``complete_document`` (or the order guard for an order line) decides. Other
        # types stop here; a receipt line must only give a reason.
        if done_quantity > line.expected_quantity and not dt.is_receipt(doc.type):
            raise ServiceRejectionError(
                'document_done_quantity_above_expected',
                quantity=done_quantity,
                expected=line.expected_quantity,
            )
        if done_quantity < line.expected_quantity and not discrepancy_code:
            raise ServiceRejectionError('document_partial_needs_discrepancy_code')
        if (
            is_surplus(line, done_quantity, line.expected_quantity)
            and not discrepancy_code
        ):
            discrepancy_code = SURPLUS_CODE
    else:
        # Corrections use signed deltas; bound by absolute expected.
        if abs(done_quantity) > abs(line.expected_quantity):
            raise ServiceRejectionError(
                'document_correction_above_expected',
                quantity=done_quantity,
                expected=line.expected_quantity,
            )
        # The delta is signed; completion must not reverse its direction.
        if done_quantity and (done_quantity > 0) != (line.expected_quantity > 0):
            raise ServiceRejectionError(
                'document_correction_sign_mismatch',
                quantity=done_quantity,
                expected=line.expected_quantity,
            )
    line.done_quantity = done_quantity
    # A count lowered here cannot leave more unscanned than it holds.
    line.unscanned_quantity = max(
        min(line.unscanned_quantity or Decimal('0'), done_quantity), Decimal('0')
    )
    line.held_quantity = Decimal('0') if is_correction else held_quantity
    # A held quantity keeps its reason code even on a full delivery.
    says_something = done_quantity != line.expected_quantity or held_quantity > Decimal(
        '0'
    )
    line.discrepancy_code = (
        discrepancy_code if (not is_correction and says_something) else None
    )
    line.discrepancy_reason = (
        discrepancy_reason if (not is_correction and says_something) else None
    )
    # The lot and expiry that rode along with this answer land on the line
    # exactly as a receiving scan's do.
    keep_line_tracking(line, batch_number, expiry_date)
    answer_lot_expiry(doc, line, batch_number, expiry_date, rejected_expiry_date)


def _apply_execution_quantities(
    doc: Document,
    execution_data: DocumentComplete | None,
) -> None:
    if execution_data is None or not execution_data.lines:
        if not (execution_data and execution_data.complete_as_planned):
            _require_every_line_answered(doc)
        _default_execution_quantities(doc.lines)
        return

    doc_line_ids = {line.id for line in doc.lines}
    execution_by_line: dict[UUID, Decimal] = {}
    held_by_line: dict[UUID, Decimal] = {}
    discrepancy_code_by_line: dict[UUID, str | None] = {}
    discrepancy_reason_by_line: dict[UUID, str | None] = {}
    batch_by_line: dict[UUID, str] = {}
    expiry_by_line: dict[UUID, date] = {}
    rejected_by_line: dict[UUID, date] = {}

    for execution_line in execution_data.lines:
        if execution_line.line_id not in doc_line_ids:
            raise ServiceRejectionError('document_execution_line_foreign')
        if execution_line.line_id in execution_by_line:
            raise ServiceRejectionError('document_execution_line_repeated')
        execution_by_line[execution_line.line_id] = execution_line.done_quantity
        if execution_line.batch_number:
            batch_by_line[execution_line.line_id] = execution_line.batch_number.strip()
        if execution_line.expiry_date is not None:
            expiry_by_line[execution_line.line_id] = execution_line.expiry_date
        if execution_line.rejected_expiry_date is not None:
            rejected_by_line[execution_line.line_id] = (
                execution_line.rejected_expiry_date
            )
        held_by_line[execution_line.line_id] = execution_line.held_quantity or Decimal(
            '0'
        )
        discrepancy_code_by_line[execution_line.line_id] = (
            execution_line.discrepancy_code
        )
        discrepancy_reason_by_line[execution_line.line_id] = (
            execution_line.discrepancy_reason.strip()
            if execution_line.discrepancy_reason
            else None
        )

    if execution_data.complete_as_planned or doc.type == 'CORRECTION':
        # Lines the body leaves out settle as in a bodiless completion: earlier answers
        # stand, the rest book as planned.
        _default_execution_quantities(
            line for line in doc.lines if line.id not in execution_by_line
        )
    else:
        _require_every_line_answered(doc, execution_by_line)

    for line in doc.lines:
        answered = line.id in execution_by_line
        # An unmentioned line keeps what it holds back: silence read as zero would
        # release goods a session just quarantined.
        _settle_an_execution_line(
            doc,
            line,
            done_quantity=execution_by_line.get(
                line.id, line.done_quantity or Decimal('0')
            ),
            held_quantity=held_by_line.get(line.id, line.held_quantity or Decimal('0')),
            discrepancy_code=(
                discrepancy_code_by_line.get(line.id)
                if answered
                else line.discrepancy_code
            ),
            discrepancy_reason=(
                discrepancy_reason_by_line.get(line.id)
                if answered
                else line.discrepancy_reason
            ),
            batch_number=batch_by_line.get(line.id),
            expiry_date=expiry_by_line.get(line.id),
            rejected_expiry_date=rejected_by_line.get(line.id),
        )


async def assert_receipt_lines_dated_async(
    db: AsyncSession, org_id: UUID, doc: Document, *, as_planned: bool = False
) -> None:
    """Ask for the expiry of every FEFO line a receipt is about to bring in.

    The rule scan and tap ask, repeated at completion, the last door onto stock. A line
    naming only a record is answered by the record's template. The lot may stay empty;
    an undated record would sort behind every dated one under FEFO.

    ``as_planned`` weighs ``expected_quantity`` instead of ``done_quantity``, for a
    one-press draft with no answers yet; it asks before the posting can be parked behind
    an approval.
    """
    if not dt.is_receipt(doc.type) or doc.stock_already_applied:
        return

    def brought(line: DocumentLine) -> Decimal:
        quantity = line.expected_quantity if as_planned else line.done_quantity
        return quantity or Decimal('0')

    candidates = [
        line for line in doc.lines if line.expiry_date is None and brought(line) > 0
    ]
    if not candidates:
        return
    # A line naming only a record takes its template from the record, so resolve all
    # before the batch fetch.
    template_id_by_line: dict[UUID, UUID | None] = {}
    for line in candidates:
        template_id = line.product_template_id
        if template_id is None and line.item_id is not None:
            item = await core_api.items.get_async(db, org_id, line.item_id)
            template_id = item.template_id if item is not None else None
        template_id_by_line[line.id] = template_id
    templates = await core_api.product_templates.get_many_async(
        db,
        org_id,
        [
            template_id
            for template_id in template_id_by_line.values()
            if template_id is not None
        ],
    )
    undated: list[UndatedLine] = []
    for line in candidates:
        template_id = template_id_by_line[line.id]
        template = templates.get(template_id) if template_id is not None else None
        if template is None:
            continue
        if core_api.stock.resolve_removal_strategy(template) != 'FEFO':
            continue
        undated.append(
            {
                'line_id': str(line.id),
                'line_number': line.line_number,
                'product': line.name or '',
            }
        )
    if undated:
        raise ReceiptExpiryRequiredError(undated)


async def assert_receipt_over_receipts_allowed_async(
    db: AsyncSession,
    org_id: UUID,
    doc: Document,
    *,
    may_exceed: bool,
) -> None:
    """Weigh every over-received receipt line the order guard does not own.

    Order-linked lines are measured by the orders module's pre-post check, and a typed
    count with no expectation has nothing to exceed. The rest are measured against their
    expected quantity with the organization's tolerance and the caller's permission: the
    ramp's gate again, as completion may name another number.
    """
    if not dt.is_receipt(doc.type):
        return
    for line in doc.lines:
        if line.source_po_line_id is not None or line.expected_is_count:
            continue
        done = line.done_quantity or Decimal('0')
        if done > line.expected_quantity:
            await assert_over_receipt_allowed_async(
                db,
                org_id,
                quantity=done,
                basis=line.expected_quantity,
                may_exceed=may_exceed,
                product=line.name,
                product_template_id=line.product_template_id,
                uom_id=line.uom_id,
            )


def _place(
    place: Any, place_id: UUID | None, known: dict[UUID, tuple[str | None, str]]
) -> None:
    """Remember a shelf the document or a line already carries loaded."""
    if place_id is not None and place is not None:
        known.setdefault(place_id, (place.short_code, place.name))


async def _load(db: AsyncSession, obj: Any, *names: str) -> None:
    """Load relationships of a row flushed in this session, where reading them from
    async code would raise.
    """
    state = sa_inspect(obj, raiseerr=False)
    missing = [name for name in names if state is not None and name in state.unloaded]
    if missing:
        await db.refresh(obj, missing)


def _line_shelves(doc: Document, line: DocumentLine) -> tuple[UUID | None, UUID | None]:
    """The shelf a line's goods left and the one they landed on.

    A dispatch or scrap takes from ``executed_location_id`` and lands nowhere. Otherwise
    goods leave the line's pin or the document's source and land on the executed shelf,
    else the one named ahead, else the document's.
    """
    if dt.is_dispatch(doc.type) or dt.is_scrap(doc.type):
        source_id = (
            line.executed_location_id
            or line.source_location_id
            or doc.source_location_id
            or (line.item.location_id if line.item is not None else None)
        )
        return source_id, None
    return (
        line.source_location_id or doc.source_location_id,
        line.executed_location_id or line.target_location_id or doc.target_location_id,
    )


async def _lots_drawn_by_line(
    db: AsyncSession, org_id: UUID, doc: Document
) -> dict[UUID, list[tuple[UUID | None, Decimal]]]:
    """The batches an outbound document's lines took, read off its journal.

    A line naming no batch draws in ranked order, so its item's lot says nothing.
    Movements carry the document, not the line: lines of one product take them in order,
    each as much as it posted.
    """
    if not (dt.is_dispatch(doc.type) or dt.is_scrap(doc.type)):
        return {}
    moves = await core_api.stock_moves.list_by_reference_async(
        db, org_id, 'document', doc.id, limit=5000
    )
    pending: dict[UUID, list[list[Any]]] = {}
    for move in sorted(moves, key=lambda m: m.created_at or datetime.min):
        if move.from_location_id is not None:
            pending.setdefault(move.product_template_id, []).append(
                [move.lot_id, move.quantity]
            )
    drawn: dict[UUID, list[tuple[UUID | None, Decimal]]] = {}
    for line in doc.lines:
        product_id = line.product_template_id or (
            line.item.template_id if line.item is not None else None
        )
        queue = pending.get(product_id) if product_id else None
        if not queue or not line.done_quantity:
            continue
        need = await core_api.uoms.to_stock_uom_async(
            db, org_id, product_id, line.done_quantity, line.uom_id
        )
        parts: list[tuple[UUID | None, Decimal]] = []
        while queue and need > 0:
            lot_id, quantity = queue[0]
            taken = min(quantity, need)
            parts.append((lot_id, taken))
            need -= taken
            if taken == quantity:
                queue.pop(0)
            else:
                queue[0][1] = quantity - taken
        if parts:
            drawn[line.id] = parts
    return drawn


async def _line_details_async(
    db: AsyncSession, org_id: UUID, doc: Document
) -> list[list[dict[str, Any]]]:
    """What each line of ``doc`` is about: product, lot, shelves and unit.

    Lets subscribers read the stock effect without fetching the document. Shelves follow
    ``_line_shelves``. The lot is the line's, else the moved record's; its id only once
    the batch exists (a confirmed receipt has none yet). A delivery or scrap reports
    what it drew (``_lots_drawn_by_line``): one entry per batch, each with its own
    ``done_quantity``, the expectation on the first.
    """
    known: dict[UUID, tuple[str | None, str]] = {}
    await _load(db, doc, 'source_location', 'target_location')
    _place(doc.source_location, doc.source_location_id, known)
    _place(doc.target_location, doc.target_location_id, known)
    # Each batch is read once and shared down the lines.
    named_batches: dict[tuple[UUID, str], Any] = {}
    for line in doc.lines:
        await _load(
            db,
            line,
            'item',
            'product_template',
            'uom',
            'executed_location',
            'source_location',
        )
    drawn = await _lots_drawn_by_line(db, org_id, doc)
    wanted_ids = {
        lot_id
        for line in doc.lines
        for lot_id in [
            *(drawn_lot_id for drawn_lot_id, _ in drawn.get(line.id, [])),
            line.item.lot_id if line.item is not None else None,
        ]
        if lot_id is not None
    }
    batches = {
        lot.id: lot
        for lot in await core_api.stock.get_lots_by_ids_async(
            db, org_id, list(wanted_ids)
        )
    }
    details: list[list[dict[str, Any]]] = []
    for line in doc.lines:
        _place(line.executed_location, line.executed_location_id, known)
        _place(line.source_location, line.source_location_id, known)
        source_id, target_id = _line_shelves(doc, line)
        for place_id in (source_id, target_id):
            if place_id is not None and place_id not in known:
                found = await core_api.locations.get_async(db, org_id, place_id)
                known[place_id] = (
                    (found.short_code, found.name) if found else (None, '')
                )

        product_id = line.product_template_id or (
            line.item.template_id if line.item is not None else None
        )
        parts: list[tuple[UUID | None, Decimal | None]] = [
            (lot_id, quantity) for lot_id, quantity in drawn.get(line.id, [])
        ] or [(None, None)]
        typed = line.serial_number or line.batch_number
        record_lot_id = line.item.lot_id if line.item is not None else None
        line_details: list[dict[str, Any]] = []
        for index, (drawn_lot_id, drawn_quantity) in enumerate(parts):
            if drawn_quantity is not None:
                wanted_id, wanted_name = drawn_lot_id, None
            else:
                wanted_id, wanted_name = (
                    (None, typed) if typed else (record_lot_id, None)
                )
            lot = None
            if product_id is not None:
                if wanted_id is not None:
                    lot = batches.get(wanted_id)
                elif wanted_name:
                    key = (product_id, wanted_name)
                    if key not in named_batches:
                        named_batches[key] = await core_api.stock.get_lot_by_name_async(
                            db, org_id, product_id, wanted_name
                        )
                    lot = named_batches[key]
            detail: dict[str, Any] = {
                'product_id': str(product_id) if product_id else None,
                'product_code': line.sku,
                'lot_id': str(lot.id) if lot else None,
                'lot_number': lot.name if lot else (wanted_name or None),
                'source_location_id': str(source_id) if source_id else None,
                'source_location_code': known[source_id][0] or known[source_id][1]
                if source_id
                else None,
                'target_location_id': str(target_id) if target_id else None,
                'target_location_code': known[target_id][0] or known[target_id][1]
                if target_id
                else None,
                'unit': _resolve_uom_symbol(line),
            }
            if drawn_quantity is not None:
                detail['done_quantity'] = float(drawn_quantity)
                if index:
                    detail['expected_quantity'] = 0.0
            line_details.append(detail)
        details.append(line_details)
    return details


async def build_document_event_payload(
    db: AsyncSession,
    doc: Document,
    org_id: UUID,
) -> dict[str, Any]:
    """Shared payload for the ``document.*`` lifecycle events.

    CONFIRMED, COMPLETED, CANCELLED, SHIPPED and the rework cancel in
    ``_document_rework_service`` publish the same per-line shape.

    ``lines`` entries keep the key order ``source_po_line_id``, ``done_quantity``,
    ``expected_quantity``; the keys of ``_line_details_async`` follow, so the payload
    only grows at the end of a line.
    """
    details = await _line_details_async(db, org_id, doc)
    lines: list[dict[str, Any]] = []
    for line, parts in zip(doc.lines, details, strict=True):
        for detail in parts:
            entry: dict[str, Any] = {
                'source_po_line_id': str(line.source_po_line_id)
                if line.source_po_line_id
                else None,
                'done_quantity': float(line.done_quantity or 0),
                'expected_quantity': float(line.expected_quantity or 0),
                **detail,
            }
            lines.append(entry)

    return {
        'organization_id': str(org_id),
        'document_id': str(doc.id),
        'document_type': doc.type,
        'lines': lines,
    }
