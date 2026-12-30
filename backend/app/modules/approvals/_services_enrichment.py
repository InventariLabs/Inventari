from collections.abc import Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import String, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.core.db_utils import escape_ilike, paginate_async
from app.core.logging import get_logger
from app.core.public_api import core_api
from app.core.public_api.users import UserProfileDTO

from ._services_decisions import _may_decide_on_own_request, stage_accepts_approver
from ._services_solvability import (
    APPROVE_GRANT,
    cannot_be_decided_reason,
    deciders_async,
    named_approvers,
)
from .approvals_dtos import ApprovalRequestDTO
from .models import OPEN_STATUSES, ApprovalRequest, ApprovalWorkflow
from .target_summaries import (
    MAX_TARGET_LINES,
    get_target_lines_provider,
    get_target_summary_provider,
    target_search_providers,
)

logger = get_logger(__name__)


async def list_requests(
    db: AsyncSession,
    org_id: UUID,
    target_type: str | None = None,
    status: str | None = None,
    target_id: UUID | None = None,
    pending_for_user_id: UUID | None = None,
) -> list[ApprovalRequest]:
    """List approval requests with optional filters.

    ``pending_for_user_id`` keeps only open requests whose current stage is open
    or names that user, and leaves out their own unless the organization lets
    them decide those: the decision would be refused. Grants are not checked.
    Stages are filtered in Python, not in JSON SQL: the requests in flight are
    typically tens, not thousands.
    """
    q = select(ApprovalRequest).where(
        ApprovalRequest.organization_id == org_id,
    )

    if target_type:
        q = q.where(ApprovalRequest.target_type == target_type)

    if status:
        q = q.where(ApprovalRequest.status == status)

    if target_id:
        q = q.where(ApprovalRequest.target_id == target_id)

    if pending_for_user_id is not None:
        q = q.where(ApprovalRequest.status.in_(OPEN_STATUSES))

    result = await db.execute(q.order_by(ApprovalRequest.created_at.desc()))
    rows = list(result.scalars().all())

    if pending_for_user_id is None:
        return rows

    from .models import ApprovalWorkflow as _Workflow

    workflow_ids = {r.workflow_id for r in rows}
    if not workflow_ids:
        return []
    workflows = (
        (await db.execute(select(_Workflow).where(_Workflow.id.in_(workflow_ids))))
        .scalars()
        .all()
    )
    by_id = {w.id: w for w in workflows}

    may_decide_on_own = await _may_decide_on_own_request(
        db, org_id, pending_for_user_id
    )

    visible: list[ApprovalRequest] = []
    for r in rows:
        wf = by_id.get(r.workflow_id)
        if wf is None:
            continue
        if r.created_by == pending_for_user_id and not may_decide_on_own:
            continue
        if stage_accepts_approver(
            list(wf.stages or []), r.current_stage, pending_for_user_id
        ):
            visible.append(r)
    return visible


async def find_active_request(
    db: AsyncSession,
    org_id: UUID,
    target_type: str,
    target_id: UUID,
) -> ApprovalRequest | None:
    """Return the open request (PENDING or IN_PROGRESS) for a target, if any.

    A query, not a guard: to enforce approval use ``check_and_block``.
    """
    result = await db.execute(
        select(ApprovalRequest)
        .where(
            ApprovalRequest.organization_id == org_id,
            ApprovalRequest.target_type == target_type,
            ApprovalRequest.target_id == target_id,
            ApprovalRequest.status.in_(OPEN_STATUSES),
        )
        .order_by(ApprovalRequest.created_at.desc())
    )
    return result.scalars().first()


async def get_request(
    db: AsyncSession,
    org_id: UUID,
    request_id: UUID,
) -> ApprovalRequest | None:
    result = await db.execute(
        select(ApprovalRequest)
        .where(
            ApprovalRequest.id == request_id,
            ApprovalRequest.organization_id == org_id,
        )
        .options(selectinload(ApprovalRequest.decisions))
    )
    return result.scalars().first()


async def list_requests_enriched(
    db: AsyncSession,
    org_id: UUID,
    target_type: str | None = None,
    status: str | None = None,
    search: str | None = None,
    limit: int | None = None,
    offset: int = 0,
    visible_to_user_id: UUID | None = None,
    include_awaiting_decision: bool = False,
    viewer_id: UUID | None = None,
    viewer_has_approve_grant: bool | None = None,
    viewer_has_read_grant: bool | None = None,
) -> tuple[list[dict[str, Any]], int]:
    """List requests with stages, names and target summaries; also the total.

    Lookups are batched, so the number of queries does not grow with the page.
    ``status`` is one state or a comma-separated set. ``search`` matches the
    target's id or type, a document's number, and whatever a registered search
    provider finds. ``viewer_can_decide`` is answered for ``viewer_id``.

    ``visible_to_user_id`` narrows the list to that person's own requests and,
    with ``include_awaiting_decision``, those waiting on their decision. Leave it
    unset only for a caller holding ``approvals:read``: the rows carry amounts,
    partners and approver names.
    """
    conditions: list[ColumnElement[bool]] = [ApprovalRequest.organization_id == org_id]
    if target_type:
        conditions.append(ApprovalRequest.target_type == target_type)
    if status:
        wanted = [value.strip() for value in status.split(',') if value.strip()]
        conditions.append(ApprovalRequest.status.in_(wanted))
    if visible_to_user_id is not None:
        own = ApprovalRequest.created_by == visible_to_user_id
        if include_awaiting_decision:
            awaiting = await list_requests(
                db,
                org_id,
                target_type,
                pending_for_user_id=visible_to_user_id,
            )
            conditions.append(
                or_(own, ApprovalRequest.id.in_([r.id for r in awaiting]))
                if awaiting
                else own
            )
        else:
            conditions.append(own)

    if search:
        from app.modules.warehouse.warehouse_api import warehouse_api

        pattern = f'%{escape_ilike(search)}%'
        doc_ids = await warehouse_api.search_document_ids_by_number_async(
            db, org_id, search
        )
        matches = [
            ApprovalRequest.target_id.cast(String).ilike(pattern),
            ApprovalRequest.target_type.ilike(pattern),
            ApprovalRequest.target_id.in_(doc_ids),
        ]
        # The name the card shows, asked of the module that shows it.
        for searched_type, provider in target_search_providers().items():
            found = list(await provider(db, org_id, search))
            if found:
                matches.append(
                    and_(
                        ApprovalRequest.target_type == searched_type,
                        ApprovalRequest.target_id.in_(found),
                    )
                )
        conditions.append(or_(*matches))

    q = (
        select(ApprovalRequest)
        .where(*conditions)
        .options(selectinload(ApprovalRequest.decisions))
        .order_by(ApprovalRequest.created_at.desc())
    )
    if limit is not None:
        requests, total = await paginate_async(db, q, limit=limit, offset=offset)
    else:
        total = (
            await db.scalar(
                select(func.count()).select_from(ApprovalRequest).where(*conditions)
            )
        ) or 0
        result = await db.execute(q)
        requests = list(result.scalars().unique().all())
    if not requests:
        return [], total or 0

    workflow_ids = {r.workflow_id for r in requests}
    user_ids: set[UUID] = set()
    for r in requests:
        if r.created_by:
            user_ids.add(r.created_by)
        for d in r.decisions:
            if d.approver_id:
                user_ids.add(d.approver_id)

    workflows_by_id = await _batch_load_workflows(db, org_id, workflow_ids)
    users_by_id = await _batch_load_users(db, org_id, user_ids)
    target_summaries_by_id = await _batch_load_target_summaries(
        db, org_id, [(r.target_type, r.target_id) for r in requests]
    )

    viewer_may_decide_on_own = (
        await _may_decide_on_own_request(db, org_id, viewer_id)
        if viewer_id is not None
        else False
    )
    solvability = await _solvability_by_request(db, org_id, requests, workflows_by_id)

    return [
        _build_enriched_dict(
            r,
            workflows_by_id,
            users_by_id,
            target_summaries_by_id,
            viewer_id=viewer_id,
            viewer_may_decide_on_own=viewer_may_decide_on_own,
            viewer_has_approve_grant=viewer_has_approve_grant,
            viewer_has_read_grant=viewer_has_read_grant,
            solvability=solvability.get(r.id),
        )
        for r in requests
    ], total or 0


async def get_request_enriched(
    db: AsyncSession,
    org_id: UUID,
    request_id: UUID,
    viewer_id: UUID | None = None,
    viewer_has_approve_grant: bool | None = None,
    viewer_has_read_grant: bool | None = None,
    with_lines: bool = False,
) -> dict[str, Any] | None:
    """One request as the list shows it, plus its target's lines on demand."""
    request = await get_request(db, org_id, request_id)
    if request is None:
        return None

    workflow_ids = {request.workflow_id}
    user_ids: set[UUID] = set()
    if request.created_by:
        user_ids.add(request.created_by)
    for d in request.decisions:
        if d.approver_id:
            user_ids.add(d.approver_id)

    workflows_by_id = await _batch_load_workflows(db, org_id, workflow_ids)
    users_by_id = await _batch_load_users(db, org_id, user_ids)
    target_summaries_by_id = await _batch_load_target_summaries(
        db, org_id, [(request.target_type, request.target_id)]
    )
    solvability = await _solvability_by_request(db, org_id, [request], workflows_by_id)
    enriched = _build_enriched_dict(
        request,
        workflows_by_id,
        users_by_id,
        target_summaries_by_id,
        viewer_id=viewer_id,
        viewer_may_decide_on_own=(
            await _may_decide_on_own_request(db, org_id, viewer_id)
            if viewer_id is not None
            else False
        ),
        viewer_has_approve_grant=viewer_has_approve_grant,
        viewer_has_read_grant=viewer_has_read_grant,
        solvability=solvability.get(request.id),
    )
    provider = get_target_lines_provider(request.target_type) if with_lines else None
    if provider is not None:
        lines = await provider(db, org_id, request.target_id)
        enriched['target_lines'] = list(lines[:MAX_TARGET_LINES])
    return enriched


async def _enrich_request(
    db: AsyncSession, request: ApprovalRequest | ApprovalRequestDTO
) -> dict[str, Any]:
    """Enrich one request already loaded; ``viewer_can_decide`` stays null."""
    workflow_ids = {request.workflow_id}
    user_ids: set[UUID] = set()
    if request.created_by:
        user_ids.add(request.created_by)
    for d in request.decisions:
        if d.approver_id:
            user_ids.add(d.approver_id)

    workflows_by_id = await _batch_load_workflows(
        db, request.organization_id, workflow_ids
    )
    users_by_id = await _batch_load_users(db, request.organization_id, user_ids)
    target_summaries_by_id = await _batch_load_target_summaries(
        db, request.organization_id, [(request.target_type, request.target_id)]
    )
    solvability = await _solvability_by_request(
        db, request.organization_id, [request], workflows_by_id
    )
    return _build_enriched_dict(
        request,
        workflows_by_id,
        users_by_id,
        target_summaries_by_id,
        solvability=solvability.get(request.id),
    )


async def _batch_load_workflows(
    db: AsyncSession, org_id: UUID, workflow_ids: set[UUID]
) -> dict[UUID, ApprovalWorkflow]:
    """Load all referenced workflows in one IN-query (read-only, no FOR UPDATE)."""
    if not workflow_ids:
        return {}
    result = await db.execute(
        select(ApprovalWorkflow).where(
            ApprovalWorkflow.organization_id == org_id,
            ApprovalWorkflow.id.in_(workflow_ids),
        )
    )
    return {wf.id: wf for wf in result.scalars().all()}


async def _batch_load_users(
    db: AsyncSession, org_id: UUID, user_ids: set[UUID]
) -> dict[UUID, UserProfileDTO]:
    """Load all referenced users in one query, scoped to the organization."""
    if not user_ids:
        return {}
    users = await core_api.users.get_by_ids_async(db, org_id, list(user_ids))
    return {u.id: u for u in users}


async def _solvability_by_request(
    db: AsyncSession,
    org_id: UUID,
    requests: Sequence[ApprovalRequest | ApprovalRequestDTO],
    workflows_by_id: dict[UUID, ApprovalWorkflow],
) -> dict[UUID, tuple[bool, str | None]]:
    """Whether each open request's current stage has somebody who could decide it.

    Settled requests are left out: the response says ``null`` for them. The
    permission lookups are batched, so a longer queue costs no more of them.
    """
    stages_by_request: dict[UUID, dict[str, Any]] = {}
    requests_by_id: dict[UUID, ApprovalRequest | ApprovalRequestDTO] = {}
    for request in requests:
        if request.status not in OPEN_STATUSES:
            continue
        workflow = workflows_by_id.get(request.workflow_id)
        if workflow is None:
            continue
        stage = next(
            (
                s
                for s in (workflow.stages or [])
                if s.get('order') == request.current_stage
            ),
            None,
        )
        if stage is not None:
            stages_by_request[request.id] = stage
            requests_by_id[request.id] = request

    if not stages_by_request:
        return {}

    named = [
        user_id
        for stage in stages_by_request.values()
        for user_id in named_approvers(stage)
    ]
    deciders = await deciders_async(db, org_id, list(dict.fromkeys(named)))
    # The set, not just whether it is empty: an open stage whose only holder is
    # the requester is a dead end too.
    approver_holders: set[UUID] | None = (
        await core_api.roles.holders_of_permission_async(
            db, organization_id=org_id, permission=APPROVE_GRANT
        )
        if any(not named_approvers(stage) for stage in stages_by_request.values())
        else None
    )
    org_has_approver = bool(approver_holders) if approver_holders is not None else True

    # Asked only when nobody else may stand in for the requester, and once per
    # author.
    may_decide_own: dict[UUID, bool] = {}

    answers: dict[UUID, tuple[bool, str | None]] = {}
    for request_id, stage in stages_by_request.items():
        requester_id = requests_by_id[request_id].created_by
        requester_may_decide_own = False
        if requester_id in named_approvers(stage) or (
            approver_holders
            and all(holder == requester_id for holder in approver_holders)
            and requester_id in approver_holders
        ):
            if requester_id not in may_decide_own:
                may_decide_own[requester_id] = await _may_decide_on_own_request(
                    db, org_id, requester_id
                )
            requester_may_decide_own = may_decide_own[requester_id]
        reason = cannot_be_decided_reason(
            stage,
            org_has_approver=org_has_approver,
            deciders=deciders,
            requester_id=requester_id,
            approver_holders=approver_holders,
            requester_may_decide_own=requester_may_decide_own,
        )
        answers[request_id] = (reason is None, reason)
    return answers


async def _batch_load_target_summaries(
    db: AsyncSession,
    org_id: UUID,
    targets: list[tuple[str, UUID]],
) -> dict[UUID, Any]:
    """Target summaries by target id, one provider call per target type.

    Targets of a type with no registered provider are left out.
    """
    ids_by_type: dict[str, list[UUID]] = {}
    for target_type, target_id in targets:
        ids_by_type.setdefault(target_type, []).append(target_id)

    summaries: dict[UUID, Any] = {}
    for target_type, target_ids in ids_by_type.items():
        provider = get_target_summary_provider(target_type)
        if provider is None:
            continue
        summaries.update(await provider(db, org_id, target_ids))
    return summaries


def _viewer_can_decide(
    request: ApprovalRequest | ApprovalRequestDTO,
    workflow: ApprovalWorkflow | None,
    viewer_id: UUID | None,
    may_decide_on_own: bool,
    viewer_has_approve_grant: bool | None = None,
    viewer_has_read_grant: bool | None = None,
) -> bool | None:
    """Whether *viewer_id* can decide on this request right now.

    The approve grant decides on any stage that accepts the viewer; a person the
    stage names needs only the read grant. ``None`` when the viewer or either
    grant is not given: no answer rather than a guess.
    """
    if viewer_id is None:
        return None
    if viewer_has_approve_grant is None or viewer_has_read_grant is None:
        return None
    if request.status not in OPEN_STATUSES:
        return False
    if request.created_by == viewer_id and not may_decide_on_own:
        return False
    if workflow is None:
        return False
    stages = list(workflow.stages or [])
    if not stage_accepts_approver(stages, request.current_stage, viewer_id):
        return False
    if viewer_has_approve_grant:
        return True
    if not viewer_has_read_grant:
        return False
    stage = next((s for s in stages if s.get('order') == request.current_stage), None)
    named = [str(u) for u in ((stage or {}).get('approver_user_ids') or [])]
    return bool(named) and str(viewer_id) in named


def _build_enriched_dict(
    request: ApprovalRequest | ApprovalRequestDTO,
    workflows_by_id: dict[UUID, ApprovalWorkflow],
    users_by_id: dict[UUID, UserProfileDTO],
    target_summaries_by_id: dict[UUID, Any] | None = None,
    *,
    viewer_id: UUID | None = None,
    viewer_may_decide_on_own: bool = False,
    viewer_has_approve_grant: bool | None = None,
    viewer_has_read_grant: bool | None = None,
    solvability: tuple[bool, str | None] | None = None,
) -> dict[str, Any]:
    creator = users_by_id.get(request.created_by) if request.created_by else None
    created_by_name = (
        creator.full_name or creator.email if creator is not None else None
    )

    workflow = workflows_by_id.get(request.workflow_id)
    workflow_stages = workflow.stages if workflow is not None else None

    decisions = []
    for d in request.decisions:
        approver = users_by_id.get(d.approver_id) if d.approver_id else None
        approver_name = (
            approver.full_name or approver.email if approver is not None else None
        )
        decisions.append(
            {
                'id': d.id,
                'stage_order': d.stage_order,
                'approver_id': d.approver_id,
                'approver_name': approver_name,
                'status': d.status,
                'notes': d.notes,
                'decided_at': d.decided_at,
                'created_at': d.created_at,
            }
        )

    target_summary = None
    if target_summaries_by_id:
        summary_dto = target_summaries_by_id.get(request.target_id)
        if summary_dto is not None:
            # UUID and Decimal become strings: the response model takes a plain
            # dict, and the TS interface expects ``total_value: string | null``.
            target_summary = summary_dto.model_dump(mode='json')

    return {
        'id': request.id,
        'organization_id': request.organization_id,
        'workflow_id': request.workflow_id,
        'target_type': request.target_type,
        'target_id': request.target_id,
        'status': request.status,
        'current_stage': request.current_stage,
        'total_stages': request.total_stages,
        'created_by': request.created_by,
        'created_by_name': created_by_name,
        'meta_data': request.meta_data,
        'workflow_stages': workflow_stages,
        'decisions': decisions,
        'created_at': request.created_at,
        'cancelled_by': request.cancelled_by,
        'cancelled_at': request.cancelled_at,
        'target_summary': target_summary,
        'viewer_can_decide': _viewer_can_decide(
            request,
            workflow,
            viewer_id,
            viewer_may_decide_on_own,
            viewer_has_approve_grant=viewer_has_approve_grant,
            viewer_has_read_grant=viewer_has_read_grant,
        ),
        # ``None`` for a request that is not waiting on anybody.
        'solvable': None if solvability is None else solvability[0],
        'undecidable_reason': None if solvability is None else solvability[1],
    }
