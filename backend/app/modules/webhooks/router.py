"""Webhooks module API endpoints."""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_admin_user
from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    UserContextDTO,
)
from app.core.cursor import decode_cursor, encode_cursor
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
)
from app.core.events import SystemEvent
from app.core.exceptions import AppException, refusal_code, refusal_text
from app.core.module_sdk import get_module_error_message
from app.core.modules import require_module
from app.core.public_api import core_api
from app.modules.webhooks.models import WebhookEndpoint
from app.modules.webhooks.schemas import (
    AvailableEventResponse,
    TestWebhookResponse,
    WebhookDeliveryResponse,
    WebhookEndpointCreate,
    WebhookEndpointResponse,
    WebhookEndpointUpdate,
    valid_event_types,
)
from app.modules.webhooks.ssrf_guard import (
    WebhookUrlRejectedError,
    validate_webhook_url,
)
from app.modules.webhooks.webhook_crud_service import (
    CLEAR_SECRET_SENTINEL,
)
from app.modules.webhooks.webhook_crud_service import (
    create_endpoint_async as svc_create_endpoint,
)
from app.modules.webhooks.webhook_crud_service import (
    delete_endpoint_async as svc_delete_endpoint,
)
from app.modules.webhooks.webhook_crud_service import (
    delivery_states_async as svc_delivery_states,
)
from app.modules.webhooks.webhook_crud_service import (
    get_webhook_or_404_async as svc_get_webhook_or_404,
)
from app.modules.webhooks.webhook_crud_service import (
    list_deliveries_async as svc_list_deliveries,
)
from app.modules.webhooks.webhook_crud_service import (
    list_endpoints_async as svc_list_endpoints,
)
from app.modules.webhooks.webhook_crud_service import (
    reactivate_endpoint_async as svc_reactivate_endpoint,
)
from app.modules.webhooks.webhook_crud_service import (
    to_response as svc_to_response,
)
from app.modules.webhooks.webhook_crud_service import (
    update_endpoint_async as svc_update_endpoint,
)
from app.modules.webhooks.webhook_service import (
    deliver_test_ping,
    encrypt_secret,
)
from app.schemas.pagination import CursorPaginatedResponse, PaginatedResponse

from ._webhook_delivery import _breaker_threshold_async

MASKED_VALUE = core_api.secrets.MASKED


# Guard for the whole module: the built-in admin level or any custom role holding
# admin:access.
#
# Mounted on the router so the reads are covered too, and an endpoint added later: a
# target URL is a credential at most receivers, since knowing it is enough to post there
# as this organization.
router = APIRouter(
    tags=['webhooks'],
    dependencies=[
        Depends(require_module('webhooks')),
        Depends(get_current_admin_user),
    ],
)


def _source_module(event_type: str) -> str | None:
    """The module that has to be on for *event_type* to fire, or ``None`` for core.

    The catalog marks the events of a disabled module rather than hiding them, so a
    webhook can be prepared before the module goes on.
    """
    return core_api.events.event_source_module(event_type)


_CORE_EVENT_NAMES = frozenset(event.value for event in SystemEvent)


def _describe(event_type: str) -> str:
    """What *event_type* is, in the reader's language.

    A module's event is described by that module's catalog, a core event by this one's;
    an event with neither reads as its name.
    """
    described = core_api.events.event_description(event_type)
    if described:
        return described
    if event_type in _CORE_EVENT_NAMES:
        key = f'event.{event_type}'
        text = get_module_error_message('webhooks', key)
        if text != key:
            return text
    return event_type


async def _module_availability_async(db: AsyncSession, org_id: UUID) -> dict[str, bool]:
    availability: dict[str, bool] = {}
    source_modules = {
        module for name in valid_event_types() if (module := _source_module(name))
    }
    for module_name in source_modules:
        availability[
            module_name
        ] = await core_api.organizations.is_module_enabled_async(
            db, org_id, module_name
        )
    return availability


def _fires_nothing(event_types: list[str], availability: dict[str, bool]) -> bool:
    """Whether an endpoint can never fire because its modules are all off.

    One core event, or one event of an enabled module, keeps it live.
    """
    if not event_types:
        return False
    for event_type in event_types:
        module = _source_module(event_type)
        if module is None or availability.get(module, True):
            return False
    return True


def _has_unknown_events(event_types: list[str]) -> bool:
    """Whether any subscribed name is missing from the catalogue.

    A stored row can name an event missing from the catalogue (``item.consumed``,
    ``item.discarded``). Nothing emits it, so the card must say so or the subscription
    would be dead while it reads as active.
    """
    allowed = valid_event_types()
    return any(event_type not in allowed for event_type in event_types)


def _validate_url_or_422(url: str) -> None:
    """Refuse an unsafe target in the reader's language, with the reason.

    The guard says *why* it refused: loopback, private range, a name that does not
    resolve, or one that resolves into a private range. The operator's switch for
    private networks is read here as well as at delivery, or a webhook to Home Assistant
    on the LAN could never be saved.
    """
    from app.config import settings as app_settings

    allow_private = getattr(app_settings, 'WEBHOOKS_ALLOW_PRIVATE_NETWORKS', False)
    try:
        validate_webhook_url(url, allow_private=allow_private)
    except WebhookUrlRejectedError as exc:
        raise _url_rejected(f'WEBHOOK_URL_{exc.reason.upper()}', str(exc)) from exc
    except ValueError as exc:
        # Malformed URL, a scheme other than http/https, or no host name; the guard's
        # refusal is already worded in the reader's language, and the code says which.
        raise _url_rejected(
            refusal_code(exc, 'WEBHOOK_URL_INVALID'), refusal_text(exc)
        ) from exc


def _url_rejected(code: str, message: str) -> AppException:
    """A 422 that says which field it is about, so the form can point at it."""
    return AppException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        code=code,
        message=message,
        field='url',
    )


@router.get(
    '/events',
    # list-envelope-exception: a vocabulary, the event types a subscription can name
    response_model=list[AvailableEventResponse],
)
async def list_available_events(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> list[AvailableEventResponse]:
    # The same set the create/update validators accept, so the UI offers every event the
    # API takes.
    org_id = require_org(current_user)
    availability = await _module_availability_async(db, org_id)

    return [
        AvailableEventResponse(
            event_type=name,
            description=_describe(name),
            source_module=_source_module(name),
            available=availability.get(_source_module(name) or '', True),
        )
        for name in sorted(valid_event_types())
    ]


async def _responses_async(
    db: AsyncSession, org_id: UUID, endpoints: list[WebhookEndpoint]
) -> list[WebhookEndpointResponse]:
    """The endpoints as responses, each with what its card says about it now.

    Whether an endpoint can fire follows the module switches, and how its deliveries
    stand follows its history, so both are computed per response, not stored.
    """
    availability = await _module_availability_async(db, org_id)
    states = await svc_delivery_states(db, org_id, endpoints)
    threshold = await _breaker_threshold_async(db, org_id)
    return [
        svc_to_response(
            endpoint,
            state=states[endpoint.id],
            disable_after_failures=threshold,
            events_all_module_disabled=_fires_nothing(
                endpoint.event_types or [], availability
            ),
            events_unknown=_has_unknown_events(endpoint.event_types or []),
        )
        for endpoint in endpoints
    ]


async def _flagged_response_async(
    db: AsyncSession, org_id: UUID, endpoint: WebhookEndpoint
) -> WebhookEndpointResponse:
    return (await _responses_async(db, org_id, [endpoint]))[0]


@router.get('/endpoints', response_model=PaginatedResponse[WebhookEndpointResponse])
async def list_endpoints(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PaginatedResponse[WebhookEndpointResponse]:
    org_id = require_org(current_user)
    endpoints = await svc_list_endpoints(org_id, db)
    responses = await _responses_async(db, org_id, endpoints)
    return PaginatedResponse.from_full_list(responses, offset=offset, limit=limit)


def _endpoint_snapshot(endpoint: WebhookEndpoint) -> dict[str, Any]:
    """What the journal keeps about an endpoint after the row is gone.

    Name, destination and subscribed events, never the signing secret; the delivery
    history is cascaded away with the endpoint.
    """
    snapshot: dict[str, Any] = {'name': endpoint.name, 'url': str(endpoint.url)}
    if endpoint.event_types is not None:
        snapshot['event_types'] = sorted(endpoint.event_types)
    return snapshot


def _journal_fields(endpoint: WebhookEndpoint) -> dict[str, Any]:
    """The fields an edit can move, read before the write and after it.

    A field missing here is missing from the journal. The secret is left out on purpose:
    the update entry says only whether there is one and that it changed.
    """
    return {
        'name': endpoint.name,
        'url': str(endpoint.url),
        'http_method': endpoint.http_method,
        'event_types': sorted(endpoint.event_types or []),
        'is_active': endpoint.is_active,
        'max_retries': endpoint.max_retries,
        'timeout_seconds': endpoint.timeout_seconds,
        'retry_backoff_seconds': endpoint.retry_backoff_seconds,
    }


# The journal's field names come from these two, the update payload and the endpoint
# row. The snapshot-key exporter reads this declaration, so a reader meets the words the
# settings screen uses.
AUDIT_PAYLOAD_SCHEMA = ('WebhookEndpointUpdate', 'WebhookEndpoint')


@router.post(
    '/endpoints',
    response_model=WebhookEndpointResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_endpoint(
    body: WebhookEndpointCreate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> WebhookEndpointResponse:
    org_id = require_org(current_user)

    url_str = str(body.url)
    _validate_url_or_422(url_str)

    encrypted_secret = encrypt_secret(body.secret) if body.secret else None

    endpoint = await svc_create_endpoint(
        db,
        organization_id=org_id,
        name=body.name,
        url=url_str,
        secret=encrypted_secret,
        http_method=body.http_method,
        event_types=body.event_types,
        max_retries=body.max_retries,
        retry_backoff_seconds=body.retry_backoff_seconds,
        timeout_seconds=body.timeout_seconds,
        is_active=body.is_active,
    )
    # Opening a channel that data leaves by is an administrative act.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=current_user.id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.WEBHOOK_ENDPOINT,
        target_id=endpoint.id,
        snapshot=_endpoint_snapshot(endpoint),
    )
    return await _flagged_response_async(db, org_id, endpoint)


@router.get('/endpoints/{webhook_id}', response_model=WebhookEndpointResponse)
async def get_endpoint(
    webhook_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> WebhookEndpointResponse:
    org_id = require_org(current_user)
    endpoint = await svc_get_webhook_or_404(webhook_id, org_id, db)
    return await _flagged_response_async(db, org_id, endpoint)


@router.put('/endpoints/{webhook_id}', response_model=WebhookEndpointResponse)
async def update_endpoint(
    webhook_id: UUID,
    body: WebhookEndpointUpdate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> WebhookEndpointResponse:
    org_id = require_org(current_user)
    endpoint = await svc_get_webhook_or_404(webhook_id, org_id, db)
    before = _journal_fields(endpoint)
    had_secret = endpoint.secret is not None

    url_val: str | None = None
    if body.url is not None:
        url_val = str(body.url)
        _validate_url_or_422(url_val)

    # The secret in an update: None, or MASKED_VALUE echoed back from a GET, leaves it
    # alone; "" or CLEAR_SECRET_SENTINEL clears it; any other string is encrypted and
    # replaces it.
    if body.secret is None or body.secret == MASKED_VALUE:
        secret_val: str | None = None  # None tells the service "no change"
    elif body.secret == '' or body.secret == CLEAR_SECRET_SENTINEL:
        secret_val = CLEAR_SECRET_SENTINEL
    else:
        secret_val = encrypt_secret(body.secret)

    updated = await svc_update_endpoint(
        db,
        endpoint,
        name=body.name,
        url=url_val,
        secret=secret_val,
        http_method=body.http_method,
        event_types=body.event_types,
        max_retries=body.max_retries,
        retry_backoff_seconds=body.retry_backoff_seconds,
        timeout_seconds=body.timeout_seconds,
        is_active=body.is_active,
    )
    # Only the fields that moved, before and after: an entry whose two sides agree would
    # read as a bare "Update" of a channel that may now carry more events.
    after = _journal_fields(updated)
    moved = [key for key in before if before[key] != after[key]]
    snapshot: dict[str, Any] = {
        'name': updated.name,
        'url': str(updated.url),
        'before': {key: before[key] for key in moved},
        'after': {key: after[key] for key in moved},
    }
    # The secret's value is never shown. Replacing one keeps its presence, so the fields
    # line says that it changed.
    secret_touched = body.secret is not None and body.secret != MASKED_VALUE
    if secret_touched:
        snapshot['fields'] = ['secret']
        has_secret = updated.secret is not None
        if had_secret != has_secret:
            snapshot['before']['secret'] = 'set' if had_secret else 'absent'
            snapshot['after']['secret'] = 'set' if has_secret else 'absent'
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=current_user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.WEBHOOK_ENDPOINT,
        target_id=updated.id,
        snapshot=snapshot,
    )
    return await _flagged_response_async(db, org_id, updated)


@router.delete('/endpoints/{webhook_id}', status_code=status.HTTP_204_NO_CONTENT)
async def delete_endpoint(
    webhook_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> None:
    org_id = require_org(current_user)
    endpoint = await svc_get_webhook_or_404(webhook_id, org_id, db)
    # Read before the delete: the name and the destination exist nowhere else.
    snapshot = _endpoint_snapshot(endpoint)
    endpoint_id = endpoint.id
    await svc_delete_endpoint(db, endpoint)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=current_user.id,
        action=AuditAction.HARD_DELETE,
        target_type=AuditTargetType.WEBHOOK_ENDPOINT,
        target_id=endpoint_id,
        snapshot=snapshot,
    )


@router.post('/endpoints/{webhook_id}/test', response_model=TestWebhookResponse)
async def test_endpoint(
    webhook_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> TestWebhookResponse:
    org_id = require_org(current_user)
    endpoint = await svc_get_webhook_or_404(webhook_id, org_id, db)

    is_success, status_code, error_message, delivery_id = await deliver_test_ping(
        db, endpoint, str(org_id)
    )
    return TestWebhookResponse(
        success=is_success,
        status_code=status_code,
        error=error_message,
        delivery_id=delivery_id,
    )


@router.post(
    '/endpoints/{webhook_id}/reactivate', response_model=WebhookEndpointResponse
)
async def reactivate_endpoint(
    webhook_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> WebhookEndpointResponse:
    org_id = require_org(current_user)
    endpoint = await svc_get_webhook_or_404(webhook_id, org_id, db)
    # Set when the breaker cut the channel off, cleared by any manual on/off decision.
    # Read before the reactivation, which clears it too.
    was_cut_by_breaker = endpoint.auto_disabled_at is not None
    reactivated = await svc_reactivate_endpoint(db, endpoint)
    # The breaker's cut-off is in the journal, so switching the channel back on must be
    # too. A channel somebody had turned off has a plain update.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=current_user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.WEBHOOK_ENDPOINT,
        target_id=reactivated.id,
        snapshot=_endpoint_snapshot(reactivated),
        meta_data=(
            {'reactivated_after_circuit_breaker': True} if was_cut_by_breaker else None
        ),
    )
    return await _flagged_response_async(db, org_id, reactivated)


@router.get(
    '/endpoints/{webhook_id}/deliveries',
    response_model=CursorPaginatedResponse[WebhookDeliveryResponse],
)
async def list_deliveries(
    webhook_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    limit: int = Query(50, ge=1, le=200),
    cursor: str | None = Query(
        None, description='Opaque cursor from previous response'
    ),
) -> CursorPaginatedResponse[WebhookDeliveryResponse]:
    # Payloads included, deliberately not filtered by the reader's module permissions: a
    # webhook administrator can point any subscribed event at a URL they control, so
    # hiding `document.completed` here would protect nothing. A filter would also hide
    # the history of a subscription made before its module was enabled, which is
    # allowed.
    org_id = require_org(current_user)
    await svc_get_webhook_or_404(webhook_id, org_id, db)

    cursor_ts = None
    if cursor:
        _, cursor_ts = decode_cursor(cursor)

    logs = await svc_list_deliveries(db, webhook_id, org_id, limit, cursor_ts=cursor_ts)
    return CursorPaginatedResponse.from_cursor_page(
        logs,
        limit,
        lambda last: encode_cursor(last.id, last.created_at),
        transform=WebhookDeliveryResponse.model_validate,
    )
