"""Recovery of stream workers and live notifications across Redis outages.

These tests run against a real Redis behind a small TCP proxy, so the Redis
connection can be refused at startup, restart under a running consumer, or
outlast the startup timeout without touching the shared Redis instance.
"""

from __future__ import annotations

import asyncio
import json
import logging
import socket
import uuid
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urlsplit

import pytest
import pytest_asyncio
import redis.asyncio as aioredis

from app import _lifespan
from app.api import websocket as websocket_module
from app.api.websocket import NotificationHub
from app.config import settings
from app.core import _event_bus as event_bus_module
from app.core import scheduler as scheduler_module
from app.core._event_bus import EventBus
from app.core._redis_streams import ensure_consumer_group, xautoclaim_messages
from app.core.events import EventPayload, SystemEvent, TenantEventPayload
from app.core.scheduler import TaskScheduler

REDIS_URL = settings.REDIS_URL

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


@pytest_asyncio.fixture
async def redis_client():
    client = aioredis.from_url(REDIS_URL, decode_responses=True)
    yield client
    await client.aclose()


class _RedisProxy:
    """A local TCP proxy in front of the real Redis with controllable outages.

    ``start`` opens the listening socket; ``stop`` closes it and drops every
    open connection, so clients meet a refused connection until the next
    ``start``. ``delay`` keeps each new connection unanswered for that long.
    """

    def __init__(self, upstream_url: str, *, delay: float = 0.0) -> None:
        parts = urlsplit(upstream_url)
        self._host = parts.hostname or 'localhost'
        self._port = parts.port or 6379
        self._delay = delay
        self.local_port = self._reserve_port()
        self.url = f'redis://127.0.0.1:{self.local_port}'
        self._server: asyncio.AbstractServer | None = None
        self._connections: list[asyncio.StreamWriter] = []
        self._handlers: set[asyncio.Task[None]] = set()

    @staticmethod
    def _reserve_port() -> int:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
        sock.close()
        return port

    async def start(self) -> None:
        self._server = await asyncio.start_server(
            self._handle,
            '127.0.0.1',
            self.local_port,
            reuse_address=True,
        )

    async def stop(self) -> None:
        server = self._server
        self._server = None
        if server is not None:
            server.close()
        for writer in list(self._connections):
            writer.close()
        self._connections.clear()
        for task in list(self._handlers):
            task.cancel()
        if self._handlers:
            await asyncio.gather(*self._handlers, return_exceptions=True)
            self._handlers.clear()
        if server is not None:
            try:
                await asyncio.wait_for(server.wait_closed(), timeout=1)
            except TimeoutError:
                pass

    async def _handle(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        task = asyncio.current_task()
        if task is not None:
            self._handlers.add(task)
        upstream_writer: asyncio.StreamWriter | None = None
        try:
            if self._delay:
                await asyncio.sleep(self._delay)
            try:
                upstream_reader, upstream_writer = await asyncio.open_connection(
                    self._host, self._port
                )
            except OSError:
                return
            self._connections.extend((writer, upstream_writer))
            await asyncio.gather(
                self._pipe(reader, upstream_writer),
                self._pipe(upstream_reader, writer),
            )
        except (asyncio.CancelledError, ConnectionError, OSError):
            pass
        finally:
            if upstream_writer is not None:
                upstream_writer.close()
            writer.close()
            if task is not None:
                self._handlers.discard(task)

    async def _pipe(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        try:
            while True:
                data = await reader.read(65536)
                if not data:
                    break
                writer.write(data)
                await writer.drain()
        except (ConnectionError, OSError):
            pass
        finally:
            writer.close()


async def _wait_until(predicate, *, timeout: float = 8.0) -> None:
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout
    while not predicate():
        if loop.time() >= deadline:
            raise AssertionError('condition did not become true in time')
        await asyncio.sleep(0.02)


def _names(prefix: str) -> tuple[str, str]:
    suffix = uuid.uuid4().hex[:12]
    return f'{prefix}_stream_{suffix}', f'{prefix}_group_{suffix}'


async def _make_bus(stream: str, group: str, url: str = REDIS_URL) -> EventBus:
    bus = EventBus()
    bus._stream_name = stream
    bus._group_name = group
    await bus.connect(url)
    assert bus._redis is not None
    return bus


async def _make_scheduler(
    stream: str, group: str, url: str = REDIS_URL
) -> TaskScheduler:
    scheduler = TaskScheduler()
    scheduler._stream_name = stream
    scheduler._group_name = group
    await scheduler.connect(url)
    assert scheduler._redis is not None
    return scheduler


async def _raw_event(client: aioredis.Redis, stream: str, item_name: str) -> None:
    await client.xadd(
        stream,
        {
            'event': SystemEvent.ITEM_CREATED.value,
            'payload': json.dumps({'organization_id': 'org-1', 'item_name': item_name}),
        },
    )


async def _raw_task(client: aioredis.Redis, stream: str) -> None:
    await client.xadd(stream, {'task_key': 'mod.t', 'payload': '{}'})


class _FakeWS:
    def __init__(self) -> None:
        self.received: list[dict] = []

    async def accept(self, subprotocol: str | None = None) -> None:
        pass

    async def send_json(self, payload: dict) -> None:
        self.received.append(payload)

    async def close(self) -> None:
        pass


async def _publish_until_received(
    client: aioredis.Redis, user_id: str, ws: _FakeWS, payload: dict
) -> None:
    """Publish ``payload`` again and again until the socket has it.

    Pub/Sub keeps nothing for a subscriber that is not there yet, and a shared
    Redis cannot say whether this hub is among the subscribers it counts.
    """
    channel = f'{websocket_module.USER_CHANNEL_PREFIX}{user_id}'
    loop = asyncio.get_running_loop()
    deadline = loop.time() + 8.0
    while payload not in ws.received:
        if loop.time() >= deadline:
            raise AssertionError('the notification never reached the socket')
        await client.publish(channel, json.dumps(payload))
        await asyncio.sleep(0.05)


async def _stop_listener(task: asyncio.Task) -> None:
    task.cancel()
    result = await asyncio.wait_for(
        asyncio.gather(task, return_exceptions=True), timeout=3
    )
    assert result == [None], f'listener ended with an error: {result}'


# ---------------------------------------------------------------------------
# EventBus
# ---------------------------------------------------------------------------


class TestEventBusRecovers:
    async def test_stream_key_removed_while_listening_handles_events_sent_afterwards(
        self, redis_client
    ):
        stream, group = _names('evt_removed')
        bus = await _make_bus(stream, group)
        received: list[str] = []

        async def handler(payload: EventPayload) -> None:
            received.append(payload.item_name)

        bus._listeners[SystemEvent.ITEM_CREATED.value] = [(handler, 100, None)]
        try:
            await bus.start_listener()
            await asyncio.sleep(0.05)
            await redis_client.delete(stream)

            with patch.object(settings, 'TESTING', False):
                for name in ('first', 'second', 'third'):
                    await bus.emit(
                        SystemEvent.ITEM_CREATED,
                        TenantEventPayload(organization_id='org-1', item_name=name),
                    )

            await _wait_until(lambda: len(received) == 3)
            assert sorted(received) == ['first', 'second', 'third']
            groups = await redis_client.xinfo_groups(stream)
            assert [info['name'] for info in groups] == [group]
        finally:
            await redis_client.delete(stream)
            await bus.disconnect()

    async def test_connect_refused_at_startup_handles_events_when_redis_comes_up(
        self, redis_client
    ):
        proxy = _RedisProxy(REDIS_URL)
        stream, group = _names('evt_refused')
        bus = EventBus()
        bus._stream_name = stream
        bus._group_name = group
        received: list[str] = []

        async def handler(payload: EventPayload) -> None:
            received.append(payload.item_name)

        try:
            await bus.connect(proxy.url)
            assert bus._redis is not None
            bus._listeners[SystemEvent.ITEM_CREATED.value] = [(handler, 100, None)]
            await bus.start_listener()

            for name in ('first', 'second', 'third'):
                await _raw_event(redis_client, stream, name)
            await proxy.start()

            await _wait_until(lambda: len(received) == 3)
            assert sorted(received) == ['first', 'second', 'third']
        finally:
            await redis_client.delete(stream)
            await bus.disconnect()
            await proxy.stop()

    async def test_connect_timeout_at_startup_starts_listener_and_handles_events(
        self, redis_client, monkeypatch
    ):
        proxy = _RedisProxy(REDIS_URL, delay=0.5)
        await proxy.start()
        stream, group = _names('evt_timeout')
        bus = EventBus()
        bus._stream_name = stream
        bus._group_name = group
        received: list[str] = []

        async def handler(payload: EventPayload) -> None:
            received.append(payload.item_name)

        class _IdleHub:
            async def connect_redis(self) -> None:
                pass

            async def listen_redis(self) -> None:
                await asyncio.Event().wait()

        class _NoScheduler:
            async def connect(self, redis_url: str) -> None:
                pass

        class _ShortTimeoutAsyncio:
            """The lifespan's ``asyncio`` with its connect time limit cut short."""

            def __getattr__(self, name: str):
                return getattr(asyncio, name)

            @staticmethod
            async def wait_for(awaitable, timeout):
                return await asyncio.wait_for(awaitable, timeout=min(timeout, 0.05))

        monkeypatch.setattr(_lifespan, 'asyncio', _ShortTimeoutAsyncio())
        hub_task: asyncio.Task | None = None
        try:
            bus._listeners[SystemEvent.ITEM_CREATED.value] = [(handler, 100, None)]
            hub_task = await _lifespan._connect_redis_services(
                logging.getLogger('test'),
                SimpleNamespace(REDIS_URL=proxy.url),
                bus,
                _IdleHub(),
                _NoScheduler(),
            )
            assert bus._redis is not None
            assert bus.is_listening
            for name in ('first', 'second', 'third'):
                await _raw_event(redis_client, stream, name)

            await _wait_until(lambda: len(received) == 3)
            assert sorted(received) == ['first', 'second', 'third']
        finally:
            if hub_task is not None:
                hub_task.cancel()
                await asyncio.gather(hub_task, return_exceptions=True)
            await redis_client.delete(stream)
            await bus.disconnect()
            await proxy.stop()

    async def test_two_workers_recreating_the_group_at_once_handle_every_event_once(
        self, redis_client
    ):
        stream, group = _names('evt_race')
        bus_a = await _make_bus(stream, group)
        bus_b = await _make_bus(stream, group)
        received: list[str] = []

        async def handler(payload: EventPayload) -> None:
            received.append(payload.item_name)

        bus_a._listeners[SystemEvent.ITEM_CREATED.value] = [(handler, 100, None)]
        bus_b._listeners[SystemEvent.ITEM_CREATED.value] = [(handler, 100, None)]
        try:
            await bus_a.start_listener()
            await bus_b.start_listener()
            await asyncio.sleep(0.05)
            await redis_client.delete(stream)

            with patch.object(settings, 'TESTING', False):
                for name in ('first', 'second', 'third'):
                    await bus_a.emit(
                        SystemEvent.ITEM_CREATED,
                        TenantEventPayload(organization_id='org-1', item_name=name),
                    )

            await _wait_until(lambda: len(received) == 3)
            assert sorted(received) == ['first', 'second', 'third']
            groups = await redis_client.xinfo_groups(stream)
            assert [info['name'] for info in groups] == [group]
        finally:
            await redis_client.delete(stream)
            await bus_a.disconnect()
            await bus_b.disconnect()


# ---------------------------------------------------------------------------
# TaskScheduler
# ---------------------------------------------------------------------------


class TestTaskSchedulerRecovers:
    async def test_stream_key_removed_while_worker_runs_executes_persistent_jobs(
        self, redis_client
    ):
        stream, group = _names('task_removed')
        scheduler = await _make_scheduler(stream, group)
        executions: list[str] = []

        async def handler(payload: dict | None = None) -> None:
            executions.append('ran')

        scheduler.register(
            name='t',
            interval=timedelta(hours=1),
            handler=handler,
            module_name='mod',
            is_persistent=True,
        )
        scheduler._running = True
        worker = asyncio.create_task(scheduler._run_persistent_worker())
        try:
            await asyncio.sleep(0.05)
            await redis_client.delete(stream)
            for _ in range(3):
                await scheduler.enqueue('mod.t')

            await _wait_until(lambda: len(executions) == 3)
            assert len(executions) == 3
        finally:
            scheduler._running = False
            worker.cancel()
            await asyncio.gather(worker, return_exceptions=True)
            await redis_client.delete(stream)
            assert scheduler._redis is not None
            await scheduler._redis.aclose()

    async def test_connect_refused_at_startup_executes_jobs_when_redis_comes_up(
        self, redis_client
    ):
        proxy = _RedisProxy(REDIS_URL)
        stream, group = _names('task_refused')
        scheduler = TaskScheduler()
        scheduler._stream_name = stream
        scheduler._group_name = group
        executions: list[str] = []

        async def handler(payload: dict | None = None) -> None:
            executions.append('ran')

        scheduler.register(
            name='t',
            interval=timedelta(hours=1),
            handler=handler,
            module_name='mod',
            is_persistent=True,
        )
        worker: asyncio.Task | None = None
        try:
            await scheduler.connect(proxy.url)
            assert scheduler._redis is not None
            for _ in range(3):
                await _raw_task(redis_client, stream)
            scheduler._running = True
            worker = asyncio.create_task(scheduler._run_persistent_worker())
            await proxy.start()

            await _wait_until(lambda: len(executions) == 3)
            assert len(executions) == 3
        finally:
            scheduler._running = False
            if worker is not None:
                worker.cancel()
                await asyncio.gather(worker, return_exceptions=True)
            await redis_client.delete(stream)
            if scheduler._redis is not None:
                await scheduler._redis.aclose()
            await proxy.stop()

    async def test_connect_timeout_at_startup_still_executes_persistent_jobs(
        self, redis_client
    ):
        proxy = _RedisProxy(REDIS_URL, delay=0.5)
        await proxy.start()
        stream, group = _names('task_timeout')
        scheduler = TaskScheduler()
        scheduler._stream_name = stream
        scheduler._group_name = group
        executions: list[str] = []

        async def handler(payload: dict | None = None) -> None:
            executions.append('ran')

        scheduler.register(
            name='t',
            interval=timedelta(hours=1),
            handler=handler,
            module_name='mod',
            is_persistent=True,
        )
        worker: asyncio.Task | None = None
        try:
            with pytest.raises(TimeoutError):
                await asyncio.wait_for(scheduler.connect(proxy.url), timeout=0.05)
            assert scheduler._redis is not None
            for _ in range(3):
                await _raw_task(redis_client, stream)
            scheduler._running = True
            worker = asyncio.create_task(scheduler._run_persistent_worker())

            await _wait_until(lambda: len(executions) == 3)
            assert len(executions) == 3
        finally:
            scheduler._running = False
            if worker is not None:
                worker.cancel()
                await asyncio.gather(worker, return_exceptions=True)
            await redis_client.delete(stream)
            if scheduler._redis is not None:
                await scheduler._redis.aclose()
            await proxy.stop()


# ---------------------------------------------------------------------------
# Stream reaper
# ---------------------------------------------------------------------------


class TestReaperMissingGroup:
    async def test_missing_group_is_not_logged_as_an_error(self, redis_client, caplog):
        event_stream, event_group = _names('evt_no_group')
        bus = await _make_bus(event_stream, event_group)
        task_stream, task_group = _names('task_no_group')
        scheduler = await _make_scheduler(task_stream, task_group)
        try:
            await redis_client.delete(event_stream)
            await _raw_event(redis_client, event_stream, 'waiting')
            await redis_client.delete(task_stream)
            await _raw_task(redis_client, task_stream)

            with caplog.at_level(logging.ERROR):
                assert await bus.reclaim_pending_events(min_idle_ms=0) == 0
                assert await bus.prune_dead_consumers(0) == 0
                assert await scheduler.reclaim_pending_tasks(min_idle_ms=0) == 0
                assert await scheduler.prune_dead_consumers(0) == 0

            assert not [
                record for record in caplog.records if record.levelno >= logging.ERROR
            ]
        finally:
            await redis_client.delete(event_stream)
            await redis_client.delete(task_stream)
            await bus.disconnect()
            if scheduler._redis is not None:
                await scheduler._redis.aclose()


class TestGroupHelperAndReaperErrors:
    async def test_asking_for_a_group_that_exists_creates_nothing(self, redis_client):
        stream, group = _names('helper_twice')
        try:
            assert await ensure_consumer_group(redis_client, stream, group) is True
            assert await ensure_consumer_group(redis_client, stream, group) is False
        finally:
            await redis_client.delete(stream)

    async def test_a_reaper_error_other_than_a_missing_group_is_still_logged(
        self, caplog
    ):
        class _Refusing:
            async def xautoclaim(self, *args, **kwargs):
                raise aioredis.ResponseError('ERR something else')

        with caplog.at_level(logging.ERROR):
            claimed = await xautoclaim_messages(
                _Refusing(),  # type: ignore[arg-type]
                'stream',
                'group',
                'consumer',
                min_idle_ms=0,
            )

        assert claimed == []
        assert [r for r in caplog.records if r.levelno >= logging.ERROR]

    async def test_event_loop_keeps_going_when_the_group_cannot_be_recreated_yet(
        self, redis_client, monkeypatch
    ):
        stream, group = _names('evt_recreate_fails')
        bus = await _make_bus(stream, group)
        received: list[str] = []

        async def handler(payload: EventPayload) -> None:
            received.append(payload.item_name)

        bus._listeners[SystemEvent.ITEM_CREATED.value] = [(handler, 100, None)]
        real = event_bus_module.ensure_consumer_group
        failures: list[int] = []

        async def flaky(*args, **kwargs):
            if not failures:
                failures.append(1)
                raise aioredis.ConnectionError('still down')
            return await real(*args, **kwargs)

        monkeypatch.setattr(event_bus_module, 'ensure_consumer_group', flaky)
        try:
            await bus.start_listener()
            await asyncio.sleep(0.05)
            await redis_client.delete(stream)
            with patch.object(settings, 'TESTING', False):
                await bus.emit(
                    SystemEvent.ITEM_CREATED,
                    TenantEventPayload(organization_id='org-1', item_name='late'),
                )

            await _wait_until(lambda: received == ['late'])
            assert failures
        finally:
            await redis_client.delete(stream)
            await bus.disconnect()

    async def test_worker_keeps_going_when_the_group_cannot_be_recreated_yet(
        self, redis_client, monkeypatch
    ):
        stream, group = _names('task_recreate_fails')
        scheduler = await _make_scheduler(stream, group)
        executions: list[str] = []

        async def handler(payload: dict | None = None) -> None:
            executions.append('ran')

        scheduler.register(
            name='t',
            interval=timedelta(hours=1),
            handler=handler,
            module_name='mod',
            is_persistent=True,
        )
        real = scheduler_module.ensure_consumer_group
        failures: list[int] = []

        async def flaky(*args, **kwargs):
            if not failures:
                failures.append(1)
                raise aioredis.ConnectionError('still down')
            return await real(*args, **kwargs)

        monkeypatch.setattr(scheduler_module, 'ensure_consumer_group', flaky)
        scheduler._running = True
        worker = asyncio.create_task(scheduler._run_persistent_worker())
        try:
            await asyncio.sleep(0.05)
            await redis_client.delete(stream)
            await scheduler.enqueue('mod.t')

            await _wait_until(lambda: len(executions) == 1)
            assert failures
        finally:
            scheduler._running = False
            worker.cancel()
            await asyncio.gather(worker, return_exceptions=True)
            await redis_client.delete(stream)
            assert scheduler._redis is not None
            await scheduler._redis.aclose()


# ---------------------------------------------------------------------------
# NotificationHub
# ---------------------------------------------------------------------------


class TestNotificationListenerRecovers:
    async def test_down_at_startup_receives_a_published_notification_later(
        self, redis_client, monkeypatch
    ):
        proxy = _RedisProxy(REDIS_URL)
        local_hub = NotificationHub()
        fake = _FakeWS()
        user_id = f'user-{uuid.uuid4().hex}'
        monkeypatch.setattr(websocket_module.settings, 'REDIS_URL', proxy.url)
        monkeypatch.setattr(websocket_module, 'LISTEN_RETRY_PAUSE_SECONDS', 0.05)
        listener: asyncio.Task | None = None
        try:
            await local_hub.connect_redis()
            await local_hub.connect(fake, user_id)  # type: ignore[arg-type]
            listener = asyncio.create_task(local_hub.listen_redis())
            await asyncio.sleep(0.2)
            assert not listener.done()

            await proxy.start()
            await _publish_until_received(
                redis_client, user_id, fake, {'kind': 'notification'}
            )
            await _stop_listener(listener)
            listener = None
        finally:
            if listener is not None and not listener.done():
                listener.cancel()
                await asyncio.gather(listener, return_exceptions=True)
            await local_hub.disconnect_redis()
            await proxy.stop()

    async def test_restart_under_a_running_backend_reaches_the_socket_again(
        self, redis_client, monkeypatch
    ):
        proxy = _RedisProxy(REDIS_URL)
        await proxy.start()
        local_hub = NotificationHub()
        fake = _FakeWS()
        user_id = f'user-{uuid.uuid4().hex}'
        monkeypatch.setattr(websocket_module.settings, 'REDIS_URL', proxy.url)
        monkeypatch.setattr(websocket_module, 'LISTEN_RETRY_PAUSE_SECONDS', 0.05)
        listener: asyncio.Task | None = None
        try:
            await local_hub.connect_redis()
            await local_hub.connect(fake, user_id)  # type: ignore[arg-type]
            listener = asyncio.create_task(local_hub.listen_redis())
            await _publish_until_received(
                redis_client, user_id, fake, {'kind': 'before'}
            )

            await proxy.stop()
            await asyncio.sleep(0.2)
            assert not listener.done()
            await proxy.start()

            await _publish_until_received(
                redis_client, user_id, fake, {'kind': 'after'}
            )
            await _stop_listener(listener)
            listener = None
        finally:
            if listener is not None and not listener.done():
                listener.cancel()
                await asyncio.gather(listener, return_exceptions=True)
            await local_hub.disconnect_redis()
            await proxy.stop()

    async def test_cancelling_listener_during_outage_ends_it_quietly(
        self, monkeypatch, caplog
    ):
        proxy = _RedisProxy(REDIS_URL)
        local_hub = NotificationHub()
        monkeypatch.setattr(websocket_module.settings, 'REDIS_URL', proxy.url)
        monkeypatch.setattr(websocket_module, 'LISTEN_RETRY_PAUSE_SECONDS', 0.05)
        try:
            await local_hub.connect_redis()
            with caplog.at_level(logging.ERROR):
                listener = asyncio.create_task(local_hub.listen_redis())
                await asyncio.sleep(0.2)
                assert not listener.done()
                await _stop_listener(listener)

            assert not [
                record for record in caplog.records if record.levelno >= logging.ERROR
            ]
        finally:
            await local_hub.disconnect_redis()
            await proxy.stop()


class _ScriptedPubSub:
    """A pub/sub that hands out the given messages and then ends the stream."""

    def __init__(self, messages: list[dict]) -> None:
        self._messages = messages

    async def psubscribe(self, *patterns: str) -> None:
        pass

    async def listen(self):
        for message in self._messages:
            yield message

    async def punsubscribe(self) -> None:
        pass

    async def close(self) -> None:
        pass


class TestNotificationListenerRouting:
    async def test_listener_without_a_redis_connection_returns_at_once(self):
        await asyncio.wait_for(NotificationHub().listen_redis(), timeout=1)

    async def test_listener_routes_by_user_and_skips_what_is_not_a_notification(
        self, monkeypatch
    ):
        prefix = websocket_module.USER_CHANNEL_PREFIX
        local_hub = NotificationHub()
        fake = _FakeWS()
        await local_hub.connect(fake, 'u1')  # type: ignore[arg-type]
        scripted = _ScriptedPubSub(
            [
                {'type': 'psubscribe', 'channel': f'{prefix}*', 'data': 1},
                {'type': 'pmessage', 'channel': 'elsewhere:u1', 'data': '{"x": 0}'},
                {'type': 'pmessage', 'channel': f'{prefix}u1', 'data': '{"x": 1}'},
                {'type': 'pmessage', 'channel': f'{prefix}u1', 'data': 'plain text'},
                {'type': 'pmessage', 'channel': f'{prefix}u1', 'data': None},
                {'type': 'pmessage', 'channel': f'{prefix}other', 'data': '{"x": 2}'},
            ]
        )
        local_hub._redis = SimpleNamespace(pubsub=lambda: scripted)  # type: ignore[assignment]
        monkeypatch.setattr(websocket_module, 'LISTEN_RETRY_PAUSE_SECONDS', 60)

        listener = asyncio.create_task(local_hub.listen_redis())
        loop = asyncio.get_running_loop()
        deadline = loop.time() + 3
        while len(fake.received) < 3 and loop.time() < deadline:
            await asyncio.sleep(0.01)
        await _stop_listener(listener)

        assert fake.received == [
            {'x': 1},
            {'message': 'plain text'},
            {'message': 'None'},
        ]
