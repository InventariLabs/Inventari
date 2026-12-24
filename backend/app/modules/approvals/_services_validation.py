"""Refuses to save a workflow with a stage nobody could decide.

Such a stage parks requests nobody can approve, reject or sometimes even see. An
administrator can still save it with ``allow_undecidable``; its requests then say
on every screen that nobody can decide them (``_services_solvability``).
"""

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from ._services_solvability import (
    NAMED_APPROVERS_CANNOT_DECIDE,
    NO_APPROVER_IN_ORGANIZATION,
    cannot_be_decided_reason,
    deciders_async,
    named_approvers,
    org_has_approver_async,
    stage_label,
)
from .exceptions import ApprovalStageUnsolvableError

#: Two sentences, because the fix differs: grant somebody the right, or name
#: somebody who has it.
_REFUSALS = {
    NO_APPROVER_IN_ORGANIZATION: 'approval_stage_open_unsolvable',
    NAMED_APPROVERS_CANNOT_DECIDE: 'approval_stage_unsolvable',
}


async def validate_workflow_decidable(
    db: AsyncSession,
    org_id: UUID,
    stages: list[dict[str, Any]] | None,
    *,
    allow_undecidable: bool = False,
) -> None:
    """Refuse a stage nobody could decide, unless that was accepted.

    The refusal names the stage, so the reader knows which one to fix.
    """
    if allow_undecidable:
        return
    stages = list(stages or [])
    if not stages:
        return

    every_named: list[UUID] = [
        user_id for stage in stages for user_id in named_approvers(stage)
    ]
    deciders = await deciders_async(db, org_id, every_named)
    has_open_stage = any(not named_approvers(stage) for stage in stages)
    org_has_approver = (
        await org_has_approver_async(db, org_id) if has_open_stage else True
    )

    for stage in stages:
        reason = cannot_be_decided_reason(
            stage, org_has_approver=org_has_approver, deciders=deciders
        )
        if reason is not None:
            raise ApprovalStageUnsolvableError.translated(
                _REFUSALS[reason], label=stage_label(stage)
            )
