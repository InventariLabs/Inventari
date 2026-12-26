"""Transactional outbox relay.

Publishes committed rows written by ``event_bus.emit_transactional`` to the
Redis event stream, as a scheduled task whose tick lock keeps one node
relaying. Delivery is at-least-once: a crash between XADD and the commit
re-publishes, so consumers must tolerate a duplicate.
"""

import json
from datetime import UTC, datetime

from redis.exceptions import RedisError
from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core._event_bus import event_bus
from app.core.logging import get_logger
from app.models.event_outbox import EventOutbox

logger = get_logger(__name__)

RELAY_BATCH_LIMIT = 100


def unpublished_batch(batch_limit: int) -> Select[tuple[EventOutbox]]:
    """The oldest rows still to publish, past those another node holds.

    It runs every two seconds, so it relies on the partial index
    ``ix_event_outbox_unpublished`` to cost nothing.
    """
    return (
        select(EventOutbox)
        .where(EventOutbox.published_at.is_(None))
        .order_by(EventOutbox.created_at)
        .with_for_update(skip_locked=True)
        .limit(batch_limit)
    )


async def relay_outbox_batch(
    db: AsyncSession, batch_limit: int = RELAY_BATCH_LIMIT
) -> int:
    """Publish one batch of outbox rows and commit once; return how many.

    Rows are claimed with ``FOR UPDATE SKIP LOCKED``. XADD to local Redis is
    fast enough to hold the locks across it.
    """
    redis_client = event_bus.redis
    if redis_client is None:
        return 0

    rows = (await db.execute(unpublished_batch(batch_limit))).scalars().all()

    published = 0
    for row in rows:
        row.attempts += 1
        try:
            await redis_client.xadd(
                event_bus.stream_name,
                {
                    'event': row.event,
                    # A re-published row is the same event to the delivery log.
                    'event_id': str(row.id),
                    'sender_id': 'outbox-relay',
                    'module': row.emitter_module or '',
                    'payload': json.dumps(row.payload, default=str),
                },
                maxlen=settings.EVENT_STREAM_MAXLEN,
                approximate=True,
            )
        except (RedisError, OSError) as exc:
            logger.error('[OutboxRelay] XADD failed for row %s: %s', row.id, exc)
            continue  # stays unpublished; retried next tick
        row.published_at = datetime.now(UTC)
        published += 1

    await db.commit()
    return published


async def relay_outbox_once() -> None:
    """Scheduled-task entry point: open a session and relay one batch."""
    from app.core import db_facade

    if db_facade.AsyncSessionLocal is None:
        return
    async with db_facade.AsyncSessionLocal() as db:
        try:
            published = await relay_outbox_batch(db)
            if published:
                logger.info('[OutboxRelay] Published %d outbox event(s)', published)
        except Exception:  # worker loop must never crash
            logger.exception('[OutboxRelay] Relay batch failed')
            await db.rollback()
