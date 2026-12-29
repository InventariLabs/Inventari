from collections.abc import Callable
from typing import Any, cast
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_any_permission,
    require_org,
    require_permission,
)
from app.core.exceptions import (
    ForbiddenException,
    NotFoundException,
)
from app.core.modules import require_module
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_error_message
from app.schemas.pagination import PaginatedResponse

from ._documents_router import decision_router as documents_decision_router
from ._documents_router import router as documents_router
from ._error_mapping import map_approval_errors
from ._services_request import require_target_exists
from .approvals_api import approvals_api
from .approvals_dtos import ApprovalRequestDTO, ApprovalWorkflowDTO
from .models import ApprovalWorkflow
from .schemas import (
    ApprovalRequestSchema,
    ApproveRequest,
    RejectRequest,
    RequestApproval,
    WaitingOnTarget,
    WorkflowApprovers,
    WorkflowConfigured,
    WorkflowCreate,
    WorkflowDeletionResult,
    WorkflowSchema,
    WorkflowUpdate,
    WorkflowWaiting,
)

router = APIRouter(dependencies=[Depends(require_module('approvals'))])


def _require_module_permission(
    permission: str, error_key: str
) -> Callable[[UserContextDTO], None]:
    """Gate on a permission the module declares in its manifest, not on a role name.

    Administrators pass inside ``UserContextDTO.has_permission``, so an
    organization that has granted nothing is still administrable.
    """

    def check(user: UserContextDTO) -> None:
        if not user.has_permission(permission):
            raise ForbiddenException(
                get_error_message(error_key, get_current_lang()),
            )

    return check


#: Creating and editing workflows, and what switching one off would release.
_CONFIGURE = require_permission(
    'approvals:configure', message_key='approvals_manage_admin_only'
)

#: Raising a request for a target.
_WRITE = require_permission('approvals:write', message_key='approvals_write_forbidden')

#: One workflow's definition: its stages, approvers and scope. Configuring
#: implies reading, as the workflow list already admits.
_READ = require_any_permission(
    'approvals:read', 'approvals:configure', message_key='approvals_read_forbidden'
)


def _may_read_all_approvals(user: UserContextDTO) -> bool:
    """Whether this user sees the whole organization's requests.

    Without the grant they see only their own and those waiting on their
    decision: the others carry amounts, partners and approver names.
    """
    return user.has_permission('approvals:read')


#: Approving or rejecting a request. A stage's stored ``role`` is only a label,
#: never checked against the user's roles, so it is no authority to decide.
_require_approver_action = _require_module_permission(
    'approvals:approve', 'approvals_action_admin_only'
)


async def _require_decision_possible(
    db: AsyncSession,
    org_id: UUID,
    request_id: UUID,
    user: UserContextDTO,
) -> None:
    """Admit a user to /approve or /reject only if they could decide at all.

    The approve grant passes on every open stage. A person *named* on the current
    stage passes with the read grant alone: without that, an organization with no
    managers could never resolve its requests. The service still applies its own
    rules behind this door (own request, stage membership).
    """
    from .services import get_request_enriched

    result = await get_request_enriched(
        db,
        org_id,
        request_id,
        viewer_id=user.id,
        viewer_has_approve_grant=user.has_permission('approvals:approve'),
        viewer_has_read_grant=user.has_permission('approvals:read'),
    )
    if result is None:
        raise NotFoundException(resource='approval_request')
    if not result.get('viewer_can_decide'):
        _require_approver_action(user)


async def require_decision_possible_on_target(
    db: AsyncSession,
    org_id: UUID,
    target_type: str,
    target_id: UUID,
    user: UserContextDTO,
) -> None:
    """The same check, for a target's own approve and reject doors.

    They must admit whoever the queue offers the decision to. With no open
    request, a holder of the approve grant is let through to the target's own
    refusal.
    """
    from .services import find_active_request

    active = await find_active_request(db, org_id, target_type, target_id)
    if active is None:
        _require_approver_action(user)
        return
    await _require_decision_possible(db, org_id, active.id, user)


@router.get('/workflows', response_model=PaginatedResponse[WorkflowSchema])
async def list_workflows(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PaginatedResponse[dict[str, Any]]:
    # Without the grants, an empty 200 like GET /requests, not a refusal.
    # Configuring implies reading: ``approvals:configure`` alone is enough.
    if not (
        current_user.has_permission('approvals:read')
        or current_user.has_permission('approvals:configure')
    ):
        return PaginatedResponse.from_full_list([], offset=offset, limit=limit)
    from .services import list_workflows as svc_list_workflows

    workflows = await svc_list_workflows(db, org_id)
    return PaginatedResponse.from_full_list(workflows, offset=offset, limit=limit)


@router.get('/workflows/configured', response_model=WorkflowConfigured)
async def get_workflow_configured(
    target_type: str = Query(..., min_length=1, max_length=64),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> WorkflowConfigured:
    """Whether an active workflow with stages exists for ``target_type``.

    Needs no approvals permission, so whoever is composing a request can learn
    this before sending it.
    """
    # Ungated on purpose: the request endpoint reveals the same bit by accepting
    # or refusing. Declared above ``/workflows/{workflow_id}``, which would parse
    # ``configured`` as an id and answer 422.
    workflow = await approvals_api.get_active_workflow(db, org_id, target_type)
    return WorkflowConfigured(
        configured=workflow is not None and bool(workflow.stages or []),
    )


@router.get(
    '/workflows/approvers',
    response_model=WorkflowApprovers,
    dependencies=[_READ],
)
async def list_people_who_can_decide(
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> WorkflowApprovers:
    """Which members of the organization could decide a stage: one naming them,
    and one left open.

    Saving a workflow refuses a stage that names only people outside this list,
    unless ``allow_undecidable_stages`` is set.
    """
    # Declared above ``/workflows/{workflow_id}``, like ``configured``.
    from ._services_solvability import deciders_async, open_stage_deciders_async

    members = await core_api.users.list_org_members_async(db, org_id)
    ids = [member.id for member in members]
    named = await deciders_async(db, org_id, ids)
    open_to = await open_stage_deciders_async(db, org_id, ids)
    return WorkflowApprovers(
        user_ids=sorted(named, key=str), open_user_ids=sorted(open_to, key=str)
    )


@router.post(
    '/workflows',
    response_model=WorkflowSchema,
    status_code=201,
    dependencies=[_CONFIGURE],
)
@map_approval_errors('workflow', conflict=True)
async def create_workflow_endpoint(
    data: WorkflowCreate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> ApprovalWorkflowDTO:
    if data.is_active:
        from .target_scopes import ensure_scope_unchanged_async

        await ensure_scope_unchanged_async(
            db, org_id, data.target_type, data.expected_scope
        )
    # ``mode='json'``: the stages go into a JSON column, which takes no UUIDs.
    stages_dict = [s.model_dump(mode='json') for s in data.stages]
    from ._services_validation import validate_workflow_decidable

    await validate_workflow_decidable(
        db,
        org_id,
        stages_dict,
        allow_undecidable=data.allow_undecidable_stages,
    )
    return await approvals_api.create_workflow(
        db,
        org_id,
        data.target_type,
        data.name,
        stages_dict,
        data.is_active,
        requester_scope=data.requester_scope.model_dump(mode='json'),
        created_by=current_user.id,
    )


@router.patch(
    '/workflows/{workflow_id}', response_model=WorkflowSchema, dependencies=[_CONFIGURE]
)
@map_approval_errors('workflow', conflict=True)
async def update_workflow_endpoint(
    workflow_id: UUID,
    data: WorkflowUpdate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> ApprovalWorkflowDTO:
    if data.is_active:
        # Switching on needs the scope the reader saw; a workflow already on is
        # checked only when the caller sends one.
        from .services import get_workflow_by_id
        from .target_scopes import ensure_scope_unchanged_async

        workflow = await get_workflow_by_id(db, org_id, workflow_id)
        # An archived workflow is left to the service, which refuses it with its
        # own reason.
        if (
            workflow is not None
            and workflow.archived_at is None
            and (not workflow.is_active or data.expected_scope is not None)
        ):
            await ensure_scope_unchanged_async(
                db, org_id, workflow.target_type, data.expected_scope
            )
    stages_dict = (
        [s.model_dump(mode='json') for s in data.stages]
        if data.stages is not None
        else None
    )
    if stages_dict is not None:
        from ._services_validation import validate_workflow_decidable

        await validate_workflow_decidable(
            db,
            org_id,
            stages_dict,
            allow_undecidable=data.allow_undecidable_stages,
        )
    return await approvals_api.update_workflow(
        db,
        org_id,
        workflow_id,
        data.name,
        stages_dict,
        data.is_active,
        released_by=current_user.id,
        requester_scope=(
            data.requester_scope.model_dump(mode='json')
            if data.requester_scope is not None
            else None
        ),
    )


@router.delete(
    '/workflows/{workflow_id}',
    response_model=WorkflowDeletionResult,
    dependencies=[_CONFIGURE],
)
@map_approval_errors('workflow', conflict=True)
async def delete_workflow_endpoint(
    workflow_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> WorkflowDeletionResult:
    """Delete a workflow, or archive it when requests were raised under it.

    The response says which happened. The requests and their decisions are kept.
    """
    outcome = await approvals_api.delete_workflow(
        db, org_id, workflow_id, released_by=current_user.id
    )
    return WorkflowDeletionResult(**outcome)


@router.get(
    '/workflows/{workflow_id}/waiting',
    response_model=WorkflowWaiting,
    dependencies=[_CONFIGURE],
)
@map_approval_errors('workflow')
async def get_workflow_waiting_endpoint(
    workflow_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> WorkflowWaiting:
    """What switching this workflow off or deleting it would release.

    Counts the open requests per target type and names the settings that would
    still demand an approval.
    """
    from ._services_workflow import waiting_on_workflow
    from .services import get_workflow_by_id
    from .target_scopes import describe_scope_async

    workflow = await get_workflow_by_id(db, org_id, workflow_id)
    if workflow is None:
        raise NotFoundException(resource='workflow')
    waiting = await waiting_on_workflow(db, org_id, workflow_id)
    # The same scope the workflow list shows, from the module that owns the gate.
    scope = await describe_scope_async(db, org_id, workflow.target_type)
    return WorkflowWaiting(
        total=sum(count for _, count in waiting),
        waiting=[WaitingOnTarget(target_type=t, count=c) for t, c in waiting],
        settings_requiring_approval=scope.required_by_settings if scope else [],
    )


@router.get(
    '/workflows/{workflow_id}', response_model=WorkflowSchema, dependencies=[_READ]
)
async def get_workflow_endpoint(
    workflow_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> ApprovalWorkflow:
    from .services import get_workflow_by_id

    workflow = await get_workflow_by_id(db, org_id, workflow_id)
    if workflow is None:
        raise NotFoundException(resource='workflow')
    return workflow


@router.get('/requests', response_model=PaginatedResponse[ApprovalRequestSchema])
async def list_requests_endpoint(
    target_type: str | None = Query(None),
    status_filter: str | None = Query(
        None,
        alias='status',
        description='One state, or a comma-separated set (e.g. PENDING,IN_PROGRESS).',
    ),
    search: str | None = Query(None, max_length=100),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PaginatedResponse[ApprovalRequestSchema]:
    from .services import list_requests_enriched

    scoped_to = None if _may_read_all_approvals(current_user) else current_user.id
    items, total = await list_requests_enriched(
        db,
        org_id,
        target_type,
        status_filter,
        search=search,
        limit=limit,
        offset=offset,
        visible_to_user_id=scoped_to,
        include_awaiting_decision=current_user.has_permission('approvals:approve'),
        viewer_id=current_user.id,
        viewer_has_approve_grant=current_user.has_permission('approvals:approve'),
        viewer_has_read_grant=current_user.has_permission('approvals:read'),
    )
    return PaginatedResponse[ApprovalRequestSchema].from_slice(
        items=cast(list[ApprovalRequestSchema], items),
        offset=offset,
        limit=limit,
        total=total,
    )


@router.post(
    '/requests',
    response_model=ApprovalRequestSchema,
    status_code=201,
    dependencies=[_WRITE],
)
@map_approval_errors('approval_request', conflict=True)
async def create_request_endpoint(
    data: RequestApproval,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> ApprovalRequestDTO:
    """Create an approval request for a target entity."""
    # Here, not in the service: the modules that raise a request of their own
    # have just read their target; this route takes the id from the client.
    await require_target_exists(db, org_id, data.target_type, data.target_id)
    return await approvals_api.request_approval(
        db,
        org_id,
        data.target_type,
        data.target_id,
        current_user.id,
        meta_data=data.meta_data,
    )


@router.get('/requests/{request_id}', response_model=ApprovalRequestSchema)
async def get_request_endpoint(
    request_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> ApprovalRequestSchema:
    from .services import get_request_enriched

    result = await get_request_enriched(
        db,
        org_id,
        request_id,
        viewer_id=current_user.id,
        viewer_has_approve_grant=current_user.has_permission('approvals:approve'),
        viewer_has_read_grant=current_user.has_permission('approvals:read'),
        with_lines=True,
    )
    if result is None:
        raise NotFoundException(resource='approval_request')
    if not _may_read_all_approvals(current_user) and str(
        result.get('created_by') or ''
    ) != str(current_user.id):
        # Someone else's request: its amounts are only for a holder of the read
        # or the approve grant.
        if not current_user.has_permission('approvals:approve'):
            raise ForbiddenException(
                get_error_message('approvals_read_forbidden', get_current_lang())
            )
    return ApprovalRequestSchema.model_validate(result)


@router.post('/requests/{request_id}/approve', response_model=ApprovalRequestSchema)
@map_approval_errors('approval_request')
async def approve_stage_endpoint(
    request_id: UUID,
    body: ApproveRequest = ApproveRequest(),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> ApprovalRequestSchema:
    await _require_decision_possible(db, org_id, request_id, current_user)
    from .services import _enrich_request

    result = await approvals_api.approve_stage(
        db, org_id, request_id, current_user.id, body.notes
    )
    return ApprovalRequestSchema.model_validate(await _enrich_request(db, result))


@router.post('/requests/{request_id}/reject', response_model=ApprovalRequestSchema)
@map_approval_errors('approval_request')
async def reject_request_endpoint(
    request_id: UUID,
    body: RejectRequest = RejectRequest(),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> ApprovalRequestSchema:
    await _require_decision_possible(db, org_id, request_id, current_user)
    from .services import _enrich_request

    result = await approvals_api.reject_request(
        db, org_id, request_id, current_user.id, body.notes
    )
    return ApprovalRequestSchema.model_validate(await _enrich_request(db, result))


@router.post('/requests/{request_id}/cancel', response_model=ApprovalRequestSchema)
@map_approval_errors('approval_request')
async def cancel_request_endpoint(
    request_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> ApprovalRequestSchema:
    from .services import _enrich_request

    result = await approvals_api.cancel_request(db, org_id, request_id, current_user.id)
    return ApprovalRequestSchema.model_validate(await _enrich_request(db, result))


# The approval doors of a warehouse document. They answer only where the
# warehouse is on, and import ``warehouse_api`` only when a request arrives.
router.include_router(documents_router)
router.include_router(documents_decision_router)
