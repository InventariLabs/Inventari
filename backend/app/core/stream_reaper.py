"""Periodic reaper for Redis stream pending entries.

A local scheduled task whose tick lock lets one node reap. It reclaims, via
XAUTOCLAIM, entries of consumers that crashed before ACK on the event and task
streams, then forgets consumers of dead processes (only a graceful shutdown
removes its own).
"""

from app.core._event_bus import event_bus
from app.core.logging import get_logger
from app.core.scheduler import task_scheduler

logger = get_logger(__name__)

#: Idle time after which an empty-handed consumer is of a dead process: a live
#: one polls every second.
DEAD_CONSUMER_IDLE_MS = 60 * 60 * 1000


async def reap_streams_once() -> None:
    """Reclaim stale pending entries on event + task streams."""
    events = await event_bus.reclaim_pending_events()
    tasks = await task_scheduler.reclaim_pending_tasks()
    if events or tasks:
        logger.info(
            '[StreamReaper] Reclaimed %d event(s) and %d task(s)', events, tasks
        )
    # After the reclaim, so a dead consumer holds nothing by then.
    await event_bus.prune_dead_consumers(DEAD_CONSUMER_IDLE_MS)
    await task_scheduler.prune_dead_consumers(DEAD_CONSUMER_IDLE_MS)
