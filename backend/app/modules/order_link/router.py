"""The seller's screens: customers' links and the module's settings.

The orders themselves are Sales': reading and confirming them answers to its
permissions, on its screens.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.module_sdk import (
    PaginatedResponse,
    get_async_db,
    get_current_lang,
    get_current_user_context,
    require_module,
    require_org,
    require_permission,
)

from . import _links, _settings
from .schemas import (
    IssueLink,
    LinkAddress,
    LinkRow,
    LinkState,
    OrderLinkSettings,
    OrderLinkSettingsOut,
    PartnerLink,
)

router = APIRouter(
    dependencies=[
        Depends(require_module('order_link')),
        require_permission('order_link:manage'),
    ]
)


@router.get('/links', response_model=PaginatedResponse[LinkRow])
async def list_links(
    search: str | None = Query(None, max_length=100),
    state: LinkState | None = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PaginatedResponse[LinkRow]:
    rows = await _links.list_links(db, org_id, search=search, state=state)
    return PaginatedResponse[LinkRow].from_full_list(rows, offset=skip, limit=limit)


@router.get('/partners/{partner_id}/link', response_model=PartnerLink)
async def read_partner_link(
    partner_id: UUID,
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PartnerLink:
    return await _links.partner_link(db, org_id, partner_id)


@router.post('/partners/{partner_id}/link', response_model=LinkAddress, status_code=201)
async def issue_link(
    partner_id: UUID,
    data: IssueLink,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> LinkAddress:
    url = await _links.issue(
        db,
        org_id,
        current_user.id,
        partner_id,
        send=data.send,
        lang=get_current_lang(),
    )
    return LinkAddress(url=url)


@router.post('/partners/{partner_id}/link/copy', response_model=LinkAddress)
async def copy_link(
    partner_id: UUID,
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> LinkAddress:
    return LinkAddress(url=await _links.address_of(db, org_id, partner_id))


@router.post('/partners/{partner_id}/link/send', status_code=204)
async def send_link(
    partner_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> Response:
    await _links.send(db, org_id, current_user.id, partner_id, get_current_lang())
    return Response(status_code=204)


@router.delete('/partners/{partner_id}/link', status_code=204)
async def switch_link_off(
    partner_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> Response:
    await _links.switch_off(db, org_id, current_user.id, partner_id)
    return Response(status_code=204)


@router.get('/settings', response_model=OrderLinkSettingsOut)
async def read_settings(
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> OrderLinkSettingsOut:
    return await _settings.settings_out(db, org_id)


@router.put('/settings', response_model=OrderLinkSettingsOut)
async def save_settings(
    data: OrderLinkSettings,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> OrderLinkSettingsOut:
    return await _settings.save_settings(
        db, org_id, data, get_current_lang(), current_user
    )
