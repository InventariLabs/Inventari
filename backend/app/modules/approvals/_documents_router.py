"""The approval doors of a warehouse document, at ``/approvals/documents/...``.

They reach the document only through ``warehouse_api``: a request raised here
holds it, and the decision listener (``document_gate``) moves it, whether the
request is decided here or from the approvals queue.
"""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DocumentStateDTO, UserContextDTO
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_read_write,
)
from app.core.exceptions import (
    ConflictException,
    NotFoundException,
    ServiceRejectionError,
    refusal_code,
    rejection_code,
)
from app.core.modules import require_module
from app.i18n.service import get_current_lang, get_error_message

from .approvals_api import approvals_api
from .document_gate import (
    MODULE,
    document_needs_approval_async,
    is_assistant_async,
    warehouse_documents,
)
from .exceptions import ApprovalError
from .schemas import (
    ApprovalRequestSchema,
    ApproveRequest,
    AskForApproval,
    DocumentApprovalRequirement,
    RejectRequest,
)

#: Reading a document's approval needs ``warehouse:read``; raising one holds the
#: document and needs ``warehouse:write``.
router = APIRouter(
    prefix='/documents',
    dependencies=[
        Depends(require_module('warehouse')),
        require_read_write('warehouse:read', 'warehouse:write'),
    ],
)

#: The decision doors check the approvals grants, not the document's: a person
#: named on the open stage decides with ``approvals:read`` alone. Kept apart from
#: ``router``, whose guard would refuse that person before the handler ran.
decision_router = APIRouter(
    prefix='/documents',
    dependencies=[Depends(require_module('warehouse'))],
)


async def _document(db: AsyncSession, org_id: UUID, doc_id: UUID) -> DocumentStateDTO:
    state = await warehouse_documents().get_document_state_async(db, org_id, doc_id)
    if state is None:
        raise NotFoundException('document')
    return state


def _no_pending_request() -> ConflictException:
    key = 'document_no_pending_approval_request'
    return ConflictException(
        code=rejection_code(key),
        message=get_error_message(key, get_current_lang()),
    )


@router.post('/{doc_id}/request-approval', response_model=ApprovalRequestSchema)
async def request_document_approval(
    doc_id: UUID,
    body: AskForApproval = AskForApproval(),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Ask for approval of a document no rule requires it for.

    The document waits in PENDING_APPROVAL until the request is decided. If every
    stage names only the requester, the request is approved at once and the
    document is not held.
    """
    org_id = require_org(current_user)
    doc = await _document(db, org_id, doc_id)
    if doc.status not in ('CONFIRMED', 'PENDING_APPROVAL'):
        raise ConflictException(
            code='INVALID_STATUS',
            message=get_error_message(
                'document_request_approval_invalid_status', get_current_lang()
            ),
        )
    try:
        request = await approvals_api.request_approval(
            db,
            org_id,
            'document',
            doc_id,
            current_user.id,
            meta_data={'notes': body.notes} if body.notes else None,
        )
    except ApprovalError as exc:
        raise ConflictException(
            code=refusal_code(exc, 'APPROVAL_ERROR'), message=str(exc)
        ) from exc
    if request.status in ('PENDING', 'IN_PROGRESS'):
        await warehouse_documents().hold_document_async(
            db, org_id, doc_id, MODULE, user_id=current_user.id
        )
    return request


@decision_router.post(
    '/{doc_id}/approve',
    response_model=ApprovalRequestSchema,
)
async def approve_document(
    doc_id: UUID,
    body: ApproveRequest = ApproveRequest(),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Decide the open stage of the document's request; the last one releases it."""
    org_id = require_org(current_user)
    await _document(db, org_id, doc_id)
    await approvals_api.require_decision_possible_on_target(
        db, org_id, 'document', doc_id, current_user
    )
    active = await approvals_api.find_active_request(db, org_id, 'document', doc_id)
    if active is None:
        raise _no_pending_request()
    try:
        return await approvals_api.approve_stage(
            db, org_id, active.id, current_user.id, notes=body.notes
        )
    except ApprovalError as exc:
        raise ConflictException(
            code=refusal_code(exc, 'APPROVAL_ERROR'), message=str(exc)
        ) from exc


@decision_router.post(
    '/{doc_id}/reject',
    response_model=ApprovalRequestSchema,
)
async def reject_document(
    doc_id: UUID,
    body: RejectRequest = RejectRequest(),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Reject the document's request; the document goes back to a draft.

    The requester is told why, and can correct the document and submit it again.
    """
    # The reason is in the body: proxies and access logs keep query strings.
    org_id = require_org(current_user)
    await _document(db, org_id, doc_id)
    await approvals_api.require_decision_possible_on_target(
        db, org_id, 'document', doc_id, current_user
    )
    active = await approvals_api.find_active_request(db, org_id, 'document', doc_id)
    if active is None:
        raise _no_pending_request()
    try:
        return await approvals_api.reject_request(
            db, org_id, active.id, current_user.id, notes=body.notes
        )
    except ApprovalError as exc:
        raise ConflictException(
            code=refusal_code(exc, 'APPROVAL_ERROR'), message=str(exc)
        ) from exc


@router.post('/{doc_id}/take-back', status_code=204)
async def take_document_back(
    doc_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> None:
    """Take a document an assistant submitted back to a draft, to correct it.

    Nothing is decided: the request is withdrawn, and whoever corrects the
    draft confirms it under their own name. A document a person submitted is
    theirs to withdraw, so it is refused here.
    """
    org_id = require_org(current_user)
    doc = await _document(db, org_id, doc_id)
    if not await is_assistant_async(db, org_id, doc.confirmed_by):
        raise ServiceRejectionError('document_take_back_not_assistant')
    active = await approvals_api.find_active_request(db, org_id, 'document', doc_id)
    if active is None:
        raise _no_pending_request()
    try:
        await approvals_api.cancel_request(
            db, org_id, active.id, current_user.id, cascade=True
        )
    except ApprovalError as exc:
        raise ConflictException(
            code=refusal_code(exc, 'APPROVAL_ERROR'), message=str(exc)
        ) from exc


@router.get('/{doc_id}/approval', response_model=ApprovalRequestSchema | None)
async def get_document_approval(
    doc_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """The newest request about the document, or null when there is none."""
    org_id = require_org(current_user)
    await _document(db, org_id, doc_id)
    matching = await approvals_api.list_requests(
        db, org_id, target_type='document', target_id=doc_id
    )
    if not matching:
        return None
    # Enriched: the list read carries no workflow stages.
    return await approvals_api.get_request_enriched(
        db,
        org_id,
        matching[0].id,
        viewer_id=current_user.id,
        viewer_has_approve_grant=current_user.has_permission('approvals:approve'),
        viewer_has_read_grant=current_user.has_permission('approvals:read'),
    )


@router.get(
    '/{doc_id}/approval-requirement',
    response_model=DocumentApprovalRequirement,
)
async def get_document_approval_requirement(
    doc_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> DocumentApprovalRequirement:
    """Whether confirming this document would send it to the approval queue.

    A draft is judged as the document it becomes once confirmed. The answer also
    says whether every stage has somebody who could decide it, so a dialog does
    not promise a queue nobody can act on.
    """
    org_id = require_org(current_user)
    doc = await _document(db, org_id, doc_id)
    draft = doc.status == 'DRAFT'
    required = await document_needs_approval_async(
        db,
        org_id,
        doc_id,
        # A draft is submitted by whoever asks, so two people looking at one
        # draft can get two answers.
        requester_id=current_user.id if draft else doc.confirmed_by,
        as_status='CONFIRMED' if draft else None,
    )
    workflow = await approvals_api.get_active_workflow(db, org_id, 'document')
    verdict = (
        await approvals_api.first_stage_verdict(db, org_id, 'document', current_user.id)
        if required and workflow is not None
        else None
    )
    value_unknown = (
        required
        and await warehouse_documents().document_value_unknown_async(db, org_id, doc_id)
    )
    return DocumentApprovalRequirement(
        approval_required=required,
        value_unknown=value_unknown,
        workflow_configured=workflow is not None,
        approval_solvable=verdict is None or verdict.solvable,
        undecidable_reason=None if verdict is None else verdict.undecidable_reason,
        undecidable_stage=(
            None if verdict is None or verdict.solvable else verdict.stage_label
        ),
    )
