from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.deps import get_async_db, get_current_user_context, require_org
from app.core.exceptions import NotFoundException

from ._asset_timeline import get_asset_timeline_async
from ._assets_service import get_asset_async, list_equipment_assets_async
from ._departure import departure_async, is_gone
from ._schemas_dashboard import AttentionFilter
from ._schemas_equipment import (
    AssetTimelineResponse,
    EquipmentAssetItem,
    EquipmentAssetListResponse,
    EquipmentDeparture,
)
from .dashboard_service import attention_asset_ids

router = APIRouter()


@router.get('/assets', response_model=EquipmentAssetListResponse)
async def list_equipment_assets(
    search: str | None = Query(None, description='ILIKE over name/brand/barcode'),
    category_id: UUID | None = Query(None, description='Filter by category'),
    location_id: UUID | None = Query(None, description='Filter by location'),
    status: str | None = Query(
        None,
        description='Filter by meta_data.equipment.equipment_status '
        '(AVAILABLE / DEPLOYED / MAINTENANCE / OUT_OF_USE / RETIRED)',
    ),
    checked_out: bool = Query(
        False,
        description='Only assets with an open EquipmentAssignment (source of '
        'truth for "checked out")',
    ),
    hide_retired: bool = Query(
        False,
        description='Leave out retired assets nobody holds - the fleet the '
        'dashboard counts',
    ),
    attention: AttentionFilter | None = Query(
        None,
        description='Only the assets the dashboard counts as needing attention '
        'for this reason',
    ),
    sort: Literal['name', 'created_at', 'purchase_price', 'warranty_until', 'location']
    | None = Query(None, description='Sort key for the asset list'),
    sort_dir: Literal['asc', 'desc'] = Query('desc', description='Sort direction'),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> EquipmentAssetListResponse:
    """Paginated equipment asset list with status / checked-out filters."""
    items, total, assigned = await list_equipment_assets_async(
        db,
        org_id,
        search=search,
        category_id=category_id,
        storage_id=location_id,
        status=status,
        checked_out=checked_out,
        hide_retired=hide_retired,
        item_ids=None
        if attention is None
        else await attention_asset_ids(db, org_id, attention),
        sort=sort,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    payload: list[EquipmentAssetItem] = []
    for item in items:
        dto = EquipmentAssetItem.model_validate(item)
        if is_gone(item.quantity):
            dto.gone = await departure_async(db, org_id, item.id)
        holder = assigned.get(item.id)
        if holder is not None:
            dto.holder_name = holder.name
            dto.holder_kind = holder.kind
            if holder.place_id is not None:
                # While the asset is checked out to a place, that place is the
                # location reported; its own location stays its home, where
                # the return puts it.
                dto.location_id = holder.place_id
                dto.location_name = holder.name
        payload.append(dto)
    return EquipmentAssetListResponse.from_slice(
        items=payload,
        offset=offset,
        limit=limit,
        total=total,
    )


@router.get('/assets/{item_id}/departure', response_model=EquipmentDeparture | None)
async def get_asset_departure(
    item_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> EquipmentDeparture | None:
    """What took the asset when it has no stock left, else null."""
    item = await get_asset_async(db, org_id, item_id, include_archived=True)
    if item is None:
        raise NotFoundException('item')
    if not is_gone(item.quantity):
        return None
    return await departure_async(db, org_id, item_id)


@router.get(
    '/assets/{item_id}/timeline',
    response_model=AssetTimelineResponse,
)
async def get_asset_timeline(
    item_id: UUID,
    limit: int = Query(200, ge=1, le=500, description='Max entries per source'),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> AssetTimelineResponse:
    """The asset's whole timeline in one read.

    Status changes come only from the asset's history; handover and maintenance
    records add the details only they carry.
    """
    return await get_asset_timeline_async(db, org_id, item_id, limit=limit)
