from datetime import UTC, datetime
from typing import Any, NamedTuple
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import acquire_advisory_lock
from app.core.logging import get_logger
from app.core.module_sdk import journal_config_change, record_settings

from ._audit import people_names_async
from ._services_approver_validation import ensure_approvers_in_org
from ._services_requesters import ensure_requesters_in_org, requester_labels_async
from ._services_solvability import workflow_dead_ends_async
from ._services_waiting import name_waiting, waiting_requests_async
from .exceptions import ApprovalError, ApprovalNotFoundError
from .models import OPEN_STATUSES, ApprovalRequest, ApprovalWorkflow
from .schemas import WorkflowSchema
from .target_scopes import describe_scope_async

logger = get_logger(__name__)

VALID_STATUSES = frozenset({*OPEN_STATUSES, 'APPROVED', 'REJECTED', 'CANCELLED'})
DECISION_VALUES = frozenset({'PENDING', 'APPROVED', 'REJECTED'})


async def _journal_workflow(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID | None,
    target_type: str,
    before: Any,
    after: Any,
) -> None:
    """Journal a change to the workflow, in the change's own transaction.

    The requests the change closes write their own entries.
    """
    before_map = record_settings(before) if before is not None else None
    after_map = record_settings(after) if after is not None else None
    await journal_config_change(
        db,
        org_id,
        user_id,
        module='approvals',
        subject=f'workflow:{target_type}',
        keys={'name', 'target_type', 'is_active', 'stages', 'requester_scope'},
        before=await _stages_by_name_async(db, org_id, before_map),
        after=await _stages_by_name_async(db, org_id, after_map),
    )


async def _stages_by_name_async(
    db: AsyncSession, org_id: UUID, settings: dict[str, Any] | None
) -> dict[str, Any] | None:
    """The workflow for the journal: stages keyed by order, approvers by name.

    Keyed by order, the journal names the stage field that moved, not the whole
    list; an approver's id would tell its reader nothing.
    """
    if not settings or not isinstance(settings.get('stages'), list):
        return settings
    stages = [stage for stage in settings['stages'] if isinstance(stage, dict)]
    ids = {str(uid) for stage in stages for uid in stage.get('approver_user_ids') or []}
    names = await people_names_async(db, org_id, [UUID(uid) for uid in sorted(ids)])
    return {
        **settings,
        'stages': {
            str(stage.get('order')): {
                **{
                    key: value
                    for key, value in stage.items()
                    if key not in {'order', 'approver_user_ids'}
                },
                'approvers': [
                    names.get(str(uid), str(uid))
                    for uid in stage.get('approver_user_ids') or []
                ],
            }
            for stage in stages
        },
    }


class _Waiting(NamedTuple):
    requests: int
    #: The labels a refusal names, from ``name_waiting``.
    documents: str


async def _requests_waiting_on(
    db: AsyncSession, org_id: UUID, workflow_id: UUID
) -> _Waiting | None:
    """How many open requests stand on a workflow, and which, for a refusal to name."""
    waiting = (await waiting_requests_async(db, org_id, [workflow_id])).get(
        workflow_id, []
    )
    if not waiting:
        return None
    return _Waiting(len(waiting), name_waiting(waiting))


async def get_active_workflow(
    db: AsyncSession, org_id: UUID, target_type: str
) -> ApprovalWorkflow | None:
    result = await db.execute(
        select(ApprovalWorkflow).where(
            ApprovalWorkflow.organization_id == org_id,
            ApprovalWorkflow.target_type == target_type,
            ApprovalWorkflow.is_active.is_(True),
            ApprovalWorkflow.archived_at.is_(None),
        )
    )
    return result.scalars().first()


async def get_workflow_by_id(
    db: AsyncSession, org_id: UUID, workflow_id: UUID
) -> ApprovalWorkflow | None:
    result = await db.execute(
        select(ApprovalWorkflow).where(
            ApprovalWorkflow.id == workflow_id,
            ApprovalWorkflow.organization_id == org_id,
        )
    )
    return result.scalars().first()


async def list_workflows(db: AsyncSession, org_id: UUID) -> list[dict[str, Any]]:
    """Every live workflow of the organization, each with its dead-end verdict.

    This list is where an administrator can fix a stage nobody can decide before
    a document parks on it. Archived workflows are left out.
    """
    result = await db.execute(
        select(ApprovalWorkflow)
        .where(
            ApprovalWorkflow.organization_id == org_id,
            ApprovalWorkflow.archived_at.is_(None),
        )
        # A total order, so page boundaries hold between two reads.
        .order_by(ApprovalWorkflow.created_at, ApprovalWorkflow.id)
    )
    workflows = list(result.scalars().all())
    dead_ends = await workflow_dead_ends_async(db, org_id, workflows)
    # Per target type, not per row: the scope depends on the module's settings.
    scopes = {
        target_type: await describe_scope_async(db, org_id, target_type)
        for target_type in {workflow.target_type for workflow in workflows}
    }
    waiting = await waiting_requests_async(
        db, org_id, [wf.id for wf in workflows if not dead_ends[wf.id][0]]
    )
    requesters = await requester_labels_async(db, org_id, workflows)
    items: list[dict[str, Any]] = []
    for workflow in workflows:
        solvable, reason = dead_ends[workflow.id]
        item = WorkflowSchema.model_validate(workflow).model_dump()
        item['solvable'] = solvable
        item['undecidable_reason'] = reason
        scope = scopes[workflow.target_type]
        item['scope'] = scope.model_dump() if scope is not None else None
        item['requesters'] = [label.model_dump() for label in requesters[workflow.id]]
        item['waiting_requests'] = [
            {
                'request_id': w.request_id,
                'target_type': w.target_type,
                'target_id': w.target_id,
                'label': w.label,
            }
            for w in waiting.get(workflow.id, [])
        ]
        items.append(item)
    return items


async def _preserve_stage_history(
    db: AsyncSession,
    workflow: ApprovalWorkflow,
    stages: list[dict[str, Any]],
) -> ApprovalWorkflow:
    """Keep a used definition frozen when either save path changes stages."""
    if stages == workflow.stages or not await _request_count(db, workflow.id):
        return workflow

    replacement = ApprovalWorkflow(
        organization_id=workflow.organization_id,
        target_type=workflow.target_type,
        name=workflow.name,
        stages=stages,
        is_active=workflow.is_active,
        requester_scope=workflow.requester_scope,
    )
    workflow.archived_at = datetime.now(UTC)
    workflow.updated_at = workflow.archived_at
    workflow.is_active = False
    # Free the live target-type slot before inserting the replacement.
    await db.flush()
    db.add(replacement)
    return replacement


async def create_workflow(
    db: AsyncSession,
    org_id: UUID,
    target_type: str,
    name: str,
    stages: list[dict[str, Any]],
    is_active: bool = False,
    requester_scope: dict[str, Any] | None = None,
    created_by: UUID | None = None,
) -> ApprovalWorkflow:
    """Save a workflow for a target type, or rewrite the one already there.

    ``requester_scope`` is whose submissions it holds; ``None`` means everyone on
    a new workflow and no change on an existing one. ``created_by`` is who the
    journal names.
    """
    # Off by default: switched on, a workflow can hold every confirmed document
    # from that moment, and only the switch-on screen says so.
    if not stages:
        raise ApprovalError.translated('approval_workflow_needs_stage')

    # Copied: ``order`` is assigned below, and the dicts are the caller's.
    stages = [dict(s) for s in stages]
    for i, stage in enumerate(stages):
        if stage.get('order') is None:
            stage['order'] = i + 1

    await ensure_approvers_in_org(
        db,
        org_id,
        (uid for stage in stages for uid in stage.get('approver_user_ids') or []),
    )
    if requester_scope is not None:
        await ensure_requesters_in_org(db, org_id, requester_scope)

    # An advisory lock per (org, target type), held until the transaction ends,
    # makes the existence check and the write below atomic; the unique index
    # ``uq_workflow_org_target`` is the backstop. Unlike a row FOR UPDATE, it
    # blocks no reads, only others taking the same key, as ``delete_workflow``
    # does before it archives. An archived workflow does not count as existing:
    # its requests still read its stages, so the new one is a new row.
    await acquire_advisory_lock(db, f'approval_workflow:{org_id}:{target_type}')
    existing = await db.execute(
        select(ApprovalWorkflow).where(
            ApprovalWorkflow.organization_id == org_id,
            ApprovalWorkflow.target_type == target_type,
            ApprovalWorkflow.archived_at.is_(None),
        )
    )
    existing_workflow = existing.scalars().first()

    if existing_workflow:
        # Stages may not change under open requests: one could be left on a
        # removed stage, or lose the approver list that guards it.
        waiting = await _requests_waiting_on(db, org_id, existing_workflow.id)
        if waiting:
            raise ApprovalError.translated(
                'approval_workflow_modify_blocked',
                count=waiting.requests,
                documents=waiting.documents,
            )
        before = record_settings(existing_workflow)
        existing_workflow = await _preserve_stage_history(db, existing_workflow, stages)
        existing_workflow.name = name
        existing_workflow.stages = stages
        existing_workflow.is_active = is_active
        if requester_scope is not None:
            existing_workflow.requester_scope = requester_scope
        existing_workflow.updated_at = datetime.now(UTC)
        await db.flush()
        await _journal_workflow(
            db, org_id, created_by, target_type, before, existing_workflow
        )
        return existing_workflow

    workflow = ApprovalWorkflow(
        organization_id=org_id,
        target_type=target_type,
        name=name,
        stages=stages,
        is_active=is_active,
        **({'requester_scope': requester_scope} if requester_scope is not None else {}),
    )
    db.add(workflow)
    await db.flush()
    await _journal_workflow(db, org_id, created_by, target_type, None, workflow)
    return workflow


async def update_workflow(
    db: AsyncSession,
    org_id: UUID,
    workflow_id: UUID,
    name: str | None = None,
    stages: list[dict[str, Any]] | None = None,
    is_active: bool | None = None,
    released_by: UUID | None = None,
    requester_scope: dict[str, Any] | None = None,
) -> ApprovalWorkflow:
    """Edit a workflow.

    A new ``requester_scope`` applies from the next submission, so open requests
    do not block it. They do block a change of stages, which they were raised
    against. Switching off (``is_active=False``) closes them as ``released_by``
    and lets their targets go on as if no approval had been asked; without
    ``released_by`` it is refused.

    With past requests only, changed stages archive this workflow and return a
    replacement, so those requests keep reading their own stages. An archived
    workflow cannot be edited at all: switched on, it would hold targets beside
    its replacement.
    """
    await acquire_advisory_lock(db, f'approval_workflow:{workflow_id}')
    workflow = await get_workflow_by_id(db, org_id, workflow_id)
    if workflow is None:
        raise ApprovalNotFoundError.translated('approval_workflow_not_found')
    await acquire_advisory_lock(
        db, f'approval_workflow:{org_id}:{workflow.target_type}'
    )
    await db.refresh(workflow)
    if workflow.archived_at is not None:
        raise ApprovalError.translated('approval_workflow_archived')
    before = record_settings(workflow)

    if stages is not None and not stages:
        raise ApprovalError.translated('approval_workflow_needs_stage')

    if stages is not None:
        await ensure_approvers_in_org(
            db,
            org_id,
            (uid for stage in stages for uid in stage.get('approver_user_ids') or []),
        )

    if requester_scope is not None:
        await ensure_requesters_in_org(db, org_id, requester_scope)

    if stages is not None or is_active is False:
        waiting = await _requests_waiting_on(db, org_id, workflow_id)
        if waiting:
            if stages is not None or released_by is None:
                raise ApprovalError.translated(
                    'approval_workflow_modify_blocked',
                    count=waiting.requests,
                    documents=waiting.documents,
                )
            await release_waiting_requests(
                db, org_id, workflow_id, released_by, reason='workflow deactivated'
            )

    if stages is not None:
        stages = [dict(s) for s in stages]
        for i, stage in enumerate(stages):
            if stage.get('order') is None:
                stage['order'] = i + 1
        workflow = await _preserve_stage_history(db, workflow, stages)
        workflow.stages = stages
    if name is not None:
        workflow.name = name
    if is_active is not None:
        workflow.is_active = is_active
    if requester_scope is not None:
        workflow.requester_scope = requester_scope

    workflow.updated_at = datetime.now(UTC)
    await db.flush()
    await _journal_workflow(
        db, org_id, released_by, workflow.target_type, before, workflow
    )
    return workflow


async def _request_count(db: AsyncSession, workflow_id: UUID) -> int:
    result = await db.execute(
        select(func.count())
        .select_from(ApprovalRequest)
        .where(ApprovalRequest.workflow_id == workflow_id)
    )
    return result.scalar() or 0


async def delete_workflow(
    db: AsyncSession,
    org_id: UUID,
    workflow_id: UUID,
    released_by: UUID | None = None,
) -> dict[str, Any]:
    """Delete a workflow no request was raised under; archive any other.

    Who approved what, and when, must outlive the workflow, and even a withdrawn
    request records that its target went on without an approval. An archived
    workflow is off the list, frozen, and holds no slot: the next one for its
    target type is a new row, so old requests keep reading their own stages.

    Open requests are first closed as ``released_by`` and their targets go on as
    if no approval had been asked; without ``released_by`` they block.
    """
    await acquire_advisory_lock(db, f'approval_workflow:{workflow_id}')
    workflow = await get_workflow_by_id(db, org_id, workflow_id)
    if workflow is None:
        raise ApprovalNotFoundError.translated('approval_workflow_not_found')
    if workflow.archived_at is not None:
        raise ApprovalError.translated('approval_workflow_archived')
    # The key ``create_workflow`` takes: archiving frees the target type's slot,
    # and a create running beside it must not rewrite the row halfway.
    await acquire_advisory_lock(
        db, f'approval_workflow:{org_id}:{workflow.target_type}'
    )

    await db.refresh(workflow)
    if workflow.archived_at is not None:
        raise ApprovalError.translated('approval_workflow_archived')
    before = record_settings(workflow)

    waiting = await _requests_waiting_on(db, org_id, workflow_id)
    if waiting:
        if released_by is None:
            raise ApprovalError.translated(
                'approval_workflow_delete_blocked',
                count=waiting.requests,
                documents=waiting.documents,
            )
        await release_waiting_requests(
            db, org_id, workflow_id, released_by, reason='workflow deleted'
        )

    history_count = await _request_count(db, workflow_id)
    if history_count:
        archived_at = datetime.now(UTC)
        workflow.is_active = False
        workflow.archived_at = archived_at
        workflow.updated_at = archived_at
        await db.flush()
        # The same entry as for a delete: the workflow leaves the list too.
        await _journal_workflow(
            db, org_id, released_by, workflow.target_type, before, None
        )
        return {'archived': True, 'requests_kept': history_count}

    await db.delete(workflow)
    await db.flush()
    await _journal_workflow(db, org_id, released_by, workflow.target_type, before, None)
    return {'archived': False, 'requests_kept': 0}


async def waiting_on_workflow(
    db: AsyncSession, org_id: UUID, workflow_id: UUID
) -> list[tuple[str, int]]:
    """How many requests wait on this workflow, per kind of target."""
    rows = await db.execute(
        select(ApprovalRequest.target_type, func.count())
        .where(
            ApprovalRequest.organization_id == org_id,
            ApprovalRequest.workflow_id == workflow_id,
            ApprovalRequest.status.in_(OPEN_STATUSES),
        )
        .group_by(ApprovalRequest.target_type)
        .order_by(ApprovalRequest.target_type)
    )
    return [(target_type, count) for target_type, count in rows.all()]


async def release_waiting_requests(
    db: AsyncSession,
    org_id: UUID,
    workflow_id: UUID,
    released_by: UUID,
    *,
    reason: str,
) -> int:
    """Close every open request of a workflow being switched off or deleted.

    Each is cancelled as ``released_by`` with ``reason`` on the request and in the
    journal, its target goes on (a document back to CONFIRMED, an order out of
    PENDING_APPROVAL) and its requester gets a notice. Runs in the caller's
    transaction.
    """
    from ._services_decisions import cancel_request
    from ._services_notify import notify_request_closed

    ids = (
        await db.scalars(
            select(ApprovalRequest.id)
            .where(
                ApprovalRequest.organization_id == org_id,
                ApprovalRequest.workflow_id == workflow_id,
                ApprovalRequest.status.in_(OPEN_STATUSES),
            )
            .order_by(ApprovalRequest.created_at, ApprovalRequest.id)
        )
    ).all()
    for request_id in ids:
        request = await cancel_request(
            db, org_id, request_id, released_by, cascade=True, reason=reason
        )
        await notify_request_closed(
            db,
            org_id,
            request.id,
            request.created_by,
            reason=reason,
            target=(request.target_type, request.target_id),
        )
    return len(ids)
