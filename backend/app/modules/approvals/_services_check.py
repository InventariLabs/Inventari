from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.core.public_api import core_api

from ._services_requesters import requester_in_scope_async
from ._services_workflow import get_active_workflow
from .exceptions import ApprovalRequiredError
from .models import OPEN_STATUSES, ApprovalRequest

logger = get_logger(__name__)


async def requester_exempt_async(
    db: AsyncSession, org_id: UUID, target_type: str, user_id: UUID | None
) -> bool:
    """Whether the active workflow for ``target_type`` leaves this person out.

    ``False`` with no active workflow, which is the module's own question to
    answer, and with no person named: such a submission is held, not waved
    through.
    """
    if user_id is None:
        return False
    workflow = await get_active_workflow(db, org_id, target_type)
    if workflow is None:
        return False
    return not await requester_in_scope_async(db, org_id, workflow, user_id)


async def check_and_block(
    db: AsyncSession,
    org_id: UUID,
    target_type: str,
    target_id: UUID,
    *,
    require_workflow: bool = False,
) -> None:
    """Refuse unless this target has the approval it needs.

    With no active workflow there is nothing to enforce, unless
    ``require_workflow`` says the target is already known to be under a control.
    An approval outlives its workflow; it stops passing once
    :func:`consume_approval` spends it.

    A no-op when the module is switched off for the organization
    (``docs/purpose/approvals.md``): a document parked in PENDING_APPROVAL must
    not wait for an approval nobody can raise.
    """
    if not await core_api.organizations.is_module_enabled_async(
        db, org_id, 'approvals'
    ):
        return

    workflow = await get_active_workflow(db, org_id, target_type)
    if workflow is None and not require_workflow:
        return

    # The newest request decides, not any approved one: old approvals stay in the
    # table as an audit trail, and a later rejection must win. A withdrawn
    # request does not count, so cancelling a resubmission does not block a
    # target already approved. A spent approval does not pass.
    latest = (
        await db.scalars(
            select(ApprovalRequest)
            .where(
                ApprovalRequest.organization_id == org_id,
                ApprovalRequest.target_type == target_type,
                ApprovalRequest.target_id == target_id,
                ApprovalRequest.status.in_(['APPROVED', 'REJECTED', *OPEN_STATUSES]),
            )
            .order_by(ApprovalRequest.created_at.desc(), ApprovalRequest.id.desc())
            .limit(1)
        )
    ).first()

    if (
        latest is not None
        and latest.status == 'APPROVED'
        and latest.consumed_at is None
    ):
        return

    if latest is not None and latest.status == 'REJECTED':
        raise ApprovalRequiredError.translated('approval_required_after_rejection')

    if workflow is None:
        # "Request one first" would be advice nobody can follow.
        raise ApprovalRequiredError.translated('approval_workflow_required_but_missing')

    raise ApprovalRequiredError.translated('approval_required_first')


async def approved_targets_async(
    db: AsyncSession, org_id: UUID, target_type: str, target_ids: set[UUID]
) -> set[UUID]:
    """Which of these targets hold an approval in force, read in one query.

    The rule of :func:`check_and_block`: the newest request that was not
    withdrawn decides, and a spent approval does not count.
    """
    if not target_ids:
        return set()
    latest = await db.scalars(
        select(ApprovalRequest)
        .where(
            ApprovalRequest.organization_id == org_id,
            ApprovalRequest.target_type == target_type,
            ApprovalRequest.target_id.in_(target_ids),
            ApprovalRequest.status.in_(['APPROVED', 'REJECTED', *OPEN_STATUSES]),
        )
        .distinct(ApprovalRequest.target_id)
        .order_by(
            ApprovalRequest.target_id,
            ApprovalRequest.created_at.desc(),
            ApprovalRequest.id.desc(),
        )
    )
    return {
        request.target_id
        for request in latest
        if request.status == 'APPROVED' and request.consumed_at is None
    }


async def consume_approval(
    db: AsyncSession,
    org_id: UUID,
    target_type: str,
    target_id: UUID,
    consumed_by: UUID,
) -> bool:
    """Spend the target's newest unconsumed approval, so it authorises one act.

    Call it in the act's own transaction, after :func:`check_and_block` has let
    it past: this flushes and does not commit. ``False`` when there was nothing
    to spend. Only the newest is spent, because that is the one the gate reads.
    """
    request = (
        await db.scalars(
            select(ApprovalRequest)
            .where(
                ApprovalRequest.organization_id == org_id,
                ApprovalRequest.target_type == target_type,
                ApprovalRequest.target_id == target_id,
                ApprovalRequest.status == 'APPROVED',
                ApprovalRequest.consumed_at.is_(None),
            )
            .order_by(ApprovalRequest.created_at.desc(), ApprovalRequest.id.desc())
            .limit(1)
        )
    ).first()
    if request is None:
        return False
    request.consumed_at = datetime.now(UTC)
    request.consumed_by = consumed_by
    await db.flush()
    return True
