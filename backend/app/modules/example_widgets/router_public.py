"""Example Widgets — a link to one widget that opens without an account.

What a login-free endpoint owes, demonstrated: a token that names one record,
the organization read from that token, "not found" for everything else (a
forged token, a deleted widget, the module switched off) and a rate limit of
its own.

The token is the organization's and the widget's id, sealed to this module by
``core_api.secrets``: it cannot be forged or turned at another record, and it
needs no column. Deleting the widget ends the link. A link that has to be
replaced or to expire needs a stored token (``secrets.token_urlsafe``).

``make new-module`` leaves this file out: a new module starts with no route a
stranger can call.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    NotFoundException,
    get_async_db,
    get_current_lang,
    limiter,
    require_org,
)
from app.core.public_api import core_api

from .models import Widget
from .service import get_widget

#: What ``encrypt_for_module`` puts in front of a sealed value; the link
#: carries the rest.
_SEAL = 'enc:mod1:'

#: Mounted under ``/public/example-widgets/``: no session in front of it.
router_public = APIRouter(tags=['Example Widgets (Public)'])
#: The signed-in half, included into the module's router in ``module.py``, so
#: it stands behind the module switch and the write permission.
router_link = APIRouter()


class PublicWidgetSchema(BaseModel):
    """What a stranger holding the link reads: these fields and no others."""

    model_config = ConfigDict(from_attributes=True)

    name: str
    quantity: int


class PublicLinkSchema(BaseModel):
    url: str


async def _widget_behind(db: AsyncSession, token: str) -> Widget | None:
    try:
        sealed = core_api.secrets.decrypt_for_module(
            'example_widgets', f'{_SEAL}{token}'
        )
    except PermissionError:
        return None
    organization_id, widget_id = (UUID(part) for part in sealed.split('/'))
    if not await core_api.organizations.is_module_enabled_async(
        db, organization_id, 'example_widgets'
    ):
        return None
    return await get_widget(db, organization_id, widget_id)


@router_public.get('/{token}', response_model=PublicWidgetSchema)
@limiter.limit('30/minute')
async def get_public_widget(
    token: str,
    request: Request,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PublicWidgetSchema:
    widget = await _widget_behind(db, token)
    if widget is None:
        raise NotFoundException('widget', get_current_lang())
    return PublicWidgetSchema.model_validate(widget)


@router_link.post('/{widget_id}/public-link', response_model=PublicLinkSchema)
async def create_public_link(
    widget_id: UUID,
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PublicLinkSchema:
    widget = await get_widget(db, org_id, widget_id)
    if widget is None:
        raise NotFoundException('widget', get_current_lang())
    sealed = core_api.secrets.encrypt_for_module(
        'example_widgets', f'{org_id}/{widget.id}'
    )
    return PublicLinkSchema(
        url=f'{core_api.settings.public_address()}'
        f'/public/example-widgets/{sealed.removeprefix(_SEAL)}'
    )
