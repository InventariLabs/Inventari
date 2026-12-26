"""Retry worker for event handlers that failed on a stream delivery.

A handler that raises or outlasts its bound leaves an ``event_deliveries``
row. This runs each due row's handler again, never the event's other
subscribers, and marks it ``succeeded``, reschedules it with doubling backoff,
or after ``MAX_HANDLER_ATTEMPTS`` parks it as ``dead`` and warns the
organization's admins (superusers for an event of no organization).

A scheduled task like the outbox relay; rows are claimed with ``FOR UPDATE
SKIP LOCKED``, so two nodes never run one retry at once.
"""

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core._event_bus import (
    MAX_HANDLER_ATTEMPTS,
    EventBus,
    event_bus,
    retry_delay,
)
from app.core._event_types import EventPayload, TenantEventPayload
from app.core.contracts import NotificationDedupKey
from app.core.logging import get_logger
from app.i18n.service import SUPPORTED_LANGUAGES, get_error_message
from app.models.event_delivery import EventDelivery

logger = get_logger(__name__)

RETRY_BATCH_LIMIT = 50

#: One unread alert per handler per day, or a broken handler rings on every
#: event.
_ALERT_DEDUP_WINDOW = timedelta(days=1)

_DEAD_TITLE: dict[str, str] = {
    str(lang): get_error_message('event_delivery_dead_title', lang)
    for lang in SUPPORTED_LANGUAGES
}
_DEAD_CONTENT: dict[str, str] = {
    str(lang): get_error_message('event_delivery_dead_content', lang)
    for lang in SUPPORTED_LANGUAGES
}


def _payload_of(row: EventDelivery) -> EventPayload:
    """Rebuild the payload the way the stream consumer does."""
    if 'organization_id' in row.payload:
        return TenantEventPayload(**row.payload)
    return EventPayload(**row.payload)


async def _alert_admins(db: AsyncSession, row: EventDelivery) -> list[Any]:
    """Warn whoever administers the event's owner that a handler was given up on.

    The organization's admins, or the instance's superusers for an event of no
    organization. Returns the notifications, for the caller to publish after its
    commit.
    """
    from app.core.public_api import core_api
    from app.services.notification_service import notification_service

    key = NotificationDedupKey(
        meta_type='event_delivery_dead', ref_key='handler', ref_id=row.handler
    )
    since = datetime.now(UTC) - _ALERT_DEDUP_WINDOW
    if await notification_service.exists_unread_by_meta_async(
        db, row.organization_id, key, since
    ):
        return []
    content = core_api.notifications.localize(
        _DEAD_CONTENT,
        handler=row.handler,
        event=row.event,
        attempts=row.attempts,
        # The notification column holds 1000 characters; the row keeps the
        # whole error.
        error=(row.last_error or '—')[:300],
    )
    meta_data = {
        'type': 'event_delivery_dead',
        'handler': row.handler,
        'event': row.event,
        'event_id': row.event_id,
    }
    if row.organization_id is None:
        written = await notification_service.notify_superusers_async(
            db, _DEAD_TITLE, content, type='error', meta_data=meta_data
        )
        return [notification_service.to_dto(n) for n in written]
    return await core_api.notifications.notify_org_admins_async(
        db,
        row.organization_id,
        title=_DEAD_TITLE,
        content=content,
        notification_type='error',
        meta_data=meta_data,
    )


async def _give_up(db: AsyncSession, row: EventDelivery) -> list[Any]:
    row.status = 'dead'
    row.next_attempt_at = None
    logger.error(
        '[EventDelivery] Handler %s for %s (event %s) failed %d times — parked '
        'as dead: %s',
        row.handler,
        row.event,
        row.event_id,
        row.attempts,
        row.last_error,
    )
    return await _alert_admins(db, row)


async def _retry_one(db: AsyncSession, bus: EventBus, row: EventDelivery) -> list[Any]:
    """Run the row's handler once more; return any alert to publish."""
    callback = bus.find_handler(
        row.event,
        row.handler,
        str(row.organization_id) if row.organization_id else None,
    )
    if callback is None:
        # Unsubscribed since (module off or uninstalled): waiting out the
        # attempts would only delay the alert.
        row.last_error = f'No handler named {row.handler} is subscribed any more'
        return await _give_up(db, row)

    error = await bus.run_handler(row.event, callback, _payload_of(row))
    row.attempts += 1
    if error is None:
        row.status = 'succeeded'
        row.next_attempt_at = None
        logger.info(
            '[EventDelivery] Handler %s for %s succeeded on attempt %d',
            row.handler,
            row.event,
            row.attempts,
        )
        return []
    row.last_error = error
    if row.attempts >= MAX_HANDLER_ATTEMPTS:
        return await _give_up(db, row)
    row.next_attempt_at = datetime.now(UTC) + retry_delay(row.attempts)
    return []


async def retry_failed_deliveries(
    sessions: Any, bus: EventBus = event_bus, batch_limit: int = RETRY_BATCH_LIMIT
) -> int:
    """Run every due failed handler once; return how many were run.

    Each row has its own session and transaction, committed once its handler
    has run, so a crash keeps the attempts counted and a slow handler locks one
    row only.
    """
    from app.core.public_api import core_api

    now = datetime.now(UTC)
    async with sessions() as db:
        ids: list[UUID] = list(
            (
                await db.execute(
                    select(EventDelivery.id)
                    .where(
                        EventDelivery.status == 'retrying',
                        EventDelivery.next_attempt_at <= now,
                    )
                    .order_by(EventDelivery.next_attempt_at)
                    .limit(batch_limit)
                )
            )
            .scalars()
            .all()
        )
    ran = 0
    for delivery_id in ids:
        async with sessions() as db:
            async with db.begin():
                row = (
                    await db.execute(
                        select(EventDelivery)
                        .where(
                            EventDelivery.id == delivery_id,
                            EventDelivery.status == 'retrying',
                        )
                        .with_for_update(skip_locked=True)
                    )
                ).scalar_one_or_none()
                if row is None:
                    continue  # another node has it, or it settled meanwhile
                alerts = await _retry_one(db, bus, row)
            await core_api.notifications.publish_async(db, alerts)
        ran += 1
    return ran


async def retry_failed_deliveries_once() -> None:
    """Scheduled-task entry point: run one batch on the application's sessions."""
    from app.core import db_facade

    if db_facade.AsyncSessionLocal is None:
        return
    try:
        ran = await retry_failed_deliveries(db_facade.AsyncSessionLocal)
        if ran:
            logger.info('[EventDelivery] Retried %d failed handler(s)', ran)
    except (SQLAlchemyError, OSError) as exc:
        # Handler failures are caught per handler; this is the log itself
        # being unreachable, and the next tick retries.
        logger.error('[EventDelivery] Retry batch failed: %s', exc)
