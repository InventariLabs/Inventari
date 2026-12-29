"""Example Widgets — a link to one widget that opens without an account.

``PublicLinks`` keeps the link: the token, one active link per widget, replacing
it and switching it off. The module says which record a link may be made for and
what a stranger reads of it. The stranger's page shows the widget's picture at a
signed address, and names the organization with its logo and address.

``make new-module`` leaves this file out: a new module starts with no route a
stranger can call.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, File, Request, UploadFile, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.module_sdk import (
    AppException,
    FileSignatureMismatchError,
    FileTooLargeError,
    FileTypeNotAllowedError,
    NotFoundException,
    PublicLinks,
    PublicLinkState,
    PublicLinkVisit,
    PublicPageOwner,
    get_async_db,
    get_current_lang,
    get_current_user_context,
    limiter,
    require_org,
    unknown_public_link,
)

from ._picture import PICTURE_POLICY, save_picture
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
    picture_url: str | None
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
        picture_url=visit.picture_url(widget.picture),
        owner=await visit.page_owner(db),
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


@router_link.put('/{widget_id}/picture', status_code=status.HTTP_204_NO_CONTENT)
async def set_widget_picture(
    picture: UploadFile = File(...),
    widget: Widget = Depends(_own_widget),
    user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    # Read one byte past the limit, so the policy can tell and nothing bigger is kept.
    content = await picture.read(PICTURE_POLICY.max_bytes + 1)
    try:
        await save_picture(
            db, org_id, widget, content, picture.content_type or '', user_id=user.id
        )
    except FileTooLargeError as exc:
        raise AppException(
            status_code=413, code='FILE_TOO_LARGE', message=str(exc)
        ) from exc
    except FileSignatureMismatchError as exc:
        raise AppException(
            status_code=400, code='FILE_SIGNATURE_MISMATCH', message=str(exc)
        ) from exc
    except FileTypeNotAllowedError as exc:
        raise AppException(
            status_code=415, code='FILE_TYPE_NOT_ALLOWED', message=str(exc)
        ) from exc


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
