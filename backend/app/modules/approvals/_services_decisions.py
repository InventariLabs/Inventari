from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction
from app.core.logging import get_logger
from app.core.public_api import core_api

from ._audit import as_reason, log_request_async, people_names_async
from ._services_approver_validation import ensure_a_person_decides
from ._services_notify import clear_settled_notices
from ._services_skip import _auto_advance_self_only_stages
from ._services_workflow import get_workflow_by_id
from ._settings import SELF_APPROVE_SETTING
from .exceptions import ApprovalError, ApprovalNotFoundError
from .models import OPEN_STATUSES, ApprovalDecision, ApprovalRequest
from .target_decisions import TargetDecision, notify_target_decided

logger = get_logger(__name__)


async def _log_decision(
    db: AsyncSession,
    request: ApprovalRequest,
    *,
    approver_id: UUID,
    stage_order: int,
    outcome: str,
    notes: str | None,
) -> None:
    """Journal who decided (by their name then), on which stage and why (the note)."""
    # The journal shows the first fields and folds the rest, so the decision and
    # who took it come first.
    names = await people_names_async(db, request.organization_id, [approver_id])
    await log_request_async(
        db,
        request,
        user_id=approver_id,
        action=AuditAction.UPDATE,
        snapshot={
            'decision': outcome,
            'decided_by': names.get(str(approver_id), str(approver_id)),
            'stage_order': stage_order,
            'total_stages': request.total_stages,
            'new_status': request.status,
        },
        reason=as_reason(notes),
    )


def stage_accepts_approver(
    stages: list[dict[str, Any]], stage_order: int, approver_id: UUID
) -> bool:
    """Whether *approver_id* may decide on the stage at *stage_order*.

    An empty ``approver_user_ids`` is an open stage for anyone holding the grant,
    which is not checked here; a named list is exclusive. The queue reads this
    rule too, so a card never offers a button the decision refuses.
    """
    stage = next((s for s in stages if s.get('order') == stage_order), None)
    if stage is None:
        return False
    allowed = stage.get('approver_user_ids') or []
    return not allowed or str(approver_id) in [str(u) for u in allowed]


async def _may_decide_on_own_request(
    db: AsyncSession, org_id: UUID, approver_id: UUID
) -> bool:
    """Whether this person is an administrator allowed to decide their own requests.

    Administrators by authority, so a custom role carrying ``admin:access`` or
    ``system:config:write`` counts too.
    """
    settings = await core_api.settings.get_async(db, org_id, 'approvals') or {}
    if not settings.get(SELF_APPROVE_SETTING, False):
        return False
    administrators = await core_api.roles.administrators_async(
        db, organization_id=org_id
    )
    return approver_id in administrators


async def approve_stage(
    db: AsyncSession,
    org_id: UUID,
    request_id: UUID,
    approver_id: UUID,
    notes: str | None = None,
) -> ApprovalRequest:
    await ensure_a_person_decides(db, org_id, approver_id)
    # Lock the request row first to prevent concurrent cancel/approve races
    request = (
        (
            await db.execute(
                select(ApprovalRequest)
                .where(
                    ApprovalRequest.id == request_id,
                    ApprovalRequest.organization_id == org_id,
                )
                .with_for_update()
            )
        )
        .scalars()
        .first()
    )
    if request is None:
        raise ApprovalNotFoundError.translated('approval_request_not_found')

    if request.status not in OPEN_STATUSES:
        raise ApprovalError.translated('approval_approve_invalid_status')

    result = await db.execute(
        select(ApprovalDecision)
        .where(
            ApprovalDecision.approval_request_id == request_id,
            ApprovalDecision.status == 'PENDING',
        )
        .with_for_update()
    )
    decision = result.scalars().first()

    if decision is None:
        raise ApprovalError.translated('approval_decision_already_taken')

    if request.created_by == approver_id and not await _may_decide_on_own_request(
        db, org_id, approver_id
    ):
        raise ApprovalError.translated('approval_cannot_approve_own_request')

    workflow = await get_workflow_by_id(db, org_id, request.workflow_id)
    if workflow is None:
        raise ApprovalError.translated('approval_workflow_inactive')

    stages = sorted(workflow.stages or [], key=lambda s: s.get('order', 0))
    current_stage_def = next(
        (s for s in stages if s.get('order') == decision.stage_order), None
    )

    if current_stage_def and not stage_accepts_approver(
        stages, decision.stage_order, approver_id
    ):
        raise ApprovalError.translated('approval_not_stage_approver')

    decision.approver_id = approver_id
    decision.status = 'APPROVED'
    decision.notes = notes
    decision.decided_at = datetime.now(UTC)

    next_order = None
    for stage in stages:
        if stage.get('order', 0) > decision.stage_order:
            next_order = stage['order']
            break

    if next_order is None:
        request.status = 'APPROVED'
        request.current_stage = decision.stage_order
    else:
        request.status = 'IN_PROGRESS'
        request.current_stage = next_order
        next_decision = ApprovalDecision(
            approval_request_id=request.id,
            stage_order=next_order,
            status='PENDING',
        )
        db.add(next_decision)

    await db.flush()
    await _log_decision(
        db,
        request,
        approver_id=approver_id,
        stage_order=decision.stage_order,
        outcome='APPROVED',
        notes=notes,
    )
    # Auto-skip any subsequent stages where the requester is the sole approver.
    await _auto_advance_self_only_stages(db, request, stages, org_id)
    await db.refresh(request, ['decisions'])

    # Once, after the auto-advance, which may be what settles the request.
    if request.status == 'APPROVED':
        await clear_settled_notices(db, org_id, request.id)
        await notify_target_decided(
            db,
            TargetDecision(
                organization_id=org_id,
                target_type=request.target_type,
                target_id=request.target_id,
                request_id=request.id,
                outcome='APPROVED',
                requester_id=request.created_by,
                decided_by=approver_id,
                notes=notes,
            ),
        )

    if next_order is not None:
        # Unlike the notice on creation, this one runs inside the caller's
        # transaction: the stored notification rolls back with the decision it
        # announces, and only the e-mail can outlive a rollback.
        try:
            from ._services_notify import _notify_pending_stage_approvers_async

            await _notify_pending_stage_approvers_async(db, request, stages, org_id)
        except Exception as exc:  # noqa: BLE001 — never fail a decision over a notice
            logger.warning('[Approvals] stage advance notify failed: %s', exc)

    return request


async def reject_request(
    db: AsyncSession,
    org_id: UUID,
    request_id: UUID,
    approver_id: UUID,
    notes: str | None = None,
) -> ApprovalRequest:
    await ensure_a_person_decides(db, org_id, approver_id)
    # Lock the request row first to prevent concurrent cancel/reject races
    request = (
        (
            await db.execute(
                select(ApprovalRequest)
                .where(
                    ApprovalRequest.id == request_id,
                    ApprovalRequest.organization_id == org_id,
                )
                .with_for_update()
            )
        )
        .scalars()
        .first()
    )
    if request is None:
        raise ApprovalNotFoundError.translated('approval_request_not_found')

    if request.status not in OPEN_STATUSES:
        raise ApprovalError.translated('approval_reject_invalid_status')

    result = await db.execute(
        select(ApprovalDecision)
        .where(
            ApprovalDecision.approval_request_id == request_id,
            ApprovalDecision.status == 'PENDING',
        )
        .with_for_update()
    )
    decision = result.scalars().first()

    if decision is None:
        raise ApprovalError.translated('approval_decision_already_taken')

    if request.created_by == approver_id and not await _may_decide_on_own_request(
        db, org_id, approver_id
    ):
        raise ApprovalError.translated('approval_cannot_reject_own_request')

    workflow = await get_workflow_by_id(db, org_id, request.workflow_id)
    if workflow is None:
        raise ApprovalError.translated('approval_workflow_inactive')

    stages = sorted(workflow.stages or [], key=lambda s: s.get('order', 0))
    current_stage_def = next(
        (s for s in stages if s.get('order') == decision.stage_order), None
    )

    if current_stage_def and not stage_accepts_approver(
        stages, decision.stage_order, approver_id
    ):
        raise ApprovalError.translated('approval_not_stage_approver')

    decision.approver_id = approver_id
    decision.status = 'REJECTED'
    decision.notes = notes
    decision.decided_at = datetime.now(UTC)

    request.status = 'REJECTED'
    request.current_stage = decision.stage_order
    # No commit: ``get_async_db`` commits the decision and everything it sets off
    # together, at the end of the request.
    await db.flush()
    await _log_decision(
        db,
        request,
        approver_id=approver_id,
        stage_order=decision.stage_order,
        outcome='REJECTED',
        notes=notes,
    )
    await clear_settled_notices(db, org_id, request.id)
    await notify_target_decided(
        db,
        TargetDecision(
            organization_id=org_id,
            target_type=request.target_type,
            target_id=request.target_id,
            request_id=request.id,
            outcome='REJECTED',
            requester_id=request.created_by,
            decided_by=approver_id,
            notes=notes,
        ),
    )
    await db.refresh(request, ['decisions'])
    return request


async def cancel_request(
    db: AsyncSession,
    org_id: UUID,
    request_id: UUID,
    cancelled_by: UUID,
    *,
    cascade: bool = False,
    reason: str | None = None,
) -> ApprovalRequest:
    """Withdraw an open request.

    ``cascade`` skips the requester-only guard: the target is being cancelled or
    deleted, its own module has checked the authority, and an open request must
    not outlive it. ``reason`` marks a release (the workflow went off) and comes
    with ``cascade`` only to skip that guard: it is kept on the request and in
    the journal, which does not mark the act as a cascade, and the target goes on.
    """
    # Lock the request row to prevent concurrent cancel races
    request = (
        (
            await db.execute(
                select(ApprovalRequest)
                .where(
                    ApprovalRequest.id == request_id,
                    ApprovalRequest.organization_id == org_id,
                )
                .with_for_update()
            )
        )
        .scalars()
        .first()
    )
    if request is None:
        raise ApprovalNotFoundError.translated('approval_request_not_found')

    # IN_PROGRESS too: the requester can still withdraw after the first stage.
    if request.status not in OPEN_STATUSES:
        raise ApprovalError.translated('approval_cancel_invalid_status')

    if not cascade and request.created_by != cancelled_by:
        raise ApprovalError.translated('approval_only_requester_can_cancel')

    old_status = request.status
    request.status = 'CANCELLED'
    request.cancelled_by = cancelled_by
    request.cancelled_at = datetime.now(UTC)
    if reason:
        request.meta_data = {**(request.meta_data or {}), 'closed_reason': reason}
    # A cascade is journalled too: the target's own cancellation entry says
    # nothing about the request.
    await log_request_async(
        db,
        request,
        user_id=cancelled_by,
        action=AuditAction.UPDATE,
        snapshot={
            'stage_order': request.current_stage,
            'total_stages': request.total_stages,
            'decision': 'CANCELLED',
            'old_status': old_status,
            'new_status': 'CANCELLED',
        },
        # A release is not a cascade: its target goes on, it is not cancelled.
        reason=as_reason(reason),
        meta_data={'cascade': True} if cascade and reason is None else None,
    )
    # No commit: a cascade rolls back with the cancellation that called it.
    await db.flush()
    await clear_settled_notices(db, org_id, request.id)
    await notify_target_decided(
        db,
        TargetDecision(
            organization_id=org_id,
            target_type=request.target_type,
            target_id=request.target_id,
            request_id=request.id,
            outcome='CANCELLED',
            requester_id=request.created_by,
            decided_by=cancelled_by,
            released=reason is not None,
        ),
    )
    await db.refresh(request, ['decisions'])
    return request
