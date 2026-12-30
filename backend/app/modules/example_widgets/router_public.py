"""Example Widgets — a page of one widget that opens without an account.

``PublicLinks`` keeps the link: the token, one active link per widget, replacing
it and switching it off. The module says which record a link may be made for and
what a stranger reads of it. The stranger's page shows the widget's picture at a
signed address, and names the organization with its logo and address.

The same page takes requests ("I will bring three"), which ``PublicRequests``
keeps: the module decides how long one counts and when its name is deleted.

``make new-module`` leaves this file out: a new module starts with no route a
stranger can call.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, File, Request, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, UserContextDTO
from app.core.module_sdk import (
    AppException,
    FileSignatureMismatchError,
    FileTooLargeError,
    FileTypeNotAllowedError,
    NotFoundException,
    PaginatedResponse,
    PublicLinks,
    PublicLinkState,
    PublicLinkVisit,
    PublicPageOwner,
    PublicRequests,
    get_async_db,
    get_current_lang,
    get_current_user_context,
    limiter,
    require_org,
    unknown_public_link,
)
from app.core.public_api import core_api

from ._picture import PICTURE_POLICY, save_picture
from .models import Widget
from .service import _JOURNAL_TARGET, get_widget

LINKS = PublicLinks('example_widgets', page='/public/example-widgets')
REQUESTS = PublicRequests('example_widgets')
#: How long a request counts, and how long its name is kept.
_COUNTS_FOR = timedelta(days=7)
_KEPT_FOR = timedelta(days=30)
#: The most secrets one browser asks about at once.
_SECRETS_MAX = 20

#: Mounted under ``/public/example-widgets/``: no session in front of it.
router_public = APIRouter(tags=['Example Widgets (Public)'])
#: The signed-in half, included into the module's router in ``module.py``, so
#: it stands behind the module switch and the read and write permissions.
router_link = APIRouter()

#: The secret a visitor's browser makes, in a body so that no log of addresses
#: holds it.
Secret = Annotated[str, Field(min_length=32, max_length=128)]


class PublicWidgetSchema(BaseModel):
    """What a stranger holding the link reads: these fields and no others."""

    name: str
    quantity: int
    picture_url: str | None
    owner: PublicPageOwner


class WidgetRequestSend(BaseModel):
    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]
    quantity: int = Field(ge=1, le=1000)
    secret: Secret


class WidgetRequestSecret(BaseModel):
    secret: Secret


class WidgetRequestSecrets(BaseModel):
    secrets: list[Secret] = Field(max_length=_SECRETS_MAX)


class WidgetRequestSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    asked: Decimal
    quantity: Decimal
    expires_at: datetime


class WidgetRequestsSchema(BaseModel):
    """The requests that still count, and what they ask together."""

    requests: list[WidgetRequestSchema]
    total: Decimal


class WidgetArrival(BaseModel):
    quantity: int = Field(ge=1)


class WidgetRequestsKept(BaseModel):
    days: int = Field(ge=0, le=365)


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


async def _visited_widget(
    visit: PublicLinkVisit = Depends(LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Widget:
    widget = await get_widget(db, visit.organization_id, visit.record_id)
    if widget is None:
        raise unknown_public_link()
    return widget


async def _journal_requests(
    db: AsyncSession, widget: Widget, user_id: UUID | None = None
) -> None:
    """Names the widget and never who asked: a name lives in its request only."""
    await core_api.audit_log.log_action_async(
        db,
        organization_id=widget.organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=_JOURNAL_TARGET,
        target_id=widget.id,
        snapshot={'name': widget.name},
    )


@router_public.post('/widget/requests', response_model=WidgetRequestSchema | None)
@limiter.limit('10/minute')
async def send_widget_request(
    request: Request,
    data: WidgetRequestSend,
    widget: Widget = Depends(_visited_widget),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> WidgetRequestSchema | None:
    """Null where the widget holds as many open requests as it takes."""
    now = datetime.now(UTC)
    sent = await REQUESTS.add_async(
        db,
        widget.organization_id,
        widget.id,
        # A module with several things on one record names the one asked for.
        item_id=widget.id,
        name=data.name,
        quantity=Decimal(data.quantity),
        secret=data.secret,
        expires_at=now + _COUNTS_FOR,
        delete_after=(now + _KEPT_FOR).date(),
    )
    if sent is None:
        return None
    await _journal_requests(db, widget)
    return WidgetRequestSchema.model_validate(sent)


@router_public.post(
    '/widget/requests/mine', response_model=PaginatedResponse[WidgetRequestSchema]
)
@limiter.limit('30/minute')
async def find_my_widget_requests(
    request: Request,
    data: WidgetRequestSecrets,
    widget: Widget = Depends(_visited_widget),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PaginatedResponse[WidgetRequestSchema]:
    found = await REQUESTS.find_async(
        db, widget.organization_id, widget.id, data.secrets
    )
    return PaginatedResponse[WidgetRequestSchema].from_full_list(
        [WidgetRequestSchema.model_validate(one) for one in found.values()],
        offset=0,
        limit=_SECRETS_MAX,
    )


@router_public.post('/widget/requests/withdraw', status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit('10/minute')
async def withdraw_widget_request(
    request: Request,
    data: WidgetRequestSecret,
    widget: Widget = Depends(_visited_widget),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> None:
    if await REQUESTS.withdraw_async(
        db, widget.organization_id, widget.id, data.secret
    ):
        await _journal_requests(db, widget)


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


@router_link.get('/{widget_id}/requests', response_model=WidgetRequestsSchema)
async def list_widget_requests(
    widget: Widget = Depends(_own_widget),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> WidgetRequestsSchema:
    counting = await REQUESTS.open_async(db, org_id, widget.id)
    # ``totals_async`` sums many records at once, for a list of them.
    totals = await REQUESTS.totals_async(db, org_id, [widget.id])
    return WidgetRequestsSchema(
        requests=[WidgetRequestSchema.model_validate(one) for one in counting],
        total=totals.get(widget.id, {}).get(widget.id, Decimal(0)),
    )


@router_link.delete(
    '/{widget_id}/requests/{request_id}', status_code=status.HTTP_204_NO_CONTENT
)
async def remove_widget_request(
    request_id: UUID,
    widget: Widget = Depends(_own_widget),
    user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    if await REQUESTS.remove_async(db, org_id, widget.id, request_id):
        await _journal_requests(db, widget, user.id)


@router_link.post(
    '/{widget_id}/requests/arrived', status_code=status.HTTP_204_NO_CONTENT
)
async def take_arrived_off_widget_requests(
    data: WidgetArrival,
    widget: Widget = Depends(_own_widget),
    user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    await REQUESTS.lower_async(db, org_id, widget.id, widget.id, Decimal(data.quantity))
    await _journal_requests(db, widget, user.id)


@router_link.put('/{widget_id}/requests/kept', status_code=status.HTTP_204_NO_CONTENT)
async def keep_widget_requests(
    data: WidgetRequestsKept,
    widget: Widget = Depends(_own_widget),
    user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    """Move the day after which the widget's requests are deleted."""
    today = datetime.now(UTC).date()
    await REQUESTS.keep_until_async(
        db, org_id, widget.id, today + timedelta(days=data.days)
    )
    await _journal_requests(db, widget, user.id)


@router_link.delete('/{widget_id}/requests', status_code=status.HTTP_204_NO_CONTENT)
async def drop_widget_requests(
    widget: Widget = Depends(_own_widget),
    user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    """The thing asked for is gone, and every request for it with it."""
    await REQUESTS.move_item_async(db, org_id, widget.id, widget.id, into=None)
    await _journal_requests(db, widget, user.id)
