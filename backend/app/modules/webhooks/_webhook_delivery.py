import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_retry import mark_external_effect
from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.ssrf_guard import WebhookUrlRejectedError
from app.modules.webhooks.models import WebhookEndpoint
from app.modules.webhooks.signing import compute_signature
from app.modules.webhooks.ssrf_guard import validate_webhook_url

from ._webhook_constants import (
    _RESPONSE_BODY_MAX_BYTES,
    DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
    decrypt_secret,
)

logger = get_logger(__name__)

#: The delivery result when the endpoint's signing secret cannot be read. (Not named
#: ``..._SECRET``: ruff takes such a constant for a hardcoded credential.)
_UNREADABLE_SIGNING_VALUE = (
    'The signing secret cannot be read — it was written under a different '
    'key (a rotation) or edited in the table. Re-enter it in the endpoint '
    'settings; the delivery is refused rather than sent unsigned.'
)

#: The causes a failed delivery can carry without the target answering. The stored
#: sentence is English; the API reports a code beside it, so the screen can say it in
#: the reader's language. ``schemas.failure_cause`` recognises each sentence by these
#: constants, which the sentence builders use too.
_TIMEOUT_PREFIX = 'Timeout after '
_CONNECT_FAILED_PREFIX = 'Could not connect to '
_TLS_REFUSED_INFIX = ' was refused over TLS'
_CONNECTION_BROKEN_INFIX = ' broke before the receiver answered'
_CONNECTION_PREFIX = 'The connection to '


def _url_refusal_sentence(exc: ValueError) -> str:
    if isinstance(exc, WebhookUrlRejectedError | ServiceRejectionError):
        return exc.sentence('en')
    return str(exc)


async def _attempt_delivery(
    webhook: WebhookEndpoint,
    payload_bytes: bytes,
    outbound: dict[str, Any],
    *,
    delivery_id: str,
) -> tuple[bool, int | None, str | None, str | None]:
    # One id per delivery (event × endpoint), NOT per attempt: a receiver that dedups by
    # X-Inventari-Delivery drops a retry instead of applying the same change twice.
    headers = {
        'Content-Type': 'application/json',
        # A compressed answer would expand in memory before any limit saw it.
        'Accept-Encoding': 'identity',
        'User-Agent': 'Inventari-Webhooks/1.0',
        'X-Inventari-Event': outbound['event'],
        'X-Inventari-Delivery': delivery_id,
    }

    if webhook.secret:
        try:
            plain_secret = decrypt_secret(webhook.secret)
        except (ValueError, TypeError, PermissionError):
            # PermissionError: the stored value is bound to another name, or was edited
            # in the table. ValueError/TypeError: the text cannot be parsed at all.
            plain_secret = ''
        if not plain_secret:
            # Refused, not sent unsigned: the value was stored to sign with. A signature
            # made with an empty string reads as valid, and an unsigned payload looks
            # like a channel that never had a secret. The reason travels in the result,
            # and the breaker counts the failure.
            logger.warning(
                'Webhook %s: the signing secret cannot be read — refusing to '
                'deliver rather than sending it unsigned',
                webhook.id,
            )
            return False, None, None, _UNREADABLE_SIGNING_VALUE
        headers['X-Inventari-Signature-256'] = compute_signature(
            payload_bytes, plain_secret
        )

    try:
        from app.config import settings as app_settings

        allow_private = getattr(app_settings, 'WEBHOOKS_ALLOW_PRIVATE_NETWORKS', False)
        # Connect to the address that was verified: a second DNS resolution by httpx
        # could answer another one (TOCTOU DNS rebinding).
        pinned_ip = validate_webhook_url(str(webhook.url), allow_private=allow_private)
    except ValueError as exc:
        return False, None, None, _url_refusal_sentence(exc)

    try:
        from urllib.parse import urlparse

        parsed = urlparse(str(webhook.url))
        hostname = parsed.hostname or ''
        port = parsed.port
        # The URL carries the pinned IP. The hostname travels in the Host header and the
        # httpx `extensions`, so TLS SNI, certificate validation and virtual-host
        # routing still work.
        port_suffix = f':{port}' if port else ''
        # An IPv6 literal needs brackets, or the address is parsed as host:port.
        host_part = f'[{pinned_ip}]' if ':' in pinned_ip else pinned_ip
        target_url = f'{parsed.scheme}://{host_part}{port_suffix}{parsed.path}'
        if parsed.query:
            target_url += f'?{parsed.query}'
        headers['Host'] = hostname
        # The host httpx uses for TLS SNI and Host normalisation, as the URL has the IP.
        request_extensions = {
            'sni_hostname': hostname,
            'target_hostname': hostname,
        }

        # Once the POST has left the process, the request that caused it must not be
        # retried on a database conflict (db_retry). Deliveries normally run after the
        # commit; the mark covers any path that does not.
        mark_external_effect('webhook:delivery')
        # httpx times each read, so a dripped answer never trips it: the second
        # limit is on the attempt as a whole.
        async with (
            asyncio.timeout(webhook.timeout_seconds),
            httpx.AsyncClient(timeout=webhook.timeout_seconds) as client,
            client.stream(
                method=webhook.http_method,
                url=target_url,
                content=payload_bytes,
                headers=headers,
                extensions=request_extensions,
            ) as response,
        ):
            status_code = response.status_code
            body = await _read_the_start(response)

        is_success = 200 <= status_code < 300
        return (
            is_success,
            status_code,
            body if is_success else None,
            None if is_success else body,
        )

    except (httpx.TimeoutException, TimeoutError):
        return False, None, None, f'{_TIMEOUT_PREFIX}{webhook.timeout_seconds}s'
    except httpx.RequestError as exc:
        logger.info('Webhook %s: the request failed: %r', webhook.id, exc)
        return False, None, None, _request_failure_sentence(exc, webhook)


async def _read_the_start(response: httpx.Response) -> str:
    """The first bytes of the answer, for the delivery log; the rest stays unread."""
    start = bytearray()
    async for chunk in response.aiter_raw():
        start += chunk[: _RESPONSE_BODY_MAX_BYTES - len(start)]
        if len(start) >= _RESPONSE_BODY_MAX_BYTES:
            break
    # The log's text column takes no NUL.
    return start.decode('utf-8', errors='replace').replace('\x00', '')


def _request_failure_sentence(exc: httpx.RequestError, webhook: WebhookEndpoint) -> str:
    """Say what went wrong in words for the administrator, not the library's.

    httpx reports a refused or unreachable connection as "All connection attempts
    failed", which names neither the address nor what to check.
    """
    from urllib.parse import urlparse

    parsed = urlparse(str(webhook.url))
    target = parsed.netloc or str(webhook.url)
    if isinstance(exc, httpx.ConnectError):
        if 'certificate' in str(exc).lower() or 'ssl' in str(exc).lower():
            return (
                f'{_CONNECTION_PREFIX}{target}{_TLS_REFUSED_INFIX}: the '
                "receiver's certificate could not be verified."
            )
        return (
            f'{_CONNECT_FAILED_PREFIX}{target}. The address may be wrong, a '
            'firewall may be blocking it, or the receiver may be down.'
        )
    return (
        f'{_CONNECTION_PREFIX}{target}{_CONNECTION_BROKEN_INFIX} '
        f'({type(exc).__name__}).'
    )


def _calc_next_retry(attempt: int, webhook: WebhookEndpoint) -> datetime:
    # Add jitter to prevent thundering herd on receiver recovery
    import random

    base = webhook.retry_backoff_seconds * (2 ** (attempt - 1))
    jitter = random.uniform(0, base * 0.25)
    backoff = min(base + jitter, 3600)
    return datetime.now(UTC) + timedelta(seconds=backoff)


async def _breaker_threshold_async(db: AsyncSession, organization_id: UUID) -> int:
    """Read the organization's breaker threshold once, before any probing.

    It is passed down to the tally as an argument: a query beside the counter would run
    on the session that concurrent deliveries share, and two coroutines on one session
    break each other's delivery.
    """
    from app.core.public_api import core_api

    persisted = await core_api.settings.get_async(
        db, organization_id, 'webhooks', 'circuit_breaker_threshold'
    )
    if isinstance(persisted, int):
        return persisted
    return DEFAULT_CIRCUIT_BREAKER_THRESHOLD


async def _update_stats_after_delivery(
    db: AsyncSession,
    webhook: WebhookEndpoint,
    is_success: bool,
    status_code: int | None,
    threshold: int,
) -> None:
    """Fold one delivery outcome into the endpoint's breaker tally.

    The threshold is a required argument (see ``_breaker_threshold_async``), so no
    caller can apply another policy by omitting it, and the tally makes no query. Every
    attempt counts: a failed retry joins the same consecutive tally as a failed first
    delivery.
    """

    webhook.last_triggered_at = datetime.now(UTC)
    webhook.last_status_code = status_code

    # A channel the breaker cut off stays off, with the tally that tripped it, until
    # somebody turns it back on, which clears the mark. A test ping still reaches it:
    # passing is not that decision, and failing is not a new cut-off to count, journal
    # and announce.
    if webhook.auto_disabled_at is not None:
        return

    if is_success:
        webhook.consecutive_failures = 0
    else:
        webhook.consecutive_failures = (webhook.consecutive_failures or 0) + 1

        if webhook.consecutive_failures >= threshold:
            webhook.is_active = False
            webhook.auto_disabled_at = datetime.now(UTC)
            logger.warning(
                'Webhook "%s" (id=%s) auto-disabled after %d consecutive failures.',
                webhook.name,
                webhook.id,
                webhook.consecutive_failures,
            )
            try:
                await _log_circuit_breaker(db, webhook)
            except Exception:  # best-effort secondary action
                logger.exception('Failed to journal the circuit-breaker cut-off')
            try:
                await _notify_circuit_breaker(db, webhook)
            except Exception:  # best-effort secondary action
                logger.exception('Failed to send circuit-breaker notification')


async def _log_circuit_breaker(db: AsyncSession, webhook: WebhookEndpoint) -> None:
    """Record the cut-off as an act of the system, not of a person.

    Without the entry, a channel that went quiet by itself and one somebody turned off
    would look the same.
    """
    from app.core.contracts import AuditAction, AuditTargetType
    from app.core.public_api import core_api

    await core_api.audit_log.log_action_async(
        db,
        organization_id=webhook.organization_id,
        user_id=None,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.WEBHOOK_ENDPOINT,
        target_id=webhook.id,
        snapshot={'name': webhook.name, 'url': str(webhook.url)},
        reason='circuit_breaker',
        meta_data={
            # A null account alone reads as an unknown user; the actor says the system
            # did it, in the shape the API-key entries carry.
            'actor': {'type': 'system'},
            'consecutive_failures': webhook.consecutive_failures,
            'auto_disabled': True,
        },
    )


async def _notify_circuit_breaker(db: AsyncSession, webhook: WebhookEndpoint) -> None:
    try:
        from app.core.public_api import core_api

        from . import _notification_labels as _labels

        notifications = await core_api.notifications.notify_org_admins_async(
            db,
            webhook.organization_id,
            title=core_api.notifications.localize(
                _labels.AUTO_DISABLED_TITLE, name=webhook.name
            ),
            content=core_api.notifications.localize(
                _labels.AUTO_DISABLED_CONTENT,
                name=webhook.name,
                failures=webhook.consecutive_failures,
            ),
            notification_type='warning',
            # The address is fixed and the channel switched back on on this screen.
            link='/settings/webhooks',
        )
        await core_api.notifications.publish_async(db, notifications)
    except AttributeError:
        pass
