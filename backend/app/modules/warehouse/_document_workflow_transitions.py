from __future__ import annotations

from datetime import UTC, datetime
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.events import emit_transactional_safe
from app.core.exceptions import ForbiddenRejectionError, ServiceRejectionError
from app.core.public_api import core_api
from app.i18n.service import (
    get_current_lang,
    get_plural_error_message,
)

from . import document_types as dt
from ._asked_goods import with_issued_async
from ._assistant_documents import (
    assistant_acts_async,
    is_assistant_async,
    refuse_an_assistant_async,
)
from ._document_rework_service import rework_to_draft_after_reject
from ._document_status_history import record_status_change
from ._document_workflow_crud import (
    _apply_execution_quantities,
    _build_partner_snapshot,
    _check_document_period_open,
    _date_as_completed_async,
    _freeze_print_details,
    _get_doc_for_update,
    _release_quants_for_doc,
    _reserve_quants_for_doc,
    _unpin_the_lines,
    is_dated_as_planned,
)
from ._document_workflow_helpers import (
    _lines_in_words,
    answer_lot_expiry,
    assert_receipt_lines_dated_async,
    assert_receipt_over_receipts_allowed_async,
    build_document_event_payload,
    keep_line_tracking,
)
from ._lot_expiry_question import (
    assert_lot_expiries_agree_async,
    write_lot_answers_async,
)
from ._lot_parts import split_lines_by_lot_async
from ._order_side import order_side_async
from ._status_words import status_word
from ._stock_executor_deltas import require_correction_fits_records
from ._stock_executor_outbound import refuse_another_partners_place
from ._wms_line_utils import session_holds_document
from ._wms_session_close import (
    destination_awaited,
    document_lines_resolved_async,
    pin_picked_lots_async,
)
from ._wms_session_release import (
    session_released_async,
    settle_released_session_async,
)
from .document_backorder_service import maybe_create_backorder
from .document_numbering_service import generate_number, is_temporary_number
from .document_profile_service import (
    get_or_create_profile,
    partner_tax_id_warns_async,
    resolve_partner_tax_id_policy,
)
from .document_stock_executor import execute_stock_operations
from .document_type_config_service import get_type_config
from .document_validation_service import partner_role_sentence_key
from .document_value_service import recompute_document_values
from .events import DocumentEvent
from .inventory_period_service import check_stock_change_period_open_async
from .models import Document, DocumentLine, DocumentStatus, WmsPickLine, WmsPickSession
from .packing_service import assert_packed_within_done_async
from .pre_post_checks import (
    lift_a_stood_down_hold_async,
    notify_withdrawn_async,
    refuse_while_held_async,
    run_pre_post_checks_async,
)
from .request_notices import tell_requester_async
from .schemas import (
    DocumentComplete,
    DocumentCreate,
    DocumentLineExecution,
    DocumentTracking,
)
from .shipment_service import (
    attach_shipments_async,
    emit_shipped_async,
    record_shipment_async,
)

if TYPE_CHECKING:
    from .models import Document


class WmsSessionActiveError(ValueError):
    """Raised when a document transition is blocked because a WMS session is still open.

    Carries the session count and direction, so the message names picking or receiving,
    with no session id (meaningless to the reader).
    """


def _session_kind(session: WmsPickSession) -> str:
    """The direction a session runs in.

    Receiving marks rows ``direction: inbound``, picking marks none;
    ``list_sessions_for_document_async`` reads it the same way.
    """
    meta = session.meta_data or {}
    return 'receiving' if meta.get('direction') == 'inbound' else 'picking'


async def _destination_awaited(db: AsyncSession, session: WmsPickSession) -> bool:
    lines = (
        await db.scalars(
            select(WmsPickLine).where(WmsPickLine.session_id == session.id)
        )
    ).all()
    return destination_awaited(session, lines) is not None


async def _check_no_active_wms_sessions(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    user_id: UUID,
) -> None:
    """Block document transitions while WMS sessions are active.

    Raises ``WmsSessionActiveError``, which the router returns as a 409 with code
    ``WMS_SESSION_ACTIVE``. A multi-dispatch session lets a document go once all its
    lines are resolved. A session nobody is working in (sheet closed, or idle past the
    organization's time) blocks nothing and lets the document go with what was scanned
    (``_wms_session_release``).
    """
    holding = (
        await db.scalars(
            select(WmsPickSession).where(
                session_holds_document(doc_id),
                WmsPickSession.organization_id == org_id,
                WmsPickSession.status.in_(['active', 'paused']),
            )
        )
    ).all()
    active = []
    for session in holding:
        if await session_released_async(db, session):
            await settle_released_session_async(db, session, doc_id, user_id)
        elif not await document_lines_resolved_async(db, session.id, doc_id):
            active.append(session)
        elif await _destination_awaited(db, session):
            # A transfer whose last line is answered still waits for the destination
            # label.
            active.append(session)
        elif _session_kind(session) == 'picking':
            # Letting one document go closes it: write the picked batches to its lines,
            # so completion books those, not the strategy's.
            document_lines = await db.scalars(
                select(WmsPickLine)
                .join(DocumentLine, DocumentLine.id == WmsPickLine.document_line_id)
                .where(
                    WmsPickLine.session_id == session.id,
                    DocumentLine.document_id == doc_id,
                )
            )
            await pin_picked_lots_async(db, document_lines.all())
    if not active:
        return
    kinds = {_session_kind(session) for session in active}
    # A document takes one direction of sessions, so kinds agree; a mixed set reads as
    # picking.
    key = (
        'document_wms_receiving_active'
        if kinds == {'receiving'}
        else 'document_wms_picking_active'
    )
    raise WmsSessionActiveError(
        get_plural_error_message(
            key, len(active), get_current_lang(), sessions=len(active)
        )
    )


async def _refuse_unanswered_skips_async(
    db: AsyncSession, doc: Document, execution_data: DocumentComplete | None
) -> None:
    """Refuse a completion that would book a skipped session line in full.

    A skip writes no discrepancy code on the document line, so ``complete_as_planned``
    would book it as delivered. A line its session skipped, with no reason or only the
    held goods' drafted one, must be answered in the body. Cancelled sessions and those
    before the last confirmation do not count.
    """
    answered = {
        execution.line_id
        for execution in (execution_data.lines if execution_data else [])
    }
    query = (
        select(DocumentLine.id, DocumentLine.line_number, DocumentLine.name)
        .join(WmsPickLine, WmsPickLine.document_line_id == DocumentLine.id)
        .join(WmsPickSession, WmsPickSession.id == WmsPickLine.session_id)
        .where(
            DocumentLine.document_id == doc.id,
            or_(
                DocumentLine.discrepancy_code.is_(None),
                # What a draft held back is no answer to how much arrived
                # (see ``_counted_and_explained``).
                and_(DocumentLine.held_quantity > 0, DocumentLine.done_quantity == 0),
            ),
            WmsPickLine.status == 'skipped',
            WmsPickSession.status != 'cancelled',
        )
        .order_by(DocumentLine.line_number)
    )
    if doc.confirmed_at is not None:
        query = query.where(WmsPickSession.started_at >= doc.confirmed_at)
    waiting = sorted(
        {
            (number, name)
            for line_id, number, name in (await db.execute(query)).all()
            if line_id not in answered
        }
    )
    if waiting:
        raise ServiceRejectionError(
            'document_complete_skipped_lines',
            lines=_lines_in_words(waiting),
        )


async def _emit_document_confirmed(
    db: AsyncSession, org_id: UUID, doc: Document
) -> None:
    """Publish ``document.confirmed`` in the same transaction as the status flip
    (outbox), so a crash cannot lose it.
    """
    await emit_transactional_safe(
        db,
        DocumentEvent.CONFIRMED,
        await build_document_event_payload(db, doc, org_id),
    )


def _require_stock_rows_on_lines(doc: Document) -> None:
    """Refuse to commit a document whose lines have nothing to take.

    Documents taking goods off a shelf move stock by record. Checked at confirmation,
    which reserves stock and promises the movement; a draft may still be half-written.
    """
    if not dt.requires_stock_row(doc.type):
        return
    missing = [
        line.line_number
        for line in doc.lines
        if line.item_id is None and line.expected_quantity > 0
    ]
    if missing:
        # Counted nouns agree with the count: one missing line reads
        # "line 1 names only a product", several read "lines 1, 4 name".
        raise ServiceRejectionError(
            'document_lines_need_stock_row',
            plural=len(missing),
            type=doc.type,
            lines=', '.join(str(n) for n in missing),
        )


def _require_positive_quantities(doc: Document) -> None:
    """Refuse to commit a document carrying a line of zero or less.

    Screen totals are plain sums, so a negative line makes an incomplete receipt read
    complete; line writers may bypass the schema's ``gt=0``. Types that may are
    ``allows_negative_quantity`` (corrections are deltas). Checked at confirmation; a
    draft may still be half-written.
    """
    if dt.allows_negative_quantity(doc.type):
        return
    wrong = [
        line.line_number for line in doc.lines if (line.expected_quantity or 0) <= 0
    ]
    if wrong:
        raise ServiceRejectionError(
            'document_lines_quantity_not_positive',
            lines=', '.join(str(n) for n in wrong),
        )


async def _require_products_on_receipt_lines(
    db: AsyncSession, doc: Document, *, posting: bool
) -> None:
    """Refuse to take goods into stock under words no product stands behind.

    A receipt line needs a record, a product, or a known code, which is settled onto the
    line as its product. The refusal names the lines to fix.

    Asked at confirmation, and again at posting (*posting*) for receipts confirmed
    before the rule. A line bringing nothing is not asked.
    """
    if not dt.is_receipt(doc.type) or doc.stock_already_applied:
        return
    typed: list[DocumentLine] = []
    for line in doc.lines:
        brings = line.done_quantity if posting else line.expected_quantity
        if line.item_id or line.product_template_id or (brings or 0) <= 0:
            continue
        known = (
            await core_api.product_templates.lookup_by_barcode_async(
                db, doc.organization_id, line.barcode
            )
            if line.barcode
            else None
        )
        if known is not None:
            line.product_template_id = known.id
            continue
        typed.append(line)
    if typed:
        raise ServiceRejectionError(
            'document_receipt_lines_need_product',
            plural=len(typed),
            lines=', '.join(f'{line.line_number} ({line.name})' for line in typed),
        )


async def confirm_document(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    user_id: UUID,
    *,
    may_exceed_over_receipt: bool = False,
    complete_on_approval: bool = False,
    precheck_correction_records: bool = True,
    only_into_hold: bool = False,
) -> Document:
    """Confirm a draft: give it a number, reserve its stock, gate its approval.

    ``complete_on_approval`` marks the one-step action: an approval in the way then
    completes the document itself (``confirm_after_approval``).

    ``precheck_correction_records`` asks a correction's records whether they can take
    its delta before the number is drawn. Undo turns it off: its completion in the same
    transaction asks the same, and a refusal takes the number back.

    An assistant account confirms only into a hold: with no module to hold the document
    for a person, it is refused. Its approval leaves the document confirmed, not posted,
    for whoever receives the goods.

    ``only_into_hold`` is the same rule for a person who may ask but not confirm
    (a request): the document is confirmed into an approval's hold or not at all.

    Does not commit: the caller owns the transaction.
    """

    # Status is read only after the lock wait, so a racing cancel or completion is seen.
    doc = await _get_doc_for_update(db, org_id, doc_id)
    await _check_document_period_open(db, org_id, doc)
    if doc.status == DocumentStatus.CONFIRMED.value:
        doc.partner_tax_id_warning = await partner_tax_id_warns_async(  # type: ignore[attr-defined]
            db, org_id, doc.partner_id
        )
        return doc
    if doc.status != DocumentStatus.DRAFT.value:
        raise ServiceRejectionError(
            'document_confirm_invalid_status', status=status_word(doc.status)
        )

    profile = await get_or_create_profile(db, org_id)
    policy = await resolve_partner_tax_id_policy(db, org_id, profile)
    doc.partner_tax_id_warning = False  # type: ignore[attr-defined]
    if doc.partner_id is not None and policy != 'none':
        partner_dto = await core_api.partners.get_async(db, org_id, doc.partner_id)
        # A private person has no tax id to give; the requirement is the
        # law asking it of businesses.
        if (
            partner_dto is not None
            and not partner_dto.tax_id
            and not partner_dto.is_consumer
        ):
            if policy == 'required':
                sentence_key = partner_role_sentence_key(
                    'document_partner_tax_id_required', partner_dto.type
                )
                raise ServiceRejectionError(
                    'document_partner_tax_id_required',
                    sentence_key=sentence_key,
                    name=partner_dto.name,
                )
            doc.partner_tax_id_warning = True  # type: ignore[attr-defined]

    _require_positive_quantities(doc)
    _require_stock_rows_on_lines(doc)
    # Asked before anything is held, so a dispatch from a partner's place to
    # someone else is refused at the press rather than at completion.
    await refuse_another_partners_place(db, doc, doc.source_location_id)
    await _require_products_on_receipt_lines(db, doc, posting=False)
    if precheck_correction_records and doc.type == dt.CORRECTION:
        await require_correction_fits_records(db, doc)
    # The number is drawn here for the date the document has now, so discarded drafts
    # cost none. One already numbered (before this rule, or sent back from rejection)
    # keeps its number.
    if is_temporary_number(doc.number):
        type_config = await get_type_config(db, org_id, dt.normalize(doc.type))
        doc.number = await generate_number(
            db,
            org_id,
            doc.type,
            type_config.sequence_format if type_config else None,
            doc.scheduled_date,
        )

    # Last rule, before stock is reserved: checks see the final number (approvals raises
    # its request under it) and a refusal takes it back. A module may hold the document
    # instead.
    holder = await run_pre_post_checks_async(
        db,
        org_id,
        doc,
        'confirm',
        confirmed_by=user_id,
        may_exceed_over_receipt=may_exceed_over_receipt,
    )
    by_assistant = await assistant_acts_async(db, org_id, user_id)
    if by_assistant and holder is None:
        raise ForbiddenRejectionError('document_assistant_cannot_commit')
    if only_into_hold and holder is None:
        raise ForbiddenRejectionError('insufficient_permissions')

    confirmed_at = datetime.now(UTC)
    doc.status = DocumentStatus.CONFIRMED.value
    doc.complete_on_approval = complete_on_approval and not by_assistant
    doc.confirmed_by = user_id
    doc.confirmed_at = confirmed_at

    if holder is not None:
        # The stamp stays with whoever confirmed; the approval's decision names the
        # approver.
        doc.status = DocumentStatus.PENDING_APPROVAL.value
        doc.held_by = holder
    else:
        # document.confirmed rides the same transaction as the status flip;
        # a held document announces it when it is released.
        await _emit_document_confirmed(db, org_id, doc)
        # A one-step press posts it at once, and that is the news.
        if not doc.complete_on_approval:
            await tell_requester_async(db, doc, 'accepted', by_user=user_id)
    record_status_change(
        db,
        doc,
        doc.status,
        old_status=DocumentStatus.DRAFT.value,
        changed_by=user_id,
        changed_at=confirmed_at,
    )

    # Nothing to hold when the stock is already gone: reserving it again would
    # refuse a document whose goods have been used up.
    if dt.needs_quant_reservation(doc.type) and not doc.stock_already_applied:
        await _reserve_quants_for_doc(db, doc)

    if doc.partner_id is not None:
        partner_dto = await core_api.partners.get_async(db, org_id, doc.partner_id)
        if partner_dto is not None:
            doc.partner_snapshot = _build_partner_snapshot(partner_dto)
    doc.print_snapshot = _freeze_print_details(
        doc, await core_api.organizations.get_async(db, org_id)
    )

    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot={
            'number': doc.number,
            'new_status': doc.status,
            'requires_approval': holder is not None,
            'approval_workflow_configured': holder is not None,
        },
    )
    await db.flush()
    # ``confirmer`` with the row: it was loaded while the stamp was empty, and
    # the answer names who confirmed.
    await db.refresh(doc, attribute_names=['lines', 'confirmer'])
    return doc


async def _post_the_stock_of(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    user_id: UUID,
    execution_data: DocumentComplete | None,
    *,
    may_exceed_over_receipt: bool,
) -> tuple[Document, Document | None]:
    """Everything of completing a document up to, not including, the commit."""
    await refuse_an_assistant_async(db, org_id, user_id)
    doc = await _get_doc_for_update(db, org_id, doc_id)
    # A planned date is replaced below, so its month may be closed by now.
    if not is_dated_as_planned(doc):
        await _check_document_period_open(db, org_id, doc)
    # A hold whose module was switched off since stands down: the completion
    # posts the document as the confirmed one it was.
    await lift_a_stood_down_hold_async(db, org_id, doc, user_id)
    if doc.status not in (
        DocumentStatus.CONFIRMED.value,
        DocumentStatus.PENDING_APPROVAL.value,
    ):
        raise ServiceRejectionError(
            'document_complete_invalid_status', status=status_word(doc.status)
        )

    await _check_no_active_wms_sessions(db, org_id, doc_id, user_id)

    # A held document is not posted until the module releases it, as in scanning
    # sessions.
    await refuse_while_held_async(db, org_id, doc)
    # Before the checks and the stock, which read the document's date.
    await _date_as_completed_async(db, org_id, doc)

    # Ahead of the stock in one transaction, so a failed posting records no shipment.
    shipment = (
        await record_shipment_async(db, doc, user_id, execution_data.shipment)
        if execution_data is not None and execution_data.shipment is not None
        else None
    )

    await _release_quants_for_doc(db, doc)
    await _refuse_unanswered_skips_async(db, doc, execution_data)
    _apply_execution_quantities(doc, execution_data)
    await assert_packed_within_done_async(db, doc)
    await _require_products_on_receipt_lines(db, doc, posting=True)
    # The last door onto the shelf: a FEFO product may not arrive undated.
    await assert_receipt_lines_dated_async(db, org_id, doc)
    # Asked again, as completion may name another number than confirmation weighed;
    # order-linked lines go to the orders module's pre-post check below.
    await assert_receipt_over_receipts_allowed_async(
        db, org_id, doc, may_exceed=may_exceed_over_receipt
    )
    await run_pre_post_checks_async(
        db,
        org_id,
        doc,
        'post',
        confirmed_by=doc.confirmed_by,
        may_exceed_over_receipt=may_exceed_over_receipt,
    )

    # A lot with another date than on record is asked about before anything is written;
    # then each multi-lot line is split per lot.
    lot_answers = await assert_lot_expiries_agree_async(db, org_id, doc)
    await split_lines_by_lot_async(db, doc)
    await write_lot_answers_async(db, doc, lot_answers, user_id)

    await execute_stock_operations(
        db,
        doc,
        user_id,
        unit_confirmed_over_template=(
            execution_data.unit_confirmed_over_template
            if execution_data is not None
            else False
        ),
    )

    # From here the value is what was delivered, not planned; the register and approval
    # threshold read it.
    recompute_document_values(doc, executed=True)
    doc.asked_lines = await with_issued_async(db, org_id, doc)

    previous_status = doc.status
    completed_at = datetime.now(UTC)
    doc.status = DocumentStatus.COMPLETED.value
    doc.completed_by = user_id
    doc.completed_at = completed_at
    record_status_change(
        db,
        doc,
        DocumentStatus.COMPLETED.value,
        old_status=previous_status,
        changed_by=user_id,
        changed_at=completed_at,
    )

    backorder = await maybe_create_backorder(db, doc, org_id, user_id)

    # The order counts the goods in this transaction, not when the event is delivered
    # later.
    po_line_ids = [
        line.source_po_line_id for line in doc.lines if line.source_po_line_id
    ]
    orders = await order_side_async(db, org_id) if po_line_ids else None
    if orders is not None:
        # An order line typed by hand arrives as the product its receiver
        # named on this receipt, and keeps it for the rest of the line.
        await orders.adopt_line_products_async(
            db,
            org_id,
            {
                line.source_po_line_id: line.product_template_id
                for line in doc.lines
                if line.source_po_line_id and line.product_template_id
            },
        )
        await db.flush()
        await orders.count_received_async(db, org_id, po_line_ids)

    # The step stock actually moves on.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot={
            'number': doc.number,
            'type': doc.type,
            'old_status': DocumentStatus.CONFIRMED.value,
            'new_status': doc.status,
            'lines': len(doc.lines),
            # The journal entry's own user is who issued.
            **(
                {'requested_by': doc.requested_by_name}
                if doc.requested_by is not None
                else {}
            ),
        },
        reason='document_completed',
        meta_data=({'generated_backorder': backorder.number} if backorder else None),
    )

    # The event rides the SAME transaction as the completion — a crash
    # between commit and publish cannot lose DOCUMENT_COMPLETED.
    await emit_transactional_safe(
        db,
        DocumentEvent.COMPLETED,
        await build_document_event_payload(db, doc, org_id),
    )
    await tell_requester_async(db, doc, 'issued', by_user=user_id)
    if shipment is not None:
        await emit_shipped_async(db, org_id, doc, shipment)
        # Before the commit: a session that expires on commit would load the
        # document's columns again outside the greenlet.
        await attach_shipments_async(db, org_id, [doc])

    return doc, backorder


async def complete_document(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    user_id: UUID,
    execution_data: DocumentComplete | None = None,
    *,
    may_exceed_over_receipt: bool = False,
) -> Document:
    """Post a confirmed document's stock.

    The caller commits, as with ``confirm_document``: the one-step action and an
    approval release run this in their own transaction.
    """

    # Lines repeat the same reads and append rows: reads are answered once, rows written
    # as sets.
    async with core_api.stock.posting_scope_async(db):
        doc, backorder = await _post_the_stock_of(
            db,
            org_id,
            doc_id,
            user_id,
            execution_data,
            may_exceed_over_receipt=may_exceed_over_receipt,
        )

    await db.flush()
    # Both hands with the row: the answer names them, and one-step posting
    # reaches here on the copy that was read before either stamp was set.
    await db.refresh(doc, attribute_names=['lines', 'completer', 'confirmer'])
    doc.partner_tax_id_warning = await partner_tax_id_warns_async(  # type: ignore[attr-defined]
        db, org_id, doc.partner_id
    )

    if backorder is not None:
        # expose the generated backorder on the complete response.
        doc.generated_backorder_id = backorder.id  # type: ignore[attr-defined]
        doc.generated_backorder_number = backorder.number  # type: ignore[attr-defined]

    return doc


#: Statuses a document can still be cancelled from; the screen keeps the same list in
#: ``frontend/src/modules/warehouse/components/DocumentActionButtons.tsx``.
CANCELLABLE_STATUSES = frozenset(
    {
        DocumentStatus.DRAFT.value,
        DocumentStatus.CONFIRMED.value,
        DocumentStatus.PENDING_APPROVAL.value,
    }
)

#: Of those, the ones holding a reservation that cancelling gives back.
RESERVING_STATUSES = frozenset(
    {
        DocumentStatus.CONFIRMED.value,
        DocumentStatus.PENDING_APPROVAL.value,
    }
)


async def cancel_document(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    user_id: UUID,
    *,
    module: str | None = None,
    reason: str | None = None,
    may_manage: bool = True,
) -> Document:
    """Cancel a document, giving back what it holds.

    ``module`` names the module cancelling through ``warehouse_api``, journaled beside
    the user, as is ``reason``. ``may_manage`` is ``warehouse:manage``; without it a
    member cancels only an empty receipt they started or one an assistant drafted.
    """
    # Under the row's lock, so a cancel cannot close a document another door just moved,
    # and anchors are waited for in the same order everywhere.
    doc = await _get_doc_for_update(db, org_id, doc_id)
    if not (
        may_manage
        or _member_may_discard_empty_receipt(doc, user_id)
        or await _member_may_refuse_prepared_receipt_async(db, org_id, doc, user_id)
    ):
        raise ForbiddenRejectionError('insufficient_permissions')
    await _check_document_period_open(db, org_id, doc)

    await _check_no_active_wms_sessions(db, org_id, doc_id, user_id)

    if doc.status not in CANCELLABLE_STATUSES:
        raise ServiceRejectionError('document_cancel_invalid_status')

    previous_status = doc.status
    released = False
    if previous_status in RESERVING_STATUSES:
        # Only types that hold a reservation give one back.
        released = dt.needs_quant_reservation(doc.type)
        if released:
            await _release_quants_for_doc(db, doc)
            _unpin_the_lines(doc)

    cancelled_at = datetime.now(UTC)
    doc.status = DocumentStatus.CANCELLED.value
    doc.held_by = None
    doc.cancelled_by = user_id
    doc.cancelled_at = cancelled_at
    record_status_change(
        db,
        doc,
        DocumentStatus.CANCELLED.value,
        old_status=previous_status,
        changed_by=user_id,
        changed_at=cancelled_at,
        reason=(reason or '').strip() or None,
    )
    await tell_requester_async(
        db,
        doc,
        'cancelled',
        by_user=user_id,
        reason=(reason or '').strip() or None,
    )

    # Modules drop what they keep (an open approval request). Told after the flush:
    # taking a hold back re-reads the row, and one still waiting would be released as
    # confirmed.
    await db.flush()
    await notify_withdrawn_async(db, org_id, doc_id, user_id)

    # The row has no ``cancelled_by``/``cancelled_at``; this entry is the record.
    reason_text = (reason or '').strip() or None
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot={
            'number': doc.number,
            'type': doc.type,
            'old_status': previous_status,
            'new_status': doc.status,
            'released_reservation': released,
            'lines': len(doc.lines),
            **({'module': module} if module else {}),
        },
        reason='document_cancelled',
        meta_data=({'reason_text': reason_text} if reason_text else None),
    )

    # Outbox row rides the cancel transaction (see complete_document).
    await emit_transactional_safe(
        db,
        DocumentEvent.CANCELLED,
        await build_document_event_payload(db, doc, org_id),
    )

    await db.flush()
    # ``canceller`` with the row: the response says who cancelled, and the
    # relationship is not otherwise loaded on this session's copy.
    await db.refresh(doc, attribute_names=['lines', 'canceller'])

    return doc


def _member_may_discard_empty_receipt(doc: Document, user_id: UUID) -> bool:
    """An empty receipt may be discarded by the person who started it (created or
    confirmed it).

    Cancelling a confirmed document is otherwise a manager's act, but an empty receipt
    holds no stock and records no work, and left open shows its order as in transit. A
    line with anything done or held stays a manager's.
    """
    if not dt.is_receipt(doc.type):
        return False
    if doc.status not in {'CONFIRMED', 'PENDING_APPROVAL'}:
        return False
    if user_id not in {doc.created_by, doc.confirmed_by}:
        return False
    return all(
        (line.done_quantity or 0) <= 0 and (line.held_quantity or 0) <= 0
        for line in doc.lines
    )


async def _member_may_refuse_prepared_receipt_async(
    db: AsyncSession, org_id: UUID, doc: Document, user_id: UUID
) -> bool:
    """A receipt an assistant drafted may be refused by any member.

    Confirming it is a member's right, so refusing it is too.
    """
    return (
        dt.is_receipt(doc.type)
        and doc.status == DocumentStatus.DRAFT.value
        and doc.created_by_module is None
        and await is_assistant_async(db, org_id, doc.created_by)
        and not await assistant_acts_async(db, org_id, user_id)
    )


def _held_by(doc: Document, module: str) -> bool:
    """Whether this module is the one the document waits for.

    A document parked before ``held_by`` existed names nobody and is anybody's to
    release.
    """
    return doc.status == DocumentStatus.PENDING_APPROVAL.value and (
        doc.held_by is None or doc.held_by == module
    )


async def hold_document(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    module: str,
    *,
    user_id: UUID | None = None,
) -> bool:
    """Park a confirmed document for ``module``, outside a confirmation.

    For a sign-off requested by hand. Returns whether the document now waits for the
    module; one in another state, or waiting for someone else, is left as is.
    """
    doc = await _get_doc_for_update(db, org_id, doc_id)
    if _held_by(doc, module):
        return True
    if doc.status != DocumentStatus.CONFIRMED.value:
        return False
    # The confirmation and its stamp stand.
    held_at = datetime.now(UTC)
    doc.status = DocumentStatus.PENDING_APPROVAL.value
    doc.held_by = module
    record_status_change(
        db,
        doc,
        DocumentStatus.PENDING_APPROVAL.value,
        old_status=DocumentStatus.CONFIRMED.value,
        changed_by=user_id,
        changed_at=held_at,
    )
    await db.flush()
    return True


async def release_after_approval_withdrawn(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    module: str,
    *,
    user_id: UUID | None = None,
) -> Document:
    """Take a document back out of PENDING_APPROVAL when nothing is pending.

    It returns to where it was parked from. Not a confirmation, so nothing is announced.
    Decided under the row's lock, so a cancel in flight stays CANCELLED.

    A document an assistant submitted goes back to a draft: with the question withdrawn,
    no person has decided. So does a request its asker submitted: confirming it was
    never theirs to do.
    """
    doc = await _get_doc_for_update(db, org_id, doc_id)
    if not _held_by(doc, module):
        return doc
    asked_and_submitted = (
        doc.requested_by is not None and doc.confirmed_by == doc.requested_by
    )
    if asked_and_submitted or await is_assistant_async(db, org_id, doc.confirmed_by):
        return await rework_to_draft_after_reject(
            db,
            org_id,
            doc_id,
            module,
            user_id=user_id,
            journal_status=DocumentStatus.DRAFT.value,
        )

    released_at = datetime.now(UTC)
    doc.status = DocumentStatus.CONFIRMED.value
    doc.held_by = None
    # The confirmation the document carried before the request stands:
    # withdrawing takes back the question, not the act that asked it.
    record_status_change(
        db,
        doc,
        DocumentStatus.CONFIRMED.value,
        old_status=DocumentStatus.PENDING_APPROVAL.value,
        changed_by=user_id,
        changed_at=released_at,
    )
    await tell_requester_async(db, doc, 'accepted', by_user=user_id)
    await db.flush()
    await db.refresh(doc, attribute_names=['lines'])
    return doc


async def confirm_after_approval(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    module: str,
    user_id: UUID | None = None,
) -> Document:
    """Transition a document from PENDING_APPROVAL to CONFIRMED.

    Called when the module it waits for lets it go. A one-step submission
    (``complete_on_approval``) is posted by the release. Decided under the row's lock,
    so a document cancelled meanwhile stays cancelled.
    """
    doc = await _get_doc_for_update(db, org_id, doc_id)
    if not _held_by(doc, module):
        return doc

    confirmed_at = datetime.now(UTC)
    doc.status = DocumentStatus.CONFIRMED.value
    doc.held_by = None
    # Keep the confirmer's stamp; only an unstamped row (older approvals) takes this
    # one.
    if doc.confirmed_by is None and user_id is not None:
        doc.confirmed_at = confirmed_at
        doc.confirmed_by = user_id
    record_status_change(
        db,
        doc,
        DocumentStatus.CONFIRMED.value,
        old_status=DocumentStatus.PENDING_APPROVAL.value,
        changed_by=user_id,
        changed_at=confirmed_at,
    )
    # The approvals module journals request and decision; the status change is the
    # document's own.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot={
            'number': doc.number,
            'type': doc.type,
            'old_status': DocumentStatus.PENDING_APPROVAL.value,
            'new_status': DocumentStatus.CONFIRMED.value,
        },
    )
    await _emit_document_confirmed(db, org_id, doc)
    if not doc.complete_on_approval:
        await tell_requester_async(db, doc, 'approved', by_user=user_id)
    if doc.complete_on_approval:
        # In the releasing transaction: a refused posting (month closed, stock gone)
        # raises, and the releasing module refuses its decision with it.
        return await complete_document(
            db,
            org_id,
            doc_id,
            user_id or doc.confirmed_by or doc.created_by,
            DocumentComplete(complete_as_planned=True),
        )
    await db.refresh(doc, attribute_names=['lines'])
    doc.partner_tax_id_warning = await partner_tax_id_warns_async(  # type: ignore[attr-defined]
        db, org_id, doc.partner_id
    )
    return doc


def _apply_line_tracking(doc: Document, tracking: DocumentTracking) -> None:
    """Put a one-step posting's lot and expiry on the lines it names."""
    lines = {line.id: line for line in doc.lines}
    for entry in tracking.lines:
        line = lines.get(entry.line_id)
        if line is None:
            raise ServiceRejectionError('document_execution_line_foreign')
        keep_line_tracking(line, entry.batch_number, entry.expiry_date)
        answer_lot_expiry(
            doc,
            line,
            entry.batch_number,
            entry.expiry_date,
            entry.rejected_expiry_date,
        )


#: What a one-step press is told when the document it names has already left
#: the states a press can act on, by the state it is found in.
_PRESS_REFUSED_AFTER = {
    DocumentStatus.COMPLETED.value: 'document_post_already_posted',
    DocumentStatus.CANCELLED.value: 'document_post_cancelled',
    DocumentStatus.PENDING_APPROVAL.value: 'document_post_waiting_for_approval',
}


async def post_document_now(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    user_id: UUID,
    *,
    may_exceed_over_receipt: bool = False,
    tracking: DocumentTracking | None = None,
    answers: list[DocumentLineExecution] | None = None,
) -> Document:
    """Confirm and complete a draft in one transaction, as one action.

    The one-step door ("Przyjmij na stan / Wydaj / Przenieś") runs the same
    ``confirm_document`` and ``complete_document``, so all rules apply, except:

    * nothing commits between them, so a failed completion leaves the draft as it was,
      with no number and no reservation;
    * lines are completed as planned (``complete_as_planned``).

    *tracking* carries the lot and expiry answers of the execution screen, put on the
    lines as a receiving scan would. *answers* carries receipt lines with goods held
    back, as a completion body; lines it leaves out book as planned.

    When an approval is required, the call stops at PENDING_APPROVAL and marks the
    document to be completed by the approval.
    """
    # Under the row's lock, so a second press, tab or retry waits and is told the
    # document has moved on.
    current = await _get_doc_for_update(db, org_id, doc_id)
    # A hold of a module since switched off is lifted: nobody could approve.
    lifted = await lift_a_stood_down_hold_async(db, org_id, current, user_id)
    already = _PRESS_REFUSED_AFTER.get(current.status)
    if already is not None:
        raise ServiceRejectionError(already)
    doc = (
        current
        if lifted
        else await confirm_document(
            db,
            org_id,
            doc_id,
            user_id,
            may_exceed_over_receipt=may_exceed_over_receipt,
            complete_on_approval=True,
        )
    )
    if tracking is not None:
        _apply_line_tracking(doc, tracking)
    if doc.status == DocumentStatus.CONFIRMED.value:
        doc = await complete_document(
            db,
            org_id,
            doc_id,
            user_id,
            DocumentComplete(complete_as_planned=True, lines=answers or []),
            may_exceed_over_receipt=may_exceed_over_receipt,
        )
    else:
        # The approval completes this with nobody to ask, so ask the receipt questions
        # now and keep the answers on the lines.
        await assert_receipt_lines_dated_async(db, org_id, doc, as_planned=True)
        await assert_lot_expiries_agree_async(db, org_id, doc, as_planned=True)
        # Nor can the approval be asked which goods were held back: the
        # answers stay on the lines, which complete as planned from them.
        if answers:
            _apply_execution_quantities(
                doc, DocumentComplete(complete_as_planned=True, lines=answers)
            )

    await db.flush()
    await db.refresh(doc, attribute_names=['lines'])
    doc.partner_tax_id_warning = await partner_tax_id_warns_async(  # type: ignore[attr-defined]
        db, org_id, doc.partner_id
    )
    return doc


async def post_new_document(
    db: AsyncSession,
    org_id: UUID,
    data: DocumentCreate,
    user_id: UUID,
    *,
    currency: str | None = None,
    post_key: str | None = None,
    may_exceed_over_receipt: bool = False,
    created_by_module: str | None = None,
) -> Document:
    """Create a document from scratch and post it, in one transaction.

    ``post_document_now`` for a caller with no draft: a refusal at any step writes no
    draft, number or stock.

    ``post_key`` identifies the press: a repeat (double click, retry) is answered with
    the first one's document, and the lock makes it wait for that commit, so stock moves
    once.
    """
    from ._document_workflow_crud import create_document, document_of_press

    if post_key:
        made = await document_of_press(db, org_id, post_key)
        if made is not None:
            made.partner_tax_id_warning = await partner_tax_id_warns_async(  # type: ignore[attr-defined]
                db, org_id, made.partner_id
            )
            return made

    # A caller that sends no date has no field for one: the document is dated
    # the organization's today, and the refusal must not ask for another date.
    if data.scheduled_date is None:
        await check_stock_change_period_open_async(
            db, org_id, await core_api.organizations.today_async(db, org_id)
        )
    doc = await create_document(
        db,
        org_id,
        data,
        user_id,
        currency=currency,
        created_by_module=created_by_module,
    )
    if post_key:
        doc.post_key = post_key
    for line, sent in zip(doc.lines, data.lines, strict=True):
        answer_lot_expiry(
            doc, line, sent.batch_number, sent.expiry_date, sent.rejected_expiry_date
        )
    return await post_document_now(
        db,
        org_id,
        doc.id,
        user_id,
        may_exceed_over_receipt=may_exceed_over_receipt,
        answers=[
            DocumentLineExecution(
                line_id=line.id,
                done_quantity=line.expected_quantity,
                held_quantity=sent.held_quantity,
                discrepancy_code=sent.discrepancy_code,
                discrepancy_reason=sent.discrepancy_reason,
            )
            for line, sent in zip(doc.lines, data.lines, strict=True)
            if sent.held_quantity
        ],
    )
