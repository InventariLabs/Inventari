"""The approvals module's gate on the warehouse's documents.

The warehouse never imports this module; ``module.py`` registers a pre-post
check with it. At confirmation the check raises the request and answers
``'hold'``; at posting it refuses a document that needs an approval it has not
got. A decision moves the document through ``warehouse_api``, and a document
cancelled or deleted withdraws its open request.

One rule says whether a document needs approval. One an assistant account
submits always does. Somebody the workflow does not hold is exempt. Otherwise
the warehouse's profile decides, by document type or value threshold, and the
workflow only says who approves. Only when the profile names nothing does an
active workflow hold every document.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DocumentToPostDTO
from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.module_sdk import InterceptorError
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_error_message

from ._audit import as_reason
from .approvals_api import approvals_api
from .exceptions import ApprovalError, ApprovalRequiredError
from .target_decisions import TargetDecisionRefusedError
from .target_types import TargetType

if TYPE_CHECKING:
    from app.modules.warehouse.warehouse_api import WarehouseAPI

    from .target_decisions import TargetDecision

logger = get_logger(__name__)

#: The name a document waits under, and the one its pre-post check answers to.
MODULE = 'approvals'
_TARGET = TargetType.DOCUMENT.value


def warehouse_documents() -> WarehouseAPI:
    # Imported when asked: the check, the listener and the routes run only
    # where the warehouse is installed (``module.py`` registers them so).
    from app.modules.warehouse.warehouse_api import warehouse_api

    return warehouse_api


async def is_assistant_async(
    db: AsyncSession, org_id: UUID, user_id: UUID | None
) -> bool:
    if user_id is None:
        return False
    user = await core_api.users.get_by_id_in_org_async(db, user_id, org_id)
    return user is not None and user.is_assistant


async def document_needs_approval_async(
    db: AsyncSession,
    org_id: UUID,
    document_id: UUID,
    *,
    requester_id: UUID | None,
    as_status: str | None = None,
    requester_exempt: bool | None = None,
) -> bool:
    """Whether this document needs an approval, by the one rule above.

    ``requester_id`` is whoever submits the document, or already confirmed it.
    ``as_status`` weighs it at another status, so a screen can ask about the
    document a draft is about to become. ``requester_exempt`` is a caller's
    cached answer to the exemption, for many documents of one person.
    """
    if await is_assistant_async(db, org_id, requester_id):
        return True
    if requester_exempt is None:
        requester_exempt = await approvals_api.requester_exempt(
            db, org_id, _TARGET, requester_id
        )
    if requester_exempt:
        return False
    sign_off = await warehouse_documents().document_sign_off_async(
        db, org_id, document_id, as_status=as_status
    )
    if sign_off != 'unspecified':
        return sign_off == 'required'
    return await approvals_api.get_active_workflow(db, org_id, _TARGET) is not None


async def documents_needing_approval_async(
    db: AsyncSession,
    org_id: UUID,
    documents: Sequence[tuple[UUID, UUID | None]],
) -> set[UUID]:
    """Which of ``(document_id, requester_id)`` pairs need an approval.

    The batch form of ``document_needs_approval_async``; the two must agree.
    """
    assistants = {
        assistant.id
        for assistant in await core_api.users.list_assistants_async(db, org_id)
    }
    exemptions: dict[UUID | None, bool] = {}
    for _, requester_id in documents:
        if requester_id not in exemptions:
            exemptions[requester_id] = await approvals_api.requester_exempt(
                db, org_id, _TARGET, requester_id
            )
    covered = [
        document_id
        for document_id, requester_id in documents
        if requester_id not in assistants and not exemptions[requester_id]
    ]
    sign_offs = await warehouse_documents().documents_sign_off_async(
        db, org_id, covered
    )
    required = {
        document_id
        for document_id, sign_off in sign_offs.items()
        if sign_off == 'required'
    }
    # The profile names nothing for these: an active workflow holds them all.
    left_to_workflow = {
        document_id
        for document_id, sign_off in sign_offs.items()
        if sign_off == 'unspecified'
    }
    if (
        left_to_workflow
        and await approvals_api.get_active_workflow(db, org_id, _TARGET) is not None
    ):
        required |= left_to_workflow
    return required | {
        document_id
        for document_id, requester_id in documents
        if requester_id in assistants
    }


async def gate_document_async(
    db: AsyncSession, org_id: UUID, document: DocumentToPostDTO
) -> Literal['hold'] | None:
    """The pre-post check: hold at confirmation, refuse at posting."""
    if document.stage == 'confirm':
        return await _hold_when_due(db, org_id, document)
    await _refuse_unless_approved(db, org_id, document)
    return None


async def _hold_when_due(
    db: AsyncSession, org_id: UUID, document: DocumentToPostDTO
) -> Literal['hold'] | None:
    if document.confirmed_by is None or not await document_needs_approval_async(
        db,
        org_id,
        document.id,
        requester_id=document.confirmed_by,
        as_status='CONFIRMED',
    ):
        return None
    # The profile asks for an approval no workflow can carry out. Refuse:
    # confirming would leave the reader believing the document is controlled.
    if await approvals_api.get_active_workflow(db, org_id, _TARGET) is None:
        raise ServiceRejectionError('documents_approval_workflow_missing')
    # An earlier approval covered the document as it was. Spend it, so that
    # withdrawing the new request does not put it back in force.
    await approvals_api.consume_approval(
        db, org_id, _TARGET, document.id, document.confirmed_by
    )
    # In the confirmation's transaction: a refusal after this check rolls the
    # request back, and the approvers hear of it only once it commits.
    request = await approvals_api.request_approval(
        db,
        org_id,
        _TARGET,
        document.id,
        document.confirmed_by,
        meta_data={'auto_created': True, 'source': 'confirm_document'},
    )
    # Stages naming only the requester are decided at once, so there may be
    # nothing left to wait for.
    return None if request.status == 'APPROVED' else 'hold'


async def _refuse_unless_approved(
    db: AsyncSession, org_id: UUID, document: DocumentToPostDTO
) -> None:
    """Refuse to post a document that needs an approval it has not got.

    The warehouse itself refuses a held document, so this one was confirmed
    before the control reached it (a workflow switched on, a threshold lowered),
    or somebody asked an approval for it by hand.
    """
    # Asked about who confirmed it, not who carries it out: an exempt person's
    # document does not start needing an approval in somebody else's hands.
    if await document_needs_approval_async(
        db, org_id, document.id, requester_id=document.confirmed_by
    ):
        try:
            # A workflow gone since the confirmation must not stand in for an
            # approval.
            await approvals_api.check_and_block(
                db, org_id, _TARGET, document.id, require_workflow=True
            )
        except ApprovalRequiredError as exc:
            raise InterceptorError(str(exc), error_code='APPROVAL_REQUIRED') from exc
        return

    if await approvals_api.find_active_request(db, org_id, _TARGET, document.id):
        raise InterceptorError(
            get_error_message('document_active_approval_request', get_current_lang()),
            error_code='APPROVAL_REQUIRED',
        )


async def withdraw_request_async(
    db: AsyncSession, org_id: UUID, document_id: UUID, user_id: UUID | None
) -> None:
    """Withdraw the open request of a document that was cancelled or deleted.

    Recorded as the person who withdrew the document, or as the requester when
    nobody is named.
    """
    active = await approvals_api.find_active_request(db, org_id, _TARGET, document_id)
    if active is None:
        return
    try:
        await approvals_api.cancel_request(
            db, org_id, active.id, user_id or active.created_by, cascade=True
        )
    except ApprovalError as exc:
        # Decided a moment ago in another tab: the document goes all the same.
        logger.warning(
            'Could not cascade-cancel active request %s for document %s: %s',
            active.id,
            document_id,
            exc,
        )


async def follow_document_decision(db: AsyncSession, decision: TargetDecision) -> None:
    """Move the document to where the decision on its request leaves it.

    Approved releases it, and posts it when it was submitted through the one-step
    action. Withdrawn takes the hold back. Rejected sends it to a draft. A
    release or a return to draft that fails refuses the decision, so no decision
    stands over a document that did not move. A no-op on a document already
    there.
    """
    warehouse = warehouse_documents()
    org_id = decision.organization_id
    doc_id = decision.target_id
    state = await warehouse.get_document_state_async(db, org_id, doc_id)
    # The document is gone: the decision stands alone.
    if state is None:
        return
    # Whoever asked for goods hears from the warehouse, with a link they may open:
    # the document itself is closed to them.
    told_by_the_warehouse = state.requested_by == decision.requester_id
    if decision.outcome == 'APPROVED':
        try:
            await warehouse.release_document_async(
                db, org_id, doc_id, MODULE, user_id=decision.decided_by
            )
        except Exception as exc:
            raise TargetDecisionRefusedError(exc) from exc
        # A requester who approved it themselves needs no telling.
        if decision.decided_by != decision.requester_id and not told_by_the_warehouse:
            await approvals_api.notify_approval_async(
                db,
                org_id=org_id,
                doc_id=doc_id,
                request_id=decision.request_id,
                requester_id=decision.requester_id,
                notes=as_reason(decision.notes),
            )
    elif decision.outcome == 'CANCELLED':
        await warehouse.withdraw_hold_async(
            db, org_id, doc_id, MODULE, user_id=decision.decided_by
        )
    elif decision.outcome == 'REJECTED':
        # A document posted in the meantime cannot go back to a draft.
        try:
            await warehouse.return_to_draft_async(
                db,
                org_id,
                doc_id,
                MODULE,
                user_id=decision.decided_by,
                reason=as_reason(decision.notes),
            )
        except Exception as exc:
            raise TargetDecisionRefusedError(exc) from exc
        if not told_by_the_warehouse:
            await approvals_api.notify_rejection_async(
                db,
                org_id=org_id,
                doc_id=doc_id,
                request_id=decision.request_id,
                requester_id=decision.requester_id,
                reason=decision.notes,
            )
