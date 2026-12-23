from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts import AuditAction, AuditTargetType, CountDifferenceDTO
from app.core.db_utils import acquire_advisory_lock
from app.core.events import emit_transactional_safe
from app.core.exceptions import ServiceRejectionError, StockUnavailableError
from app.core.public_api import core_api

from . import document_types as dt
from ._document_status_history import record_status_change
from ._document_workflow_helpers import (
    _freeze_print_details,
    build_document_event_payload,
)
from ._line_reversals import (
    applied_corrections_async,
    correctable_quantities_async,
    line_holdings_async,
    reversible_quantities_async,
    stock_the_document_posted_was_used_async,
)
from ._over_receipt import assert_over_receipt_allowed_async
from ._po_receipt_guard import order_line_remaining_async
from ._types import CorrectionDelta
from .document_numbering_service import (
    generate_number,
    is_temporary_number,
    temporary_number,
)
from .document_profile_service import get_or_create_profile, resolve_document_currency
from .document_type_config_service import get_type_config
from .document_value_service import recompute_document_values
from .events import DocumentEvent
from .inventory_period_service import check_period_for_a_correction_async
from .models import (
    CorrectionReasonCode,
    Document,
    DocumentLine,
    DocumentRelation,
    DocumentStatus,
    DocumentType,
)

#: Refusals that mean part of the stock the original posted is gone:
#: a record or a shelf left short, or a line something else already restated.
#: They reach the reader as one sentence about an undo, with the way out.
_UNDO_STOCK_KEYS: frozenset[str] = frozenset(
    {
        'document_correction_below_zero',
        'document_correction_would_go_negative',
        'document_insufficient_stock',
        'document_insufficient_stock_expired',
        'document_insufficient_stock_record_elsewhere',
        'document_insufficient_stock_record_on_a_module_place',
        'document_return_quantity_exceeds_left',
        'transfer_more_than_the_record_holds',
    }
)


def _line_number_of(delta: CorrectionDelta) -> int:
    """The number of the original line a correction delta restates."""
    number = delta.get('original_line_number') or delta.get('line_number')
    assert number is not None
    return int(number)


def _corrected_place(original: Document, lines: list[DocumentLine]) -> UUID | None:
    """The place a correction names at the top.

    A putaway rule can send a delivery elsewhere than its document asked, so a
    correction of a receipt names where the corrected goods landed. Lines that
    landed in several places leave the original's own target standing.
    """
    if dt.is_receipt(original.type):
        landed = {line.executed_location_id for line in lines} - {None}
        if len(landed) == 1:
            return landed.pop()
    return original.target_location_id


async def _read_correction_back(db: AsyncSession, correction_id: UUID) -> Document:
    """Read the correction the way a GET would, not by refreshing the object
    we just built.

    Its lines sit in the identity map with their unit never loaded, and
    neither a refresh nor a plain re-select re-fires an eager loader on an
    instance that is already there — so the response serializer reached for
    ``line.uom`` and found a lazy load on an async session. A correction of a
    line that named a unit crashed on the way out, after it had already been
    written.
    """
    return (
        (
            await db.execute(
                select(Document)
                .options(selectinload(Document.lines))
                .where(Document.id == correction_id)
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .one()
    )


async def create_correction(
    db: AsyncSession,
    corrects_document_id: UUID,
    correction_lines: list[CorrectionDelta],
    org_id: UUID,
    user_id: UUID,
    notes: str | None = None,
    reason_code: str | None = None,
    *,
    may_exceed_over_receipt: bool = False,
    relation_type: str = 'corrects',
) -> Document:
    # A correction's date is the day it is written and its screen offers no
    # field to move it, so one born into a closed month could never be
    # applied, edited or cancelled. The guard stands at the door, where the
    # message can still be acted on — by reopening the month.
    await check_period_for_a_correction_async(
        db, org_id, await core_api.organizations.today_async(db, org_id)
    )
    await acquire_advisory_lock(db, f'document_correction:{corrects_document_id}')
    result = await db.execute(
        select(Document).where(
            Document.id == corrects_document_id,
            Document.organization_id == org_id,
        )
    )
    original = result.scalars().first()
    if not original:
        raise ServiceRejectionError('document_not_found')
    if original.status != DocumentStatus.COMPLETED.value:
        raise ServiceRejectionError('document_correction_requires_completed')
    # A type with no direction (an adjustment) is refused here, where the
    # correction would be written, and not at completion, where it would fail
    # after it had already been saved and confirmed.
    dt.correction_sign(original.type)
    # A document that only records a movement another step made (a recipe's
    # internal issue, whose goods the picking session took) posted nothing
    # itself. A correction of it would apply its delta to a shelf the
    # original never touched, so the same goods would move twice.
    if original.stock_already_applied:
        raise ServiceRejectionError('document_correction_posts_nothing')

    original_lines_by_number: dict[int, DocumentLine] = {
        line.line_number: line for line in original.lines
    }

    if not correction_lines:
        raise ServiceRejectionError('document_correction_no_lines')

    for delta in correction_lines:
        ln = delta.get('original_line_number') or delta.get('line_number')
        if ln not in original_lines_by_number:
            raise ServiceRejectionError(
                'document_original_line_missing', line=ln, number=original.number
            )

    # the negative side is bounded by what is actually still there —
    # what the line executed, less what earlier corrections and returns have
    # already taken off it. Bounding it by the original figure meant a
    # delivery of ten accepted a correction of minus ten twice over.
    # Positive deltas have no floor to hit; the over-receipt gate below is
    # what bounds them.
    left_on_line = await correctable_quantities_async(
        db,
        org_id,
        original,
        [
            original_lines_by_number[_line_number_of(delta)]
            for delta in correction_lines
        ],
    )
    for delta in correction_lines:
        ln = _line_number_of(delta)
        original_line = original_lines_by_number[ln]
        qty_delta = Decimal(str(delta['quantity_delta']))
        # The unit's own step, the same question ``build_document_line`` asks
        # of every line that comes in through the document form; this path
        # builds its lines by hand. An undo types nothing: it takes back the
        # posted figure, such as an opened package's 0.8 of a piece, which
        # nobody can edit. The magnitude is measured: a delta is signed, and
        # the precision gate refuses a negative number.
        if original_line.uom_id is not None and relation_type != 'reverses':
            await core_api.uoms.validate_quantity_precision_async(
                db, original_line.uom_id, abs(qty_delta), org_id
            )
        left = left_on_line[original_line.id].quantity
        if left + qty_delta < 0:
            raise ServiceRejectionError(
                'document_correction_below_zero',
                delta=qty_delta,
                line=ln,
                left=left,
                done=original_line.done_quantity,
            )
        # A positive correction raises what the receipt brought, so it
        # passes the same gate the ramp does: within the organization's
        # over-receipt tolerance anyone may record it, past that only a
        # holder of ``warehouse:receive_over_tolerance``. An order-linked
        # line is measured against what is left on its order line — the
        # figure the order guard will weigh again when the correction is
        # confirmed and completed.
        if qty_delta > 0 and (
            dt.is_receipt(original.type) or original_line.source_po_line_id is not None
        ):
            remaining: Decimal | None = None
            if original_line.source_po_line_id is not None:
                remaining = await order_line_remaining_async(
                    db, org_id, original_line, exclude_doc_id=None
                )
            if remaining is not None:
                delta_in_stock = await core_api.uoms.to_stock_uom_async(
                    db,
                    org_id,
                    original_line.product_template_id,
                    qty_delta,
                    original_line.uom_id,
                )
                await assert_over_receipt_allowed_async(
                    db,
                    org_id,
                    quantity=delta_in_stock,
                    basis=remaining,
                    may_exceed=may_exceed_over_receipt,
                )
            else:
                # What the line received, held part included: the shelf's
                # share is a floor for removing, not a measure of the receipt.
                await assert_over_receipt_allowed_async(
                    db,
                    org_id,
                    quantity=(
                        await reversible_quantities_async(db, org_id, [original_line])
                    )[original_line.id]
                    + qty_delta,
                    basis=original_line.expected_quantity,
                    may_exceed=may_exceed_over_receipt,
                )

    # A correction is a draft like any other: it carries an identifier until
    # confirmation draws its number (see document_numbering_service).
    correction = Document(
        organization_id=org_id,
        type=DocumentType.CORRECTION.value,
        number=temporary_number(),
        status=DocumentStatus.DRAFT.value,
        corrects_document_id=corrects_document_id,
        partner_id=original.partner_id,
        source_location_id=original.source_location_id,
        target_location_id=_corrected_place(
            original,
            [
                original_lines_by_number[_line_number_of(delta)]
                for delta in correction_lines
            ],
        ),
        external_reference=original.number,
        notes=notes,
        reason_code=reason_code,
        # Other modules' fields restate the document's own: a certificate or
        # a customs code a module required on the original is the same on
        # the part of it the correction takes back.
        meta_data=original.meta_data,
        created_by=user_id,
        # The money of a correction is the money of the document it corrects,
        # not the organization's current default: restating part of a EUR
        # receipt in USD would be a different claim. Built by hand, this header
        # was the one that carried no currency at all, and a single such
        # document made the register read as multi-currency and drop the
        # month's totals.
        currency=original.currency,
    )
    db.add(correction)
    await db.flush()
    record_status_change(
        db,
        correction,
        DocumentStatus.DRAFT.value,
        changed_by=user_id,
        changed_at=correction.created_at,
    )

    for i, delta in enumerate(correction_lines, start=1):
        ln = delta.get('original_line_number') or delta.get('line_number')
        assert ln is not None
        original_line = original_lines_by_number[ln]
        qty_delta = Decimal(str(delta['quantity_delta']))

        corr_line = DocumentLine(
            document_id=correction.id,
            item_id=original_line.item_id,
            product_template_id=original_line.product_template_id,
            name=original_line.name,
            brand=original_line.brand,
            barcode=original_line.barcode,
            quantity=qty_delta,
            expected_quantity=qty_delta,
            done_quantity=Decimal('0'),
            uom_id=original_line.uom_id,
            batch_number=original_line.batch_number,
            serial_number=original_line.serial_number,
            unit_price=original_line.unit_price,
            tax_rate=original_line.tax_rate,
            notes=delta.get('notes'),
            line_number=i,
            corrects_line_id=original_line.id,
            # The order provenance travels with the line. Without it the
            # order never saw the correction: ``quantity_received`` is
            # recomputed from lines that name their order line, and the
            # order guard had nothing to weigh — so a positive correction
            # added stock and left the order reading the old figure.
            source_po_line_id=original_line.source_po_line_id,
            meta_data=original_line.meta_data,
        )
        db.add(corr_line)

    # Every other type has its values computed on creation; this one copied the
    # unit prices and stopped there, so a correction showed a partner an
    # invoice with no amount on it. The refresh is what makes the lines
    # readable — the collection was never loaded, and touching it lazily inside
    # an async session is an error, not a query.
    await db.flush()
    await db.refresh(correction, ['lines'])
    recompute_document_values(correction)

    relation = DocumentRelation(
        source_document_id=correction.id,
        target_document_id=corrects_document_id,
        relation_type=relation_type,
    )
    db.add(relation)

    # The correction names the delivery it corrects, so "who changed the
    # books on this delivery" has an answer without joining anything.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=correction.id,
        snapshot={
            'number': correction.number,
            'type': correction.type,
            'corrects_number': original.number,
            'reason_code': reason_code,
        },
    )

    return await _read_correction_back(db, correction.id)


async def get_corrections_for_document(
    db: AsyncSession,
    document_id: UUID,
    org_id: UUID,
) -> list[Document]:
    result = await db.execute(
        select(Document)
        .options(selectinload(Document.lines).selectinload(DocumentLine.uom))
        .where(
            Document.corrects_document_id == document_id,
            Document.organization_id == org_id,
        )
        .order_by(Document.created_at.desc())
    )
    corrections = list(result.scalars().all())
    if corrections:
        await _attach_correction_line_summaries(db, org_id, document_id, corrections)
    return corrections


async def _attach_correction_line_summaries(
    db: AsyncSession,
    org_id: UUID,
    document_id: UUID,
    corrections: list[Document],
) -> None:
    """Name on each correction what its lines changed and what the line stood at.

    The correction's own lines are numbered in their own order, so the summary
    reads the original line's number through ``corrects_line_id``. The
    original's booked quantity plus every correction up to this one that
    restated it is what the line stands at after it. A draft, a cancelled
    correction and an Undo reversal restate nothing, so their rows carry no
    resulting quantity.
    """
    line_ids = {
        line.corrects_line_id
        for correction in corrections
        for line in correction.lines
        if line.corrects_line_id is not None
    }
    originals: dict[UUID, DocumentLine] = {}
    if line_ids:
        rows = await db.execute(
            select(DocumentLine).where(
                DocumentLine.id.in_(line_ids),
                DocumentLine.document_id == document_id,
            )
        )
        originals = {line.id: line for line in rows.scalars()}
    # The same answer the original's lines are restated by.
    _, restating = await applied_corrections_async(db, org_id, list(originals.values()))

    running: dict[UUID, Decimal] = {}
    for correction in sorted(
        corrections, key=lambda doc: (doc.created_at, str(doc.id))
    ):
        summaries: list[dict[str, object]] = []
        for line in correction.lines:
            if line.corrects_line_id is None:
                continue
            original = originals.get(line.corrects_line_id)
            line_number = (
                original.line_number if original is not None else line.line_number
            )
            booked = original.done_quantity if original is not None else Decimal('0')
            resulting: Decimal | None = None
            if correction.id in restating:
                running[line.corrects_line_id] = (
                    running.get(line.corrects_line_id, Decimal('0')) + line.quantity
                )
                resulting = booked + running[line.corrects_line_id]
            summaries.append(
                {
                    'line_number': line_number,
                    'name': line.name,
                    'quantity': line.quantity,
                    'quantity_delta': line.quantity,
                    'resulting_quantity': resulting,
                    'uom_symbol': line.uom.symbol if line.uom is not None else None,
                    'uom': line.uom,
                }
            )
        correction.correction_lines = summaries  # type: ignore[attr-defined]


async def _create_reversing_return(
    db: AsyncSession,
    original: Document,
    correction_lines: list[CorrectionDelta],
    org_id: UUID,
    user_id: UUID,
) -> Document:
    """Write the transfer's reversal through the return service.

    A transfer moves a record between shelves; a correction of one writes two
    movements and states no record at the shelf the goods come back to, so
    the stock would be counted in the ledger and missing from the records.
    The return door moves the record itself. It is a reversal all the same,
    and the ``reverses`` relation says so beside the ``returns`` one.
    """
    from .document_return_service import create_return
    from .models import ReturnReasonCode

    reversal = await create_return(
        db,
        original_id=original.id,
        lines=[
            {
                'original_line_number': line['original_line_number'],
                'return_quantity': -line['quantity_delta'],
            }
            for line in correction_lines
        ],
        org_id=org_id,
        user_id=user_id,
        # A return carries a reason of its own; "other" is the honest one for
        # a reversal the system writes — the ``reverses`` relation is what
        # names what happened, not a code written into a stored note.
        reason_code=ReturnReasonCode.OTHER.value,
    )
    db.add(
        DocumentRelation(
            source_document_id=reversal.id,
            target_document_id=original.id,
            relation_type='reverses',
        )
    )
    return reversal


async def undo_document(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    user_id: UUID,
    *,
    may_exceed_over_receipt: bool = False,
) -> Document:
    """Reverse everything a completed document posted, in one transaction.

    The reference data it keeps asking for is read once, and the rows it
    appends are written together when it ends (``posting_batch``).
    """
    async with core_api.stock.posting_scope_async(db):
        return await _undo_document(
            db,
            org_id,
            doc_id,
            user_id,
            may_exceed_over_receipt=may_exceed_over_receipt,
        )


def _refuse_an_undo_of_held_goods(original: Document) -> None:
    """Refuse the undo of a receipt that held part of a line back.

    The held part was booked on the quarantine shelf under a record of its
    own, and a reversal reaches only the record the line points at. Taking
    everything back is therefore not on offer: the reader deals with the held
    goods and corrects the rest.
    """
    if any(line.held_quantity for line in original.lines):
        raise ServiceRejectionError('document_undo_held_goods')


async def _refuse_an_undo_of_claimed_goods(
    db: AsyncSession, org_id: UUID, lines: list[DocumentLine]
) -> None:
    """Name the unposted document that holds what is left of *lines*.

    It leaves nothing to undo while having reversed nothing.
    """
    holdings = await line_holdings_async(db, org_id, lines, unposted_first=True)
    for line in lines:
        holding = holdings.get(line.id)
        if holding is None or holding.document is None or holding.pending <= 0:
            continue
        number = holding.document.number
        sentence_key = None
        if is_temporary_number(number):
            sentence_key = (
                'document_undo_held_by_draft_correction'
                if holding.document.type == DocumentType.CORRECTION.value
                else 'document_undo_held_by_draft_return'
            )
            # The tail is what the screens call a draft by.
            number = number[-4:]
        raise ServiceRejectionError(
            'document_undo_held_by_open_document',
            sentence_key=sentence_key,
            number=number,
        )


async def _undo_document(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    user_id: UUID,
    *,
    may_exceed_over_receipt: bool = False,
) -> Document:
    """Reverse everything a completed document posted, in one transaction.

    The way back from a typo on the one-step screen. "Undo" writes the
    correction a reader would otherwise build by hand — one line per line of
    the original, carrying the negative of what is still reversible — and
    posts it through the same confirmation and completion doors as any other
    document. The original keeps its status and its number; the ``reverses``
    relation is what lets its screen name the correction that put the stock
    back.

    What is still reversible is measured against the line, so a line a
    correction or a return has already touched is undone by what is left of
    it rather than refused. What is still on the shelf is measured against
    the movement ledger: stock the original posted that a later movement has
    since taken off that shelf refuses the undo even when another receipt
    has replenished it, because the replacement goods are not the ones the
    original brought. A shortage the completion itself finds is answered
    here too, as one sentence pointing at a correction: the same stock
    question, asked by the door that writes it, instead of a second rule
    that could disagree.

    Nothing commits here — the request owns the transaction, so a refusal
    after the correction was written leaves no draft, no number and no stock
    behind (see ``AGENTS.md`` "Transaction ownership").
    """
    # Taken before the lines are read, so two undos of one document measure
    # the same "what is left" one after the other. The correction service
    # takes the same lock; it is re-entrant inside a transaction.
    await acquire_advisory_lock(db, f'document_correction:{doc_id}')
    original = (
        (
            await db.execute(
                select(Document)
                .options(selectinload(Document.lines))
                .where(Document.id == doc_id, Document.organization_id == org_id)
            )
        )
        .scalars()
        .first()
    )
    if not original:
        raise ServiceRejectionError('document_not_found')
    if dt.normalize(original.type) not in dt.UNDOABLE_TYPES:
        raise ServiceRejectionError('document_undo_type_not_supported')
    if original.status != DocumentStatus.COMPLETED.value:
        raise ServiceRejectionError('document_undo_requires_completed')
    # Undo reverses what the document posted. A document marked as a record
    # of a movement another step already made posted nothing — reversing it
    # would put back goods that step's own movement never took from the
    # shelf, so the shelf would end up one issue richer than it was.
    if original.stock_already_applied:
        raise ServiceRejectionError('document_undo_posts_nothing')
    _refuse_an_undo_of_held_goods(original)

    # A transfer is reversed through the return service: the goods themselves
    # have to change shelves, and a transfer correction's two movements state
    # no record at the shelf they come back to (see ``execute_correction``).
    # The return door moves the record back the way the transfer moved it.
    if dt.is_transfer(original.type):
        await acquire_advisory_lock(db, f'document_return:{doc_id}')

    correction_lines: list[CorrectionDelta] = []
    reversible = await reversible_quantities_async(db, org_id, original.lines)
    for line in original.lines:
        left = reversible[line.id]
        if left > 0:
            correction_lines.append(
                {
                    'original_line_number': line.line_number,
                    'quantity_delta': -left,
                }
            )
    if not correction_lines:
        await _refuse_an_undo_of_claimed_goods(db, org_id, original.lines)
        raise ServiceRejectionError('document_undo_nothing_left')
    if await stock_the_document_posted_was_used_async(db, org_id, original):
        raise ServiceRejectionError('document_undo_stock_used')

    # Imported here: the workflow transitions pull the approval and stock
    # graph, and this service is loaded by the router before either is needed.
    from ._document_workflow_transitions import complete_document, confirm_document
    from .schemas import DocumentComplete

    try:
        if dt.is_transfer(original.type):
            reversal = await _create_reversing_return(
                db, original, correction_lines, org_id, user_id
            )
        else:
            reversal = await create_correction(
                db,
                corrects_document_id=doc_id,
                correction_lines=correction_lines,
                org_id=org_id,
                user_id=user_id,
                # An undo is the reader saying the posting was a mistake; it
                # is a correction like any other in the register, and says so.
                reason_code=CorrectionReasonCode.DATA_ENTRY_ERROR.value,
                may_exceed_over_receipt=may_exceed_over_receipt,
                relation_type='reverses',
            )
        reversal = await confirm_document(
            db,
            org_id,
            reversal.id,
            user_id,
            may_exceed_over_receipt=may_exceed_over_receipt,
            # An approval was the only thing between the reversal and the
            # stock: granting it posts the reversal, as it does for the
            # one-step action.
            complete_on_approval=True,
            # Completed in this transaction, which asks the records the same
            # question and takes the number back with a refusal.
            precheck_correction_records=False,
        )
        # An approval standing in front of the reversal parks it: the stock
        # moves when the approval is granted, and the caller says so.
        if reversal.status == DocumentStatus.CONFIRMED.value:
            reversal = await complete_document(
                db,
                org_id,
                reversal.id,
                user_id,
                DocumentComplete(complete_as_planned=True),
                may_exceed_over_receipt=may_exceed_over_receipt,
            )
    except StockUnavailableError as exc:
        # The shelf holds less than the original posted. The stock
        # service's sentence already names the product, the shelf and the
        # numbers; answer with it and point at the partial correction.
        raise ServiceRejectionError('document_undo_blocked', reason=str(exc)) from exc
    except ServiceRejectionError as exc:
        # The record itself holds less than the quantity — the same "used
        # since" answered where the delta is applied, or the return's own
        # bound when another document restated the line first.
        if exc.key in _UNDO_STOCK_KEYS:
            raise ServiceRejectionError('document_undo_stock_used') from exc
        raise

    await db.flush()
    await db.refresh(reversal, attribute_names=['lines'])
    return reversal


async def record_count_differences(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    *,
    location_id: UUID,
    differences: list[CountDifferenceDTO],
    reference: str,
    notes: str | None = None,
) -> Document:
    """The register's copy of what a count changed: one stock adjustment.

    The count has already moved the stock, line by line under its own locks
    and checks, so the document is written as done and marked as a record of
    a movement already applied — nothing here posts a quantity, and nothing
    about it can post one later. It is numbered, completed and announced in
    the caller's transaction: a count that fails to close leaves no document
    behind, and a closed count is never without one.

    The lines are signed, as an adjustment's are (counted minus held). The
    count is the decision, so the document asks for no approval of its own:
    a difference past the count's tolerance was accepted by the person
    allowed to accept it before anything got this far.
    """
    today = await core_api.organizations.today_async(db, org_id)
    type_config = await get_type_config(db, org_id, DocumentType.ADJUSTMENT.value)
    profile = await get_or_create_profile(db, org_id)
    now = datetime.now(UTC)
    doc = Document(
        organization_id=org_id,
        type=DocumentType.ADJUSTMENT.value,
        number=await generate_number(
            db,
            org_id,
            DocumentType.ADJUSTMENT.value,
            type_config.sequence_format if type_config else None,
            today,
        ),
        status=DocumentStatus.COMPLETED.value,
        target_location_id=location_id,
        scheduled_date=today,
        external_reference=reference,
        notes=notes,
        stock_already_applied=True,
        currency=await resolve_document_currency(db, org_id, profile),
        created_by=user_id,
        confirmed_by=user_id,
        confirmed_at=now,
        completed_by=user_id,
        completed_at=now,
    )
    db.add(doc)
    await db.flush()
    record_status_change(
        db,
        doc,
        DocumentStatus.DRAFT.value,
        changed_by=user_id,
        changed_at=doc.created_at,
    )
    record_status_change(
        db,
        doc,
        DocumentStatus.CONFIRMED.value,
        old_status=DocumentStatus.DRAFT.value,
        changed_by=user_id,
        changed_at=now,
    )
    record_status_change(
        db,
        doc,
        DocumentStatus.COMPLETED.value,
        old_status=DocumentStatus.CONFIRMED.value,
        changed_by=user_id,
        changed_at=now,
    )
    for number, difference in enumerate(differences, start=1):
        db.add(
            DocumentLine(
                document_id=doc.id,
                item_id=difference.item_id,
                product_template_id=difference.product_template_id,
                name=difference.name,
                quantity=difference.quantity_delta,
                expected_quantity=difference.quantity_delta,
                done_quantity=difference.quantity_delta,
                uom_id=difference.uom_id,
                batch_number=difference.batch_number,
                expiry_date=difference.expiry_date,
                notes=difference.notes,
                meta_data=difference.meta_data,
                line_number=number,
                target_location_id=difference.location_id or location_id,
            )
        )
    await db.flush()
    await db.refresh(doc, ['lines', 'target_location'])
    recompute_document_values(doc, executed=True)
    # Written as done, so confirm_document never sees it: the same snapshot
    # a confirmed document takes, or this record would print the company and
    # the shelf as they are on the day it is reprinted.
    doc.print_snapshot = _freeze_print_details(
        doc, await core_api.organizations.get_async(db, org_id)
    )

    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot={
            'number': doc.number,
            'type': doc.type,
            'new_status': doc.status,
            'lines': len(differences),
            # The reference is a count's or a tool's machine key
            # (``stock_take:<id>``, ``mcp:<id>``) and says nothing a journal
            # reader can follow; the document page names its source in words.
        },
        reason='document_completed',
    )
    await emit_transactional_safe(
        db,
        DocumentEvent.COMPLETED,
        await build_document_event_payload(db, doc, org_id),
    )
    return doc
