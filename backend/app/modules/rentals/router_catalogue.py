"""The customer page's settings and link, and the requests sent through it.

Included into the module's router, so every route here stands behind the module
switch and the read and write permissions; the page's settings ask for
``rentals:manage`` as well.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.module_sdk import (
    PaginatedResponse,
    PublicLinkState,
    get_async_db,
    get_current_user_context,
    public_page_owner,
    require_org,
    require_permission,
)

from . import _catalogue, _requests
from .schemas_catalogue import (
    CatalogueRowsUpdate,
    CatalogueSettings,
    CatalogueThings,
    RentalRequestAnswer,
    RentalRequestDetail,
    RentalRequestSchema,
)

router_catalogue = APIRouter()


@router_catalogue.get('/catalogue/settings', response_model=CatalogueSettings)
async def get_catalogue_settings_endpoint(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> CatalogueSettings:
    return await _catalogue.settings_of(db, org_id)


@router_catalogue.put(
    '/catalogue/settings',
    response_model=CatalogueSettings,
    dependencies=[require_permission('rentals:manage')],
)
async def set_catalogue_settings_endpoint(
    data: CatalogueSettings,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> CatalogueSettings:
    return await _catalogue.set_settings(db, org_id, data, current_user.id)


@router_catalogue.get('/catalogue/things', response_model=CatalogueThings)
async def list_catalogue_things_endpoint(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> CatalogueThings:
    return await _catalogue.things(db, org_id)


@router_catalogue.put('/catalogue/things', response_model=CatalogueThings)
async def update_catalogue_things_endpoint(
    data: CatalogueRowsUpdate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> CatalogueThings:
    return await _catalogue.update_things(db, org_id, data, current_user.id)


@router_catalogue.get('/catalogue/public-link', response_model=PublicLinkState)
async def read_catalogue_link_endpoint(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PublicLinkState:
    return await _catalogue.link_state(db, org_id)


@router_catalogue.post('/catalogue/public-link', response_model=PublicLinkState)
async def issue_catalogue_link_endpoint(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PublicLinkState:
    return await _catalogue.CATALOGUE_LINKS.issue_async(
        db,
        org_id,
        org_id,
        user_id=current_user.id,
        name=(await public_page_owner(db, org_id)).name,
    )


@router_catalogue.post('/catalogue/public-link/replace', response_model=PublicLinkState)
async def replace_catalogue_link_endpoint(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PublicLinkState:
    return await _catalogue.CATALOGUE_LINKS.replace_async(
        db,
        org_id,
        org_id,
        user_id=current_user.id,
        name=(await public_page_owner(db, org_id)).name,
    )


@router_catalogue.delete('/catalogue/public-link', response_model=PublicLinkState)
async def switch_off_catalogue_link_endpoint(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PublicLinkState:
    return await _catalogue.CATALOGUE_LINKS.switch_off_async(
        db,
        org_id,
        org_id,
        user_id=current_user.id,
        name=(await public_page_owner(db, org_id)).name,
    )


@router_catalogue.get(
    '/requests', response_model=PaginatedResponse[RentalRequestSchema]
)
async def list_requests_endpoint(
    closed: bool = Query(False),
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PaginatedResponse[RentalRequestSchema]:
    return await _requests.list_requests(
        db, org_id, closed=closed, limit=limit, offset=offset
    )


@router_catalogue.get('/requests/{request_id}', response_model=RentalRequestDetail)
async def get_request_endpoint(
    request_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RentalRequestDetail:
    return await _requests.get_request(db, org_id, request_id)


@router_catalogue.get(
    '/requests/{request_id}/answer', response_model=RentalRequestAnswer
)
async def get_request_answer_endpoint(
    request_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RentalRequestAnswer:
    return await _requests.answer(db, org_id, request_id)


@router_catalogue.post(
    '/requests/{request_id}/decline', response_model=RentalRequestAnswer
)
async def decline_request_endpoint(
    request_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RentalRequestAnswer:
    return await _requests.decline(db, org_id, request_id, current_user)


@router_catalogue.delete(
    '/requests/{request_id}', status_code=status.HTTP_204_NO_CONTENT
)
async def delete_request_endpoint(
    request_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    await _requests.remove(db, org_id, request_id, current_user)
