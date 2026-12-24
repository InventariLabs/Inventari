"""Whether a request not yet raised would park where somebody can decide it.

For a dialog to say before the click that raises it. The rule is the one open
requests are judged by (``cannot_be_decided_reason``), asked of every stage and
answered with the first dead end. Stages naming the requester alone are walked
past: they are decided the moment the request is raised (``_services_skip``).
"""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

from ._services_decisions import _may_decide_on_own_request
from ._services_requesters import requester_in_scope_async
from ._services_solvability import (
    APPROVE_GRANT,
    cannot_be_decided_reason,
    deciders_async,
    named_approvers,
    stage_label,
)
from ._services_workflow import get_active_workflow


@dataclass(frozen=True)
class FirstStageVerdict:
    solvable: bool
    #: The stable code from ``_services_solvability`` when it is not.
    undecidable_reason: str | None = None
    #: What the first stage nobody can decide is called.
    stage_label: str | None = None


async def first_stage_verdict_async(
    db: AsyncSession, org_id: UUID, target_type: str, requester_id: UUID
) -> FirstStageVerdict | None:
    """The verdict on every stage a new request of this requester would pass.

    ``None`` when there would be no request to judge: no active workflow with
    stages, or one that does not hold this requester.
    """
    workflow = await get_active_workflow(db, org_id, target_type)
    if workflow is None or not workflow.stages:
        return None
    if not await requester_in_scope_async(db, org_id, workflow, requester_id):
        return None

    ordered = sorted(workflow.stages, key=lambda s: s.get('order', 0))
    me = str(requester_id)
    # Every stage, not only the first: a later dead end parks the request too.
    holders: set[UUID] | None = None
    may_decide_own: bool | None = None
    for stage in ordered:
        if [str(u) for u in (stage.get('approver_user_ids') or [])] == [me]:
            continue
        named = named_approvers(stage)
        deciders = await deciders_async(db, org_id, named)
        if not named and holders is None:
            holders = await core_api.roles.holders_of_permission_async(
                db, organization_id=org_id, permission=APPROVE_GRANT
            )
        # Asked only when it can matter: the requester is named on this stage,
        # or is the one holder of the grant on an open one.
        if may_decide_own is None and (
            requester_id in named or (not named and holders == {requester_id})
        ):
            may_decide_own = await _may_decide_on_own_request(db, org_id, requester_id)
        reason = cannot_be_decided_reason(
            stage,
            org_has_approver=bool(holders) if not named else True,
            deciders=deciders,
            requester_id=requester_id,
            approver_holders=None if named else holders,
            requester_may_decide_own=bool(may_decide_own),
        )
        if reason is not None:
            return FirstStageVerdict(
                solvable=False,
                undecidable_reason=reason,
                stage_label=stage_label(stage),
            )
    return FirstStageVerdict(solvable=True)
