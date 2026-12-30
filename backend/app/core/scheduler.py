"""
Periodic tasks of the modules, run in the FastAPI process.

A persistent task goes through a Redis stream; any other runs directly on the
event loop. The scheduler starts after every module's ``on_startup`` hook.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import Callable
from contextlib import nullcontext
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

from redis.asyncio import Redis
from redis.exceptions import RedisError, ResponseError

from app.config import settings
from app.core._redis_streams import (
    ensure_consumer_group,
    prune_consumers,
    xautoclaim_messages,
)
from app.core.logging import get_logger
from app.core.module_identity import module_scope
from app.core.schema_rebuild import schema_held_steady

logger = get_logger(__name__)


@dataclass
class ScheduledTask:
    """Metadata for a single registered periodic task."""

    name: str
    interval: timedelta
    handler: Callable[..., Any]
    module_name: str
    is_persistent: bool = False
    _task: asyncio.Task[Any] | None = field(default=None, repr=False)

    @property
    def key(self) -> str:
        return f'{self.module_name}.{self.name}'

    @property
    def is_running(self) -> bool:
        return self._task is not None and not self._task.done()


class TaskScheduler:
    """Runs registered tasks on their interval.

    A local task lost to a restart is not made up. A persistent one is queued in
    a Redis stream and survives a restart, but a handler that raises is logged
    and acknowledged, not retried.
    """

    def __init__(self) -> None:
        self._tasks: dict[str, ScheduledTask] = {}
        self._running: bool = False
        self._redis: Redis | None = None
        self._stream_name = settings.REDIS_TASKS_STREAM_NAME
        self._group_name = 'inventari_task_workers'
        self._node_id = str(uuid.uuid4())

    async def connect(self, redis_url: str) -> None:
        """Connect to Redis for persistent tasks; on failure they run locally."""
        # Per worker, as in EventBus.connect.
        self._node_id = str(uuid.uuid4())
        try:
            import redis.asyncio as redis

            self._redis = redis.from_url(redis_url, decode_responses=True)
            await ensure_consumer_group(
                self._redis, self._stream_name, self._group_name
            )
            logger.info('[Scheduler] Connected to Redis for persistent tasks.')
        except (RedisError, OSError) as e:
            logger.warning('[Scheduler] Redis task persistence disabled: %s', e)

    def register(
        self,
        name: str,
        interval: timedelta,
        handler: Callable[[], Any],
        module_name: str,
        is_persistent: bool = False,
    ) -> None:
        """Register a periodic task; it starts at once if the scheduler runs."""
        task = ScheduledTask(
            name=name,
            interval=interval,
            handler=handler,
            module_name=module_name,
            is_persistent=is_persistent,
        )
        self._tasks[task.key] = task
        logger.info(
            '[Scheduler] Registered %s task: %s (every %s)',
            'persistent' if is_persistent else 'local',
            task.key,
            interval,
        )

        if self._running:
            task._task = asyncio.create_task(self._run_periodic(task))

    def unregister(self, name: str, module_name: str) -> bool:
        """Cancel and remove a task; False when it was not registered."""
        key = f'{module_name}.{name}'
        task = self._tasks.pop(key, None)
        if task is None:
            return False
        if task.is_running and task._task is not None:
            task._task.cancel()
        logger.info('[Scheduler] Unregistered task: %s', key)
        return True

    def start_all(self) -> None:
        """Start all registered tasks and, with Redis, the persistent worker."""
        if self._running:
            return
        self._running = True

        for task in self._tasks.values():
            task._task = asyncio.create_task(self._run_periodic(task))
            logger.info('[Scheduler] Started task: %s', task.key)

        if self._redis:
            asyncio.create_task(self._run_persistent_worker())

    def stop_all(self) -> None:
        """Cancel all running tasks without waiting; see ``stop_all_async``."""
        self._running = False
        for task in self._tasks.values():
            if task.is_running and task._task is not None:
                task._task.cancel()
        logger.info('[Scheduler] Stopped all tasks (%d total)', len(self._tasks))

    async def stop_all_async(self) -> None:
        """Cancel all running tasks and wait for them to finish."""
        self.stop_all()
        pending = [
            task._task
            for task in self._tasks.values()
            if task._task is not None and not task._task.done()
        ]
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)

    async def enqueue(
        self, task_key: str, payload: dict[str, Any] | None = None
    ) -> None:
        """Queue one run of a persistent task; without Redis it only logs."""
        if not self._redis:
            logger.error(
                '[Scheduler] Cannot enqueue %s: Redis not connected.', task_key
            )
            return

        message: dict[str, Any] = {
            'task_key': task_key,
            'payload': json.dumps(payload or {}),
        }
        await self._redis.xadd(
            self._stream_name,
            message,  # type: ignore[arg-type]
            maxlen=settings.TASK_STREAM_MAXLEN,
            approximate=True,
        )
        logger.debug('[Scheduler] Enqueued persistent task: %s', task_key)

    async def _acquire_tick_lock(self, task: ScheduledTask) -> bool:
        """Whether this node runs the tick, so one of N app workers does.

        The lock expires at about 80% of the interval (min 1s), so a dead node
        costs at most one missed tick. Without Redis, or on a Redis error, the
        tick always runs.
        """
        if not self._redis:
            return True
        ttl = max(1, int(task.interval.total_seconds() * 0.8))
        try:
            acquired = await self._redis.set(
                f'scheduler:tick:{task.key}', self._node_id, nx=True, ex=ttl
            )
        except (RedisError, OSError) as e:
            logger.warning(
                '[Scheduler] Tick lock unavailable for %s (%s) — running locally.',
                task.key,
                e,
            )
            return True
        return bool(acquired)

    async def _run_periodic(self, task: ScheduledTask) -> None:
        if task.is_persistent and not self._redis:
            # It then runs in every worker, with no tick lock to share.
            logger.warning(
                '[Scheduler] %s asks to be persistent, but Redis is not '
                'connected: it runs in this process, and a run missed while the '
                'backend is down is not made up.',
                task.key,
            )
        await asyncio.sleep(min(5.0, task.interval.total_seconds() * 0.1))

        while self._running:
            try:
                if await self._acquire_tick_lock(task):
                    if task.is_persistent and self._redis:
                        # The worker loop picks it up and executes it.
                        await self.enqueue(task.key)
                    else:
                        await self._execute_task(task)
                else:
                    logger.debug(
                        '[Scheduler] Tick skipped (lock held by another node): %s',
                        task.key,
                    )
            except asyncio.CancelledError:
                break
            except Exception:  # persistent worker loop must never crash on task failure
                logger.exception('[Scheduler] Task loop failed: %s', task.key)

            await asyncio.sleep(task.interval.total_seconds())

    async def _execute_task(
        self, task: ScheduledTask, payload: dict[str, Any] | None = None
    ) -> None:
        """Run the task handler; an exception is logged and not raised.

        The handler runs under its module's identity: there is no request to
        carry one, and reading settings or emitting an event needs it.

        The demo rebuilds its schema under a running backend, so there a job
        holds the schema still while it runs, and is skipped during a rebuild.
        """
        steady = schema_held_steady() if settings.INVENTARI_DEMO else nullcontext(True)
        try:
            async with steady as may_run:
                if not may_run:
                    logger.debug(
                        '[Scheduler] Job skipped (the database is being rebuilt): %s',
                        task.key,
                    )
                    return
                with module_scope(task.module_name):
                    result = (
                        task.handler() if payload is None else task.handler(payload)
                    )
                    if asyncio.iscoroutine(result):
                        await result
        except Exception:  # task handler exceptions are logged and must not propagate
            logger.exception('[Scheduler] Execution failed for task: %s', task.key)

    async def reclaim_pending_tasks(
        self, min_idle_ms: int | None = None, count: int = 100
    ) -> int:
        """Claim task messages left pending by a crashed worker and execute them.

        Returns how many were claimed, those with an unknown task or an
        unreadable payload included.
        """
        if not self._redis:
            return 0
        idle = min_idle_ms if min_idle_ms is not None else settings.STREAM_CLAIM_IDLE_MS
        messages = await xautoclaim_messages(
            self._redis,
            self._stream_name,
            self._group_name,
            self._node_id,
            idle,
            count=count,
            label='Scheduler',
        )

        reclaimed = 0
        for msg_id, data in messages:
            if data:
                task_key = data.get('task_key')
                payload = self._decode_payload(msg_id, data)
                task = self._tasks.get(task_key) if task_key else None
                if payload is None:
                    pass  # logged; the ACK below parks it
                elif task:
                    await self._execute_task(task, payload)
                else:
                    logger.warning(
                        '[Scheduler] Reclaimed unknown task key: %s', task_key
                    )
                reclaimed += 1
            await self._redis.xack(self._stream_name, self._group_name, msg_id)
        if reclaimed:
            logger.info('[Scheduler] Reclaimed %d pending task(s)', reclaimed)
        return reclaimed

    @staticmethod
    def _decode_payload(msg_id: str, data: Any) -> dict[str, Any] | None:
        """The JSON payload of a stream message, or None when it cannot be read.

        The caller acknowledges an unreadable one, which would otherwise stay
        pending and be reclaimed forever.
        """
        try:
            payload: dict[str, Any] = json.loads(data.get('payload', '{}'))
        except ValueError as e:
            logger.error(
                '[Scheduler] Dropping task message %s with an unreadable payload: %s',
                msg_id,
                e,
            )
            return None
        return payload

    async def prune_dead_consumers(self, min_idle_ms: int) -> int:
        """Remove the group's idle, empty-handed consumers other than this one."""
        if not self._redis:
            return 0
        return await prune_consumers(
            self._redis,
            self._stream_name,
            self._group_name,
            min_idle_ms=min_idle_ms,
            keep=self._node_id,
            label='Scheduler',
        )

    async def _run_persistent_worker(self) -> None:
        """Pull persistent tasks from the Redis stream and execute them."""
        logger.info('[Scheduler] Persistent worker loop started.')

        while self._running:
            try:
                assert self._redis is not None
                streams = await self._redis.xreadgroup(
                    self._group_name,
                    self._node_id,
                    {self._stream_name: '>'},
                    count=1,
                    block=2000,
                )

                if not streams:
                    continue

                for _, messages in streams:  # type: ignore[str-unpack]
                    for msg_id, data in messages:  # type: ignore[str-unpack,union-attr]
                        task_key = data.get('task_key')  # type: ignore[union-attr]
                        payload = self._decode_payload(msg_id, data)

                        task = self._tasks.get(task_key)
                        if payload is None:
                            pass  # logged; the ACK below parks it
                        elif task:
                            await self._execute_task(task, payload)
                        else:
                            logger.warning(
                                f'[Scheduler] Received unknown task key from stream: {task_key}'
                            )

                        assert self._redis is not None
                        await self._redis.xack(
                            self._stream_name, self._group_name, msg_id
                        )

            except asyncio.CancelledError:
                break
            except ResponseError as e:
                if 'NOGROUP' not in str(e):
                    logger.error('[Scheduler] Persistent worker error: %s', e)
                    await asyncio.sleep(1)
                    continue
                try:
                    assert self._redis is not None
                    if await ensure_consumer_group(
                        self._redis, self._stream_name, self._group_name
                    ):
                        logger.warning(
                            '[Scheduler] Consumer group %s was missing on %s; '
                            'recreated.',
                            self._group_name,
                            self._stream_name,
                        )
                except (RedisError, OSError) as retry_error:
                    logger.error(
                        '[Scheduler] Could not recreate consumer group: %s',
                        retry_error,
                    )
                    await asyncio.sleep(1)
            except (RedisError, OSError, ValueError) as e:
                logger.error('[Scheduler] Persistent worker error: %s', e)
                await asyncio.sleep(1)


task_scheduler = TaskScheduler()
