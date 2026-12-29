"""Example Widgets — a link to one widget that opens without an account.

``PublicLinks`` keeps the link: the token, one active link per widget, replacing
it and switching it off. The module says which record a link may be made for and
what a stranger reads of it.

``make new-module`` leaves this file out: a new module starts with no route a
stranger can call.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.module_sdk import (
    NotFoundException,
    PublicLinks,
    PublicLinkState,
    PublicLinkVisit,
    PublicPageOwner,
    get_async_db,
    get_current_lang,
    get_current_user_context,
    limiter,
    public_page_owner,
    require_org,
    unknown_public_link,
)

from .models import Widget
from .service import get_widget

LINKS = PublicLinks('example_widgets', page='/public/example-widgets')

#: Mounted under ``/public/example-widgets/``: no session in front of it.
router_public = APIRouter(tags=['Example Widgets (Public)'])
#: The signed-in half, included into the module's router in ``module.py``, so
#: it stands behind the module switch and the read and write permissions.
router_link = APIRouter()


class PublicWidgetSchema(BaseModel):
    """What a stranger holding the link reads: these fields and no others."""

    name: str
    quantity: int
    owner: PublicPageOwner


@router_public.get('/widget', response_model=PublicWidgetSchema)
@limiter.limit('30/minute')
async def get_public_widget(
    request: Request,
    visit: PublicLinkVisit = Depends(LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PublicWidgetSchema:
    widget = await get_widget(db, visit.organization_id, visit.record_id)
    if widget is None:
        raise unknown_public_link()
    return PublicWidgetSchema(
        name=widget.name,
        quantity=widget.quantity,
        owner=await public_page_owner(db, visit.organization_id),
    )


async def _own_widget(
    widget_id: UUID,
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> Widget:
    """Core cannot tell whose record an id is, so the module looks first."""
    widget = await get_widget(db, org_id, widget_id)
    if widget is None:
        raise NotFoundException('widget', get_current_lang())
    return widget


@router_link.get('/{widget_id}/public-link', response_model=PublicLinkState)
async def read_public_link(
    widget: Widget = Depends(_own_widget),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PublicLinkState:
    return await LINKS.read_async(db, org_id, widget.id)


@router_link.post('/{widget_id}/public-link', response_model=PublicLinkState)
async def issue_public_link(
    widget: Widget = Depends(_own_widget),
    user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PublicLinkState:
    return await LINKS.issue_async(
        db, org_id, widget.id, user_id=user.id, name=widget.name
    )


@router_link.post('/{widget_id}/public-link/replace', response_model=PublicLinkState)
async def replace_public_link(
    widget: Widget = Depends(_own_widget),
    user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PublicLinkState:
    return await LINKS.replace_async(
        db, org_id, widget.id, user_id=user.id, name=widget.name
    )


@router_link.delete('/{widget_id}/public-link', response_model=PublicLinkState)
async def switch_off_public_link(
    widget: Widget = Depends(_own_widget),
    user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PublicLinkState:
    return await LINKS.switch_off_async(
        db, org_id, widget.id, user_id=user.id, name=widget.name
    )
