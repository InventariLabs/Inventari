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
    refuse_a_transfer_correction_async,
    returns_among_async,
    reversible_quantities_async,
    stock_the_document_posted_was_used_async,
)
from ._over_receipt import assert_over_receipt_allowed_async
from ._po_receipt_guard import (
    assert_order_surplus_allowed_async,
    order_line_remaining_async,
)
from ._transfer_correction import create_transfer_correction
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

#: Refusals meaning part of the posted stock is gone (a record or shelf short, or a line
#: already restated); the reader gets one undo sentence.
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

    A putaway rule may land a receipt elsewhere, so this names where the goods landed;
    with several places the original's target stands.
    """
    if dt.is_receipt(original.type):
        landed = {line.executed_location_id for line in lines} - {None}
        if len(landed) == 1:
            return landed.pop()
    return original.target_location_id


async def _read_correction_back(db: AsyncSession, correction_id: UUID) -> Document:
    """Read the correction the way a GET would, not by refreshing the built object.

    Its lines' units are unloaded, and neither refresh nor re-select fires an eager
    loader on an existing instance, so serializing would lazy-load.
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
    created_by_module: str | None = None,
) -> Document:
    # A correction is dated today with no field to move it, so one born into a closed
    # month would be stuck: refuse here.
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
    await refuse_a_transfer_correction_async(db, org_id, original)
    # A type with no direction (adjustment) is refused now, not at completion after it
    # was saved and confirmed.
    dt.correction_sign(original.type)
    # A record of a movement another step made (recipe's internal issue) posted nothing,
    # so correcting it would move the goods twice.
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

    # A negative delta is bounded by what is still there (executed, less earlier
    # corrections and returns); positive ones by the over-receipt gate.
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
        # The form's precision rule, asked here as these lines are built by hand. Undo
        # is exempt: it takes back the posted figure (an opened package's 0.8).
        # Magnitude, since the gate refuses negatives.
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
        # A positive correction passes the ramp's gate: within tolerance anyone, past it
        # ``warehouse:receive_over_tolerance``. An order-linked line is measured against
        # what is left on the order line.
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
                await assert_order_surplus_allowed_async(
                    db,
                    org_id,
                    original_line,
                    quantity=delta_in_stock,
                    remaining=remaining,
                    may_exceed=may_exceed_over_receipt,
                    exclude_doc_id=None,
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

    if dt.is_transfer(original.type):
        transfer = await create_transfer_correction(
            db,
            original,
            correction_lines,
            org_id,
            user_id,
            notes,
            reason_code,
            created_by_module,
        )
        return await _read_correction_back(db, transfer.id)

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
        # Module fields (certificate, customs code) apply to the part taken back too.
        meta_data=original.meta_data,
        created_by=user_id,
        created_by_module=created_by_module,
        # The corrected document's currency, not the organization's; without one the
        # register reads as multi-currency.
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
            # The order link travels: ``quantity_received`` and the order guard read it.
            source_po_line_id=original_line.source_po_line_id,
            meta_data=original_line.meta_data,
        )
        db.add(corr_line)

    # Compute line values; refresh first, as a lazy load fails in an async session.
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
            **({'module': created_by_module} if created_by_module else {}),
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

    The original's line number is read through ``corrects_line_id``. The resulting
    quantity is the booked one plus every correction up to this one; a draft, cancelled
    correction or Undo reversal carries none.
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
    taking_back = await returns_among_async(db, [doc.id for doc in corrections])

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
            # A return states what it moves back as a positive quantity.
            change = -line.quantity if correction.id in taking_back else line.quantity
            resulting: Decimal | None = None
            if correction.id in restating:
                running[line.corrects_line_id] = (
                    running.get(line.corrects_line_id, Decimal('0')) + change
                )
                resulting = booked + running[line.corrects_line_id]
            summaries.append(
                {
                    'line_number': line_number,
                    'name': line.name,
                    'quantity': change,
                    'quantity_delta': change,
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

    The return moves the record itself; the ``reverses`` relation is stored beside
    ``returns``.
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
        # The ``reverses`` relation says what happened.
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

    Reference data is read once and appended rows written together (``posting_batch``).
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

    The held part has its own record on the quarantine shelf, which a reversal cannot
    reach: deal with the held goods and correct the rest.
    """
    if any(line.held_quantity for line in original.lines):
        raise ServiceRejectionError('document_undo_held_goods')


async def _refuse_an_undo_of_claimed_goods(
    db: AsyncSession, org_id: UUID, lines: list[DocumentLine]
) -> None:
    """Name the unposted document that holds what is left of *lines*, leaving nothing to
    undo while having reversed nothing.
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

    "Undo" writes a correction, one line per original line with the negative of what is
    still reversible, and posts it through the usual confirmation and completion. The
    original keeps status and number; the ``reverses`` relation names the correction.

    A line partly corrected or returned is undone by what is left. Stock the original
    posted that a later movement took off the shelf refuses the undo even if replenished
    (the movement ledger tells). A shortage found by completion becomes one sentence
    pointing at a correction.

    Nothing commits here: the request owns the transaction, so a late refusal leaves no
    draft, number or stock (``AGENTS.md`` "Transaction ownership").
    """
    # Before the lines are read, so two undos measure "what is left" in turn. Re-entrant
    # with the correction service's same lock.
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
    # A record of another step's movement posted nothing; reversing it would add stock.
    if original.stock_already_applied:
        raise ServiceRejectionError('document_undo_posts_nothing')
    await refuse_a_transfer_correction_async(db, org_id, original)
    _refuse_an_undo_of_held_goods(original)

    # A transfer is reversed by a return: the record itself has to move back.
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
            # If an approval is needed, granting it posts the reversal.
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
        # The stock service's sentence names product, shelf and numbers; add the pointer
        # to a partial correction.
        raise ServiceRejectionError('document_undo_blocked', reason=str(exc)) from exc
    except ServiceRejectionError as exc:
        # The record holds less, or another document restated the line first.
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

    The count already moved the stock under its own locks, so the document is written
    done and marked already applied: nothing posts a quantity now or later. It is
    numbered, completed and announced in the caller's transaction.

    Lines are signed (counted minus held). It asks no approval: a difference past
    tolerance was accepted by someone allowed to before this.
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
    # Written as done, bypassing confirm_document, so freeze the print snapshot here.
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
            # The reference is a machine key (``stock_take:<id>``, ``mcp:<id>``),
            # useless to a journal reader.
        },
        reason='document_completed',
    )
    await emit_transactional_safe(
        db,
        DocumentEvent.COMPLETED,
        await build_document_event_payload(db, doc, org_id),
    )
    return doc
