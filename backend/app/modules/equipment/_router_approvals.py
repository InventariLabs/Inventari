from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemDTO, UserContextDTO
from app.core.deps import get_async_db, get_current_user_context, require_org
from app.core.exceptions import (
    ConflictException,
    NotFoundException,
    refusal_code,
    rejection_code,
)
from app.i18n.service import get_current_lang, get_error_message
from app.modules.approvals.approvals_api import approvals_api
from app.modules.approvals.exceptions import ApprovalError as ApprovalsApprovalError

from ._approval_checkout import checkout_request_meta
from ._assets_service import get_asset_async
from .schemas import (
    ApprovalActionResponse,
    CheckoutApprovalAsk,
    EquipmentApprovalStatus,
)
from .status_machine import OUT_OF_USE

router = APIRouter()

# The approval target is the item id itself.
_TARGET_TYPE = 'equipment_checkout'


async def _require_item(
    db: AsyncSession, org_id: UUID, item_id: UUID, *, include_archived: bool = False
) -> ItemDTO:
    """Raise NotFoundException unless the item is one of the register's assets.

    ``include_archived`` is for the status read, since an archived asset's card
    still renders. An approval is requested only for a live asset.
    """
    item = await get_asset_async(db, org_id, item_id, include_archived=include_archived)
    if item is None:
        raise NotFoundException('item')
    return item


@router.get('/{item_id}/approval-status', response_model=EquipmentApprovalStatus)
async def get_approval_status(
    item_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> EquipmentApprovalStatus:
    org_id = require_org(current_user)
    await _require_item(db, org_id, item_id, include_archived=True)

    workflow = await approvals_api.get_active_workflow(db, org_id, _TARGET_TYPE)
    # A workflow that exempts this person counts as none: the screen then
    # offers the checkout instead of a request.
    has_workflow = workflow is not None and not await approvals_api.requester_exempt(
        db, org_id, _TARGET_TYPE, current_user.id
    )

    request_id: UUID | None = None
    status: str | None = None
    consumed = False
    if has_workflow:
        requests = await approvals_api.list_requests(
            db, org_id, target_type=_TARGET_TYPE, target_id=item_id
        )
        if requests:
            latest = requests[0]
            request_id = latest.id
            status = latest.status
            # An approved request that is not consumed opens a checkout; a
            # consumed one already did.
            consumed = latest.status == 'APPROVED' and latest.consumed_at is not None

    return EquipmentApprovalStatus(
        has_workflow=has_workflow,
        request_id=request_id,
        status=status,
        consumed=consumed,
    )


@router.post('/{item_id}/request-approval', response_model=ApprovalActionResponse)
async def request_approval(
    item_id: UUID,
    ask: CheckoutApprovalAsk | None = None,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> ApprovalActionResponse:
    """Ask for one checkout of the asset.

    ``ask`` names who gets the asset and until when; the approver sees it, and
    the approval covers a checkout to that holder only. Without it the approval
    covers the next checkout, whoever it is for.
    """
    org_id = require_org(current_user)
    item = await _require_item(db, org_id, item_id)
    if (item.meta_data or {}).get('equipment', {}).get(
        'equipment_status'
    ) == OUT_OF_USE:
        # Asking for what cannot be handed out would only waste the approver.
        key = 'equipment_cannot_checkout_out_of_use'
        raise ConflictException(
            code=rejection_code(key),
            message=get_error_message(key, get_current_lang()),
        )

    meta_data = (
        await checkout_request_meta(
            db,
            org_id,
            assigned_to_name=ask.assigned_to_name,
            assignee_partner_id=ask.assignee_partner_id,
            checkout_location_id=ask.checkout_location_id,
            expected_return_at=ask.expected_return_at,
        )
        if ask is not None
        else None
    )
    try:
        request_obj = await approvals_api.request_approval(
            db,
            org_id,
            _TARGET_TYPE,
            item_id,
            current_user.id,
            meta_data,
        )
    except ApprovalsApprovalError as exc:
        raise ConflictException(
            code=refusal_code(exc, 'APPROVAL_ERROR'), message=str(exc)
        ) from exc

    return ApprovalActionResponse(
        request_id=str(request_obj.id), status=request_obj.status
    )
