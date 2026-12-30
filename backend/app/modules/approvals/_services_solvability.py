"""One answer to "can this stage ever be decided?".

Three dead ends park a request where nobody can act on it: an open stage where
nobody holds ``approvals:approve``; an open stage where only the requester holds
it and may not decide their own request, the default in a solo organization; and
a stage naming people who cannot see approvals.

The rule must mirror the decision door (``stage_accepts_approver`` and the
router's ``_require_decision_possible``): an open stage is decided by any holder
of the approve grant, a named one only by the people named, for whom
``approvals:read`` is enough.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

from ._services_approver_validation import assistants_among
from .models import ApprovalWorkflow

#: The grant that decides on any stage, open or named.
APPROVE_GRANT = 'approvals:approve'

#: The floor for a person the stage names (delegation).
READ_GRANT = 'approvals:read'

#: Why nobody can decide a stage. Stable codes: the frontend words each one.
NO_APPROVER_IN_ORGANIZATION = 'no_approver_in_organization'
NAMED_APPROVERS_CANNOT_DECIDE = 'named_approvers_cannot_decide'
ONLY_THE_REQUESTER_CAN_DECIDE = 'only_the_requester_can_decide'


def named_approvers(stage: dict[str, Any]) -> list[UUID]:
    """The people a stage names. An empty list is an open stage."""
    named: list[UUID] = []
    for raw in stage.get('approver_user_ids') or []:
        if not str(raw).strip():
            continue
        try:
            named.append(raw if isinstance(raw, UUID) else UUID(str(raw)))
        except ValueError:
            continue
    return named


def stage_label(stage: dict[str, Any]) -> str:
    """What to call a stage in a refusal — its label, its role, or its order."""
    return str(stage.get('label') or stage.get('role') or f'#{stage.get("order", "?")}')


def cannot_be_decided_reason(
    stage: dict[str, Any],
    *,
    org_has_approver: bool,
    deciders: Collection[UUID],
    requester_id: UUID | None = None,
    approver_holders: Collection[UUID] | None = None,
    requester_may_decide_own: bool = False,
) -> str | None:
    """Why nobody could decide this stage, or ``None`` when somebody can.

    Pure, so callers that fetch in different batches share one rule. The
    requester arguments stay unset where no request exists yet (a workflow being
    saved).
    """
    named = named_approvers(stage)
    if not named:
        if not org_has_approver:
            return NO_APPROVER_IN_ORGANIZATION
        # Open, but its only holder is the requester, who may not decide it.
        if (
            requester_id is not None
            and approver_holders is not None
            and not requester_may_decide_own
            and all(holder == requester_id for holder in approver_holders)
        ):
            return ONLY_THE_REQUESTER_CAN_DECIDE
        return None
    # The door refuses a self-decision, so the requester's own name counts only
    # when the organization opted in. A stage naming only the requester is not
    # judged here: it is skipped before it is ever held.
    if requester_id is not None and not requester_may_decide_own:
        others = [user_id for user_id in named if user_id != requester_id]
        if others:
            named = others
    if any(user_id in deciders for user_id in named):
        return None
    return NAMED_APPROVERS_CANNOT_DECIDE


async def workflow_dead_ends_async(
    db: AsyncSession,
    org_id: UUID,
    workflows: Sequence[ApprovalWorkflow],
) -> dict[UUID, tuple[bool, str | None]]:
    """Whether every stage of each workflow has somebody who could decide it.

    Judged without a requester, so ``ONLY_THE_REQUESTER_CAN_DECIDE`` is never
    reported here. The permission lookups are batched for all workflows.
    """
    stages = [stage for workflow in workflows for stage in (workflow.stages or [])]
    every_named: list[UUID] = [
        user_id for stage in stages for user_id in named_approvers(stage)
    ]
    deciders = await deciders_async(db, org_id, list(dict.fromkeys(every_named)))
    has_open_stage = any(not named_approvers(stage) for stage in stages)
    org_has_approver = (
        await org_has_approver_async(db, org_id) if has_open_stage else True
    )

    answers: dict[UUID, tuple[bool, str | None]] = {}
    for workflow in workflows:
        reason: str | None = None
        for stage in workflow.stages or []:
            reason = cannot_be_decided_reason(
                stage, org_has_approver=org_has_approver, deciders=deciders
            )
            if reason is not None:
                break
        answers[workflow.id] = (reason is None, reason)
    return answers


async def org_has_approver_async(db: AsyncSession, org_id: UUID) -> bool:
    """Whether anybody in the organization holds the approve grant."""
    return await core_api.roles.has_holder_async(
        db, organization_id=org_id, permission=APPROVE_GRANT
    )


async def deciders_async(
    db: AsyncSession, org_id: UUID, user_ids: Sequence[UUID]
) -> set[UUID]:
    """Which of these people could decide a stage naming them; either grant will do."""
    return await _holders_of_any_async(
        db, org_id, user_ids, {APPROVE_GRANT, READ_GRANT}
    )


async def open_stage_deciders_async(
    db: AsyncSession, org_id: UUID, user_ids: Sequence[UUID]
) -> set[UUID]:
    """Which of these people could decide a stage that names nobody."""
    return await _holders_of_any_async(db, org_id, user_ids, {APPROVE_GRANT})


async def _holders_of_any_async(
    db: AsyncSession, org_id: UUID, user_ids: Sequence[UUID], grants: set[str]
) -> set[UUID]:
    """The people, not assistants, holding one of ``grants``."""
    if not user_ids:
        return set()
    held = await core_api.roles.permissions_for_users_async(
        db, organization_id=org_id, user_ids=list(user_ids)
    )
    granted = {
        user_id for user_id, permissions in held.items() if grants & set(permissions)
    }
    return granted - await assistants_among(db, org_id, granted)
