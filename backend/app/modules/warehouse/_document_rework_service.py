from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.events import emit_transactional_safe
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api

from ._document_status_history import REJECTED, record_status_change
from ._document_workflow_crud import (
    _get_doc_for_update,
    _release_quants_for_doc,
    _unpin_the_lines,
)
from ._document_workflow_helpers import build_document_event_payload
from ._status_words import status_word
from .events import DocumentEvent
from .models import Document, DocumentStatus
from .request_notices import tell_requester_async


async def rework_to_draft_after_reject(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    module: str,
    *,
    user_id: UUID | None = None,
    reason: str | None = None,
    journal_status: str = REJECTED,
) -> Document:
    """Rework loop: PENDING_APPROVAL/CONFIRMED → DRAFT after a refusal.

    Called when the module a document waits for refuses it (approvals: request
    rejected), so it can be fixed and resubmitted without losing lines and audit trail.
    Reservations held in PENDING_APPROVAL are released. Telling the requester is the
    refusing module's job.

    Idempotent: a DRAFT is returned unchanged, with no release. Any other state is
    refused, including a document waiting for another module. Decided under the row's
    lock, so a document posted or cancelled meanwhile is not sent back to draft.

    The document's journal records who (``user_id``), why (``reason``) and the step
    (``journal_status``: a refusal, or DRAFT when taken back with nothing decided).
    """
    doc = await _get_doc_for_update(db, org_id, doc_id)

    if doc.status == DocumentStatus.DRAFT.value:
        return doc

    if doc.status not in {
        DocumentStatus.CONFIRMED.value,
        DocumentStatus.PENDING_APPROVAL.value,
    } or doc.held_by not in (None, module):
        raise ServiceRejectionError(
            'document_rework_wrong_status', status=status_word(doc.status)
        )

    # Release stock reservations (OUT/INT hold stock capacity for the
    # receiving/storage step). Same helper as the cancel transition.
    await _release_quants_for_doc(db, doc)
    _unpin_the_lines(doc)

    old_status = doc.status
    returned_at = datetime.now(UTC)
    doc.status = DocumentStatus.DRAFT.value
    doc.held_by = None
    doc.confirmed_by = None
    doc.confirmed_at = None
    record_status_change(
        db,
        doc,
        journal_status,
        old_status=old_status,
        changed_by=user_id,
        changed_at=returned_at,
        reason=reason if journal_status == REJECTED else None,
    )
    if journal_status == REJECTED:
        await tell_requester_async(db, doc, 'rejected', by_user=user_id, reason=reason)
    await db.flush()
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
            'old_status': old_status,
            'new_status': DocumentStatus.DRAFT.value,
        },
        reason=reason,
    )
    await db.refresh(doc, attribute_names=['lines'])

    # Consumers (purchase order line capacity, stats) must see the capacity freed by the
    # rework, so this carries the cancel transition's payload. Best-effort: a failure
    # must not block or roll back the rework.
    await emit_transactional_safe(
        db,
        DocumentEvent.CANCELLED,
        await build_document_event_payload(db, doc, org_id),
    )

    return doc
