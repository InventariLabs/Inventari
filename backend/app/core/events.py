from collections.abc import Mapping
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core._event_bus import event_bus
from app.core._event_types import (
    EventPayload,
    SystemEvent,
    TenantEventPayload,
)
from app.core.logging import get_logger

logger = get_logger(__name__)

__all__ = [
    'EventPayload',
    'SystemEvent',
    'TenantEventPayload',
    'emit_safe',
    'emit_transactional_safe',
    'event_bus',
]


async def emit_safe(
    event: SystemEvent | str,
    payload: Mapping[str, Any] | EventPayload,
    *,
    label: str = '',
) -> None:
    """Emit *event*, logging and swallowing any delivery failure.

    Publication is a side effect: a broken subscriber must not roll back the
    business operation. The caller builds the payload, so a bug there raises
    loudly before this is entered.

    Goes through ``core_api.events``: pass a mapping or an instance of the
    event's registered contract class. A generic ``EventPayload`` /
    ``TenantEventPayload`` is rejected where a specific type is registered.

    ``label`` names the event in the log line. ``core_api`` is imported here to
    avoid a cycle.
    """
    from app.core.public_api import core_api

    try:
        await core_api.events.emit_async(event, payload)
    except Exception as exc:  # emission must never break the caller
        logger.warning('Failed to emit %s: %s', label or event, exc, exc_info=True)


async def emit_transactional_safe(
    db: AsyncSession,
    event: SystemEvent | str,
    payload: Mapping[str, Any] | EventPayload,
    *,
    label: str = '',
) -> None:
    """Outbox-backed :func:`emit_safe`, on the caller's transaction.

    Same swallow-and-log contract. The event is enrolled in the outbox, so a
    crash between commit and publish cannot lose it; the caller must not have
    committed yet.
    """
    from app.core.public_api import core_api

    try:
        await core_api.events.emit_transactional_async(db, event, payload)
    except Exception as exc:  # emission must never break the caller
        logger.warning('Failed to emit %s: %s', label or event, exc, exc_info=True)
