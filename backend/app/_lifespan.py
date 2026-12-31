"""FastAPI lifespan context manager.

Replaces the deprecated ``@app.on_event`` handlers. Owns startup/shutdown
of async resources (DB engine, EventBus, TaskScheduler, NotificationHub,
TokenBlacklist, cache) and module lifecycle hooks.
"""

import asyncio
import gc
from contextlib import asynccontextmanager
from datetime import timedelta
from logging import Logger
from typing import TYPE_CHECKING

import redis.asyncio as aioredis
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

# Reached through its module, so the current object is used: the engine and the session
# factory are rebound while the app runs, and tests replace the registry, the reaper and
# the dev guard.
from app import database
from app.api.websocket import hub as notification_hub
from app.config import settings, warn_if_frontend_url_is_local
from app.core import dev_guard, stream_reaper
from app.core import module_registry as registry_module
from app.core.cache import set_cache_redis
from app.core.context import ModuleContext
from app.core.event_delivery_retry import retry_failed_deliveries_once
from app.core.events import event_bus
from app.core.logging import get_logger
from app.core.module_identity import module_scope
from app.core.outbox_relay import relay_outbox_once
from app.core.scheduler import task_scheduler
from app.core.token_blacklist import token_blacklist
from app.core.worker_recycle import start_watch
from app.seed_data import seed_all_async
from app.services import backup_service, sign_in_provider_service
from app.services.bootstrap_service import run_startup_bootstrap_async
from app.services.email_jobs import run_email_jobs_once
from app.services.email_service import warn_if_system_smtp_is_plaintext
from app.services.items._retention import run_archive_retention_once
from app.services.reconciliation_job import (
    RECONCILIATION_INTERVAL,
    run_reconciliation_once,
)
from app.services.table_retention import run_table_retention_once

if TYPE_CHECKING:
    from fastapi import FastAPI


def _get_logger() -> Logger:
    return get_logger('app')


async def _warm_up_async_engine(async_engine, logger: Logger) -> None:
    """Open one connection on the current loop to replace stale pool ones."""
    if async_engine is None:
        return
    try:
        async with async_engine.connect() as conn:
            await asyncio.wait_for(conn.execute(text('SELECT 1')), timeout=10)
    except (TimeoutError, OSError) as exc:
        logger.warning('[Startup] DB warmup failed: %s', exc)


async def _connect_redis_services(
    logger: Logger, settings, event_bus, notification_hub, task_scheduler
) -> asyncio.Task | None:
    """Connect the three Redis-backed services. Each one is optional.

    Returns the NotificationHub listener task (or ``None``), which shutdown
    has to cancel before the connection closes under it.
    """
    logger.info('[Startup] Connecting EventBus to Redis...')
    try:
        await asyncio.wait_for(event_bus.connect(settings.REDIS_URL), timeout=5)
        logger.info('[Startup] EventBus connected.')
    except Exception as exc:  # noqa: BLE001 — Redis is optional
        logger.warning('[Startup] EventBus Redis skipped: %s', exc)
    if event_bus.redis is not None:
        # The listener retries until Redis answers and recreates a missing
        # group, so it starts even when the first connect failed or timed out.
        await event_bus.start_listener()

    logger.info('[Startup] Connecting TaskScheduler to Redis...')
    try:
        await asyncio.wait_for(task_scheduler.connect(settings.REDIS_URL), timeout=5)
        logger.info('[Startup] TaskScheduler connected.')
    except Exception as exc:  # noqa: BLE001 — Redis is optional
        logger.warning('[Startup] TaskScheduler Redis skipped: %s', exc)

    hub_task: asyncio.Task | None = None
    logger.info('[Startup] Connecting NotificationHub to Redis...')
    try:
        await asyncio.wait_for(notification_hub.connect_redis(), timeout=5)
        hub_task = asyncio.create_task(notification_hub.listen_redis())
        logger.info('[Startup] NotificationHub connected.')
    except Exception as exc:  # noqa: BLE001 — Redis is optional
        logger.warning('[Startup] NotificationHub Redis skipped: %s', exc)
    return hub_task


async def _connect_critical_redis(logger: Logger, settings, token_blacklist) -> bool:
    """Point the token blacklist at the dedicated noeviction instance.

    Returns ``False`` when it is unavailable, so the caller can fall back to the main
    one, where an allkeys-lru eviction could drop revoked tokens (which fails open).
    """
    try:
        critical_redis = aioredis.from_url(
            settings.REDIS_CRITICAL_URL, decode_responses=True
        )
        await asyncio.wait_for(critical_redis.ping(), timeout=5)
        token_blacklist.set_redis(critical_redis)
        logger.info('[Startup] TokenBlacklist connected to critical Redis.')
        return True
    except Exception as exc:  # noqa: BLE001 — fall back to main instance
        logger.warning(
            '[Startup] Critical Redis unavailable (%s) — '
            'TokenBlacklist using main Redis.',
            exc,
        )
        return False


async def _wire_token_blacklist_and_cache(logger: Logger, settings, event_bus) -> None:
    """Give the blacklist and the cache their Redis connection, if there is one."""
    if event_bus.redis is None:
        logger.warning(
            '[Startup] Redis unavailable – TokenBlacklist running in fail-open mode.'
        )
        return

    connected_to_critical = False
    if settings.REDIS_CRITICAL_URL:
        connected_to_critical = await _connect_critical_redis(
            logger, settings, token_blacklist
        )
    if not connected_to_critical:
        token_blacklist.set_redis(event_bus.redis)
        if not settings.REDIS_CRITICAL_URL:
            logger.info('[Startup] TokenBlacklist connected to Redis.')

    set_cache_redis(event_bus.redis)
    logger.info('[Startup] Cache connected to Redis.')


async def _wire_token_blacklist_under_testing(logger: Logger, settings) -> None:
    """Give the blacklist its Redis in TESTING, without the listeners and seeding.

    Without it the blacklist fails open, and no browser spec can tell a spent reset
    link, a signed-out session or a replayed refresh token from a valid one. A Redis
    that does not answer leaves it that way, with a warning.
    """
    try:
        redis = aioredis.from_url(settings.REDIS_URL, decode_responses=True)
        await asyncio.wait_for(redis.ping(), timeout=5)
    except Exception as exc:  # noqa: BLE001 — Redis is optional here, as elsewhere
        logger.warning(
            '[Startup] TokenBlacklist stays fail-open in TESTING: Redis unavailable (%s)',
            exc,
        )
        return
    token_blacklist.set_redis(redis)
    logger.info('[Startup] TokenBlacklist connected to Redis in TESTING mode.')


async def _seed_and_bootstrap(logger: Logger, settings) -> None:
    """Seed system data, then backfill org short_ids and promote the superuser.

    The bootstrap runs BEFORE module init, so the superuser exists before any module
    startup hook fires, and outside the cloud module, so self-hosted instances get it
    too.
    """
    logger.info('[Startup] Seeding data...')
    try:
        await seed_all_async()
        logger.info('[Startup] Seed complete.')
    except SQLAlchemyError as e:
        logger.error(f'Failed to seed data: {e}')
        if settings.STRICT_STARTUP:
            raise

    logger.info('[Startup] Running startup bootstrap...')
    try:
        await run_startup_bootstrap_async()
        logger.info('[Startup] Bootstrap complete.')
    except Exception as exc:  # noqa: BLE001 — bootstrap is non-fatal
        logger.warning('[Startup] Bootstrap skipped: %s', exc)


async def _initialize_modules(logger: Logger, event_bus) -> list[str]:
    """Run every module's startup hooks; returns the names that failed."""
    module_registry = registry_module.module_registry
    failed_modules: list[str] = []
    context = ModuleContext(event_bus=event_bus)
    async with database.AsyncSessionLocal() as db:  # type: ignore[misc]
        try:
            for module in module_registry.get_all():
                try:
                    # Hooks run with no request around them; this identity is what lets
                    # their settings/secret/event calls speak for the module.
                    with module_scope(module.metadata.name):
                        await module_registry.check_module_version_async(module, db)
                        module.run_startup(context)
                        await module.on_startup_async(context)
                    logger.info(f'Initialized module: {module.metadata.name}')
                except Exception as exc:  # noqa: BLE001 — startup must continue past per-module failures
                    logger.error(
                        f'Failed to initialize module {module.metadata.name}: {exc}'
                    )
                    failed_modules.append(module.metadata.name)
                    module_registry.mark_degraded(module.metadata.name, 'startup')
            await db.commit()
        except Exception:  # rolled back, then re-raised
            await db.rollback()
            raise

        # Phase two: every module has started, so a catalogue they fill on startup is
        # complete. A hook that reads one belongs here: ``on_startup`` runs in
        # alphabetical order and cannot see what later-named modules contribute.
        for module in module_registry.get_all():
            if module.metadata.name in failed_modules:
                continue
            try:
                with module_scope(module.metadata.name):
                    module.on_modules_ready(context)
            except Exception as exc:  # noqa: BLE001 — ready must continue past per-module failures
                logger.error(
                    f'Failed to run ready hook for module {module.metadata.name}: {exc}'
                )
                failed_modules.append(module.metadata.name)
                module_registry.mark_degraded(module.metadata.name, 'ready')
    return failed_modules


def _register_background_jobs(task_scheduler, event_bus) -> None:
    """Register the recurring jobs and start ticking.

    The mail queue is DB-backed and claimed with SKIP LOCKED, so it is safe on every
    node and needs no Redis. The relay, reaper and retry jobs are registered only when
    Redis is present.
    """
    task_scheduler.register(
        name='email_jobs',
        interval=timedelta(seconds=30),
        handler=run_email_jobs_once,
        module_name='core',
    )
    # Archive retention: daily, opted into per organization in its settings.
    task_scheduler.register(
        name='archive_retention',
        interval=timedelta(hours=24),
        handler=run_archive_retention_once,
        module_name='core',
    )
    # Finished rows of the tables that would otherwise only grow.
    task_scheduler.register(
        name='table_retention',
        interval=timedelta(hours=24),
        handler=run_table_retention_once,
        module_name='core',
    )
    # The stock drift check: a divergence is logged, and a growing one warns the
    # organization's admins.
    task_scheduler.register(
        name='stock_reconciliation',
        interval=RECONCILIATION_INTERVAL,
        handler=run_reconciliation_once,
        module_name='core',
    )
    # Backups that stopped or fail: the superusers are warned.
    task_scheduler.register(
        name='backup_check',
        interval=backup_service.CHECK_INTERVAL,
        handler=backup_service.run_backup_check_once,
        module_name='core',
    )
    # The sign-in provider's client secret nears its date: the superusers are warned.
    task_scheduler.register(
        name='sign_in_secret_check',
        interval=sign_in_provider_service.SECRET_CHECK_INTERVAL,
        handler=sign_in_provider_service.run_secret_expiry_check_once,
        module_name='core',
    )
    if event_bus.redis is not None or task_scheduler._redis is not None:
        task_scheduler.register(
            name='stream_reaper',
            interval=timedelta(minutes=5),
            handler=stream_reaper.reap_streams_once,
            module_name='core',
        )
        task_scheduler.register(
            name='outbox_relay',
            interval=timedelta(seconds=2),
            handler=relay_outbox_once,
            module_name='core',
        )
        # Runs failed stream handlers again with backoff until they succeed or are
        # parked as dead.
        task_scheduler.register(
            name='event_delivery_retry',
            interval=timedelta(seconds=15),
            handler=retry_failed_deliveries_once,
            module_name='core',
        )
    task_scheduler.start_all()


async def _reclaim_after_restart(logger: Logger, event_bus, task_scheduler) -> None:
    """Run the stream reaper once now instead of waiting for its first tick.

    Redelivers what a previous process read and never acknowledged; the modules have
    subscribed their handlers by now. Entries not yet idle for ``STREAM_CLAIM_IDLE_MS``
    stay for the tick.
    """
    if event_bus.redis is None and task_scheduler._redis is None:
        return
    try:
        await stream_reaper.reap_streams_once()
    except (
        Exception
    ) as exc:  # same net as the reaper tick: this step must not end startup
        logger.warning('[Startup] Stream reclaim skipped: %s', exc, exc_info=True)


async def _start_services(
    logger: Logger, event_bus
) -> tuple[asyncio.Task | None, list[str]]:
    """Everything that has to happen before the app serves a request.

    Returns the NotificationHub listener task, which shutdown cancels, and the modules
    that failed to initialize: the caller decides whether that is fatal
    (STRICT_STARTUP).
    """
    if settings.TESTING:
        logger.info('[Startup] Skipping Redis listeners and seeding in TESTING mode')
        if settings.TESTING_TOKEN_REVOCATION:
            await _wire_token_blacklist_under_testing(logger, settings)
        return None, []

    hub_task = await _connect_redis_services(
        logger, settings, event_bus, notification_hub, task_scheduler
    )
    await _wire_token_blacklist_and_cache(logger, settings, event_bus)
    await _seed_and_bootstrap(logger, settings)

    logger.info('[Startup] Initializing modules...')
    failed_modules = await _initialize_modules(logger, event_bus)

    logger.info('[Startup] Starting task scheduler...')
    _register_background_jobs(task_scheduler, event_bus)
    await _reclaim_after_restart(logger, event_bus, task_scheduler)

    dev_guard.run_dev_guard()
    # What startup built lives as long as the worker, and a full collection walking its
    # hundreds of thousands of objects adds 200-300 ms to the request that sets it off.
    # Frozen objects are not walked. Not under TESTING (returned above): each test
    # enters the lifespan again and would freeze the leftovers of the one before.
    gc.collect()
    gc.freeze()
    logger.info('[Startup] All startup tasks complete.')
    return hub_task, failed_modules


async def _shutdown_modules(logger: Logger) -> None:
    """Close what the modules opened, in the reverse of the startup order.

    ``on_shutdown_async`` is called even when startup skipped the module hooks
    (TESTING): a module may start a long-lived resource on first use, and this is the
    only hook that closes it. One module's failure must not strand the rest.
    """
    context = ModuleContext(event_bus=event_bus)
    for module in reversed(registry_module.module_registry.get_all()):
        try:
            with module_scope(module.metadata.name):
                await module.on_shutdown_async(context)
        except Exception as exc:  # noqa: BLE001 — one module must not stop the rest
            logger.error('Failed to shut down module %s: %s', module.metadata.name, exc)


async def _run_shutdown(hub_task: asyncio.Task | None, async_engine) -> None:
    """Tear down in the reverse order of startup.

    The WS hub listener is cancelled and awaited BEFORE its Redis connection closes;
    otherwise the blocked ``pubsub.listen()`` dies with a ConnectionError as an
    unretrieved task exception.
    """
    if hub_task is not None:
        hub_task.cancel()
        try:
            await hub_task
        except asyncio.CancelledError:
            pass
    await task_scheduler.stop_all_async()
    await _shutdown_modules(get_logger('app'))
    await notification_hub.disconnect_redis()
    await event_bus.disconnect()

    if async_engine is not None:
        await async_engine.dispose()
    # A disposed engine and its session factory must not stay reachable as if the app
    # still ran.
    if database.async_engine is async_engine:
        database.async_engine = None
        database.AsyncSessionLocal = None


@asynccontextmanager
async def lifespan(app: 'FastAPI'):
    """Initialize and tear down async services around the FastAPI app."""
    logger = _get_logger()
    logger.info('[Startup] Lifespan entered.')
    # Inside the lifespan, so the pool binds to the running event loop and not to the
    # import-time one.
    logger.info('[Startup] Initializing async DB engine...')
    database.init_async_engine()
    logger.info('[Startup] Async DB engine initialized.')

    async_engine = database.async_engine
    await _warm_up_async_engine(async_engine, logger)

    hub_task: asyncio.Task | None = None
    failed_modules: list[str] = []
    try:
        hub_task, failed_modules = await _start_services(logger, event_bus)
    except Exception as e:  # startup must never crash past failed background services
        logger.error(f'Startup failed: {e}', exc_info=True)

    # STRICT_STARTUP gate: outside the try block, so the handler above does not swallow
    # the raise.
    if not settings.TESTING and settings.STRICT_STARTUP and failed_modules:
        raise RuntimeError(
            f'STRICT_STARTUP enabled — modules failed to initialize: '
            f'{", ".join(failed_modules)}'
        )

    # Configuration worth a line at startup rather than a surprise later.
    warn_if_frontend_url_is_local()
    warn_if_system_smtp_is_plaintext()

    memory_watch = start_watch()

    logger.info('[Startup] Lifespan startup complete. Yielding control.')
    yield  # Application runs here

    if memory_watch is not None:
        memory_watch.cancel()
    await _run_shutdown(hub_task, async_engine)
