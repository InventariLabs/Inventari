import asyncio
import json
import traceback
import uuid
from collections.abc import Callable
from contextlib import nullcontext
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any

import redis.asyncio as redis
from pydantic import ValidationError
from redis.exceptions import RedisError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.async_utils import maybe_await
from app.core.db_retry import mark_external_effect
from app.core.db_utils import transaction_scoped_info
from app.core.logging import get_logger
from app.core.posting_batch import current_batch

if TYPE_CHECKING:
    from redis.typing import EncodableT, FieldT

from app.config import settings
from app.core._event_deprecations import warn_if_deprecated
from app.core._event_types import (
    EventPayload,
    TenantEventPayload,
    _sa_json_default,
)
from app.core._redis_streams import (
    ensure_consumer_group,
    prune_consumers,
    xautoclaim_messages,
)
from app.core.contracts.events import (
    event_owner,
    get_payload_type,
    is_core_event,
    validate_event_payload,
)
from app.core.module_identity import (
    current_module,
    event_emission_refusal,
    module_scope,
)

logger = get_logger(__name__)

#: How long one handler may run before it is abandoned: the consumer loop waits
#: for handlers, so an unbounded one would stall every later event on this node.
HANDLER_TIMEOUT_S = 30.0

#: How long ``disconnect`` waits for the loop before cancelling it. Shorter than
#: the handler bound, so a stuck handler cannot hang a shutdown; its message is
#: unacknowledged and gets redelivered.
SHUTDOWN_DRAIN_S = 10.0

#: Runs of one handler for one event before it is given up on, the first included.
MAX_HANDLER_ATTEMPTS = 5

#: The wait before the first retry, doubled after each attempt (30 s, 1 min,
#: 2 min, 4 min): it outlasts a short outage and parks a broken handler in ~8 min.
RETRY_BASE_DELAY_S = 30.0


def retry_delay(attempts: int) -> timedelta:
    """How long to wait before running a handler that failed *attempts* times."""
    return timedelta(seconds=RETRY_BASE_DELAY_S * 2 ** (attempts - 1))


def handler_name(callback: Callable[..., Any]) -> str:
    """``module.qualname`` of a function, its name in the delivery log."""
    module = getattr(callback, '__module__', '?')
    return f'{module}.{getattr(callback, "__qualname__", repr(callback))}'


def _organization_uuid(payload: EventPayload | None) -> uuid.UUID | None:
    """The payload's tenant as a UUID, or None when it has none or it does not
    parse.

    Such a failure is still recorded, the payload keeping the raw value, but no
    organization's admins can be told.
    """
    org_id = getattr(payload, 'organization_id', None)
    if not org_id:
        return None
    try:
        return uuid.UUID(str(org_id))
    except ValueError:
        return None


# Once-per-process flag for the no-Redis local-dispatch fallback warning.
_fallback_warned = False

# Once-per-name flags for the unregistered-event fail-open warning.
_unregistered_warned: set[str] = set()


# A rollback also drops the events buffered in TESTING, and a savepoint's only
# those buffered inside it. Otherwise the next ``flush_pending`` on the session
# would announce a write that never happened.
transaction_scoped_info('_pending_outbox_events')


def _warn_fallback_once() -> None:
    global _fallback_warned
    if not _fallback_warned:
        _fallback_warned = True
        logger.warning(
            '[EventBus] Redis stream unavailable — events are dispatched '
            'in-process only. Other nodes will NOT see them (fail-open).'
        )


def _payload_to_json_dict(payload: EventPayload) -> dict[str, Any]:
    """Normalize a payload to a JSON-safe dict (UUID/datetime → str)."""
    normalized: dict[str, Any] = json.loads(
        json.dumps(payload.model_dump(), default=_sa_json_default)
    )
    return normalized


def _validate_against_registry(event: str, payload: EventPayload) -> EventPayload:
    """Validate/coerce *payload* against the registered contract.

    Every emit passes through here. A payload that fails its contract raises
    ``EventValidationError`` at the emitter. An unregistered name passes
    unvalidated with one warning per name, so custom module events still flow.
    """
    payload_type = get_payload_type(event)
    if payload_type is None:
        if event not in _unregistered_warned:
            _unregistered_warned.add(event)
            logger.warning(
                '[EventBus] No payload contract registered for %s — '
                'emitting unvalidated (fail-open for one release).',
                event,
            )
        return payload
    if isinstance(payload, payload_type):
        return payload
    return validate_event_payload(event, payload.model_dump())


class EventBus:
    """
    Asynchronous event bus for inter-module communication, over Redis Streams.

    A consumer group hands each message to one worker. Delivery is
    **at-least-once**: the worker acknowledges after the handlers have run, and
    :meth:`reclaim_pending_events` brings back what was interrupted before that.

    A handler that raises, or outlasts ``HANDLER_TIMEOUT_S``, is written to the
    delivery log. The retry worker (``app.core.event_delivery_retry``) runs that
    handler alone, up to ``MAX_HANDLER_ATTEMPTS`` runs in all with doubling
    backoff, then parks it as ``dead`` and warns the organization's admins (the
    instance's superusers for an event of no organization).

    **The handler contract.** A handler may run more than once for one event, so
    it must be idempotent: raise *before* its side effect, or look the effect up
    by the event's own ids before creating it.
    """

    def __init__(self) -> None:
        self._listeners: dict[
            str, list[tuple[Callable[..., Any], int, str | None]]
        ] = {}

        self._redis: redis.Redis | None = None
        self._node_id = str(uuid.uuid4())
        self._stream_name = settings.REDIS_STREAM_NAME
        self._group_name = 'inventari_workers'
        self._listen_task: asyncio.Task[Any] | None = None
        #: Each subscribed callback's name in the delivery log.
        self._handler_names: dict[Callable[..., Any], str] = {}
        #: The module that subscribed a callback. Dispatch restores it, so the
        #: handler runs as that module whoever emitted; None for the core.
        self._handler_modules: dict[Callable[..., Any], str | None] = {}
        #: Session factory of the delivery log; None means the application's own
        #: (tests point a bus at theirs).
        self._session_factory: Any = None
        #: Set by ``disconnect`` so the loop finishes the message it holds.
        self._stopping = False

    async def connect(self, redis_url: str) -> None:
        """Connect to Redis and ensure stream group exists."""
        # Chosen here, not only at import: the workers are forked from one
        # process that imported this bus, and each needs its own consumer name.
        self._node_id = str(uuid.uuid4())
        try:
            self._redis = redis.from_url(redis_url, decode_responses=True)
            logger.info('[EventBus] Connected to Redis (Node: %s)', self._node_id)
            await ensure_consumer_group(
                self._redis, self._stream_name, self._group_name
            )
        except (RedisError, OSError) as e:
            logger.error('[EventBus] Failed to connect to Redis: %s', e)

    def subscribe(
        self,
        event: str,
        callback: Callable[[EventPayload], Any],
        priority: int = 100,
        *,
        org_filter: str | None = None,
        name: str | None = None,
    ) -> None:
        """Subscribe to a system event (local dispatch).

        ``org_filter``: skip the listener at dispatch for payloads of another
        ``organization_id``, or of none.

        ``name``: the handler's name in the delivery log, for a *callback* that
        is a closure around the real one. Defaults to *callback*'s own.
        """
        self._handler_names[callback] = name or handler_name(callback)
        self._handler_modules[callback] = current_module()
        if event not in self._listeners:
            self._listeners[event] = []

        self._listeners[event].append((callback, priority, org_filter))
        self._listeners[event].sort(key=lambda x: x[1])

        event_name = str(event)
        logger.debug(
            '[EventBus] Subscribed to %s: %s (priority: %s)',
            event_name,
            callback.__name__,
            priority,
        )

    async def _safe_execute(
        self, callback: Callable[..., Any], **kwargs: Any
    ) -> str | None:
        """Run a callback; return what went wrong, or None when nothing did."""
        try:
            await maybe_await(callback, **kwargs)
        except Exception as e:  # noqa: BLE001 — failing event callbacks must never break the main flow
            logger.error(
                '[EventBus] Error in callback %s for event: %s', callback.__name__, e
            )
            logger.error(traceback.format_exc())
            return f'{type(e).__name__}: {e}'
        return None

    async def _run_handler(
        self, event: str, callback: Callable[..., Any], **kwargs: Any
    ) -> str | None:
        """Run one handler, bounded in time; return its failure, or None.

        Past ``HANDLER_TIMEOUT_S`` the handler is abandoned, which counts as a
        failure. Halfway there a warning names it: handlers run in sequence, so
        one slow subscriber delays every later event on this node.
        """
        name = getattr(callback, '__name__', repr(callback))
        slow_warning = asyncio.get_running_loop().call_later(
            HANDLER_TIMEOUT_S / 2,
            logger.warning,
            '[EventBus] Handler %s for %s has been running for %ss (bound: '
            '%ss) — handlers run in sequence, so every later event on this '
            'node waits behind it',
            name,
            event,
            HANDLER_TIMEOUT_S / 2,
            HANDLER_TIMEOUT_S,
        )
        try:
            subscriber = self._handler_modules.get(callback)
            scope = module_scope(subscriber) if subscriber else nullcontext()
            with scope:
                return await asyncio.wait_for(
                    self._safe_execute(callback, **kwargs), HANDLER_TIMEOUT_S
                )
        except TimeoutError:
            logger.error(
                '[EventBus] Handler %s for %s exceeded %ss and was abandoned',
                name,
                event,
                HANDLER_TIMEOUT_S,
            )
            return f'Timed out after {HANDLER_TIMEOUT_S:g} s'
        finally:
            slow_warning.cancel()

    async def _execute_local(
        self,
        event: str,
        *,
        delivery_key: str | None = None,
        may_repeat: bool = False,
        **kwargs: Any,
    ) -> bool:
        """Run every matching local listener to completion, in priority order.

        The consumer loop acknowledges the message when this returns, so the
        handlers are awaited here, one by one: as background tasks they could
        be lost to a crash after the ACK, and would ignore the priority.

        ``delivery_key`` is the event's identity on a stream delivery; with it a
        failure goes to the delivery log
        (:class:`~app.models.event_delivery.EventDelivery`) for the retry
        worker. Without it (TESTING's inline dispatch, the no-Redis fallback) a
        failure is only logged. ``may_repeat`` says the event may have been
        delivered before (a reclaim, or a relay that re-published its row):
        handlers that already have a row are then skipped, being the retry
        worker's. Returns False when a failure could not be recorded, so the
        caller leaves the message pending.
        """
        if event not in self._listeners:
            return True

        payload = kwargs.get('payload')
        payload_org = getattr(payload, 'organization_id', None)
        taken_over = (
            await self._handlers_with_a_delivery_row(delivery_key)
            if delivery_key and may_repeat
            else set()
        )
        settled = True
        for callback, _, org_filter in self._listeners[event]:
            if org_filter is not None and (
                payload_org is None or str(payload_org) != org_filter
            ):
                continue
            if self.name_of(callback) in taken_over:
                continue
            error = await self._run_handler(event, callback, **kwargs)
            if error is not None and delivery_key is not None:
                recorded = await self._record_failure(
                    delivery_key, event, callback, payload, error
                )
                settled = settled and recorded
        return settled

    def name_of(self, callback: Callable[..., Any]) -> str:
        """The delivery-log name of a subscribed *callback*."""
        return self._handler_names.get(callback) or handler_name(callback)

    def find_handler(
        self, event: str, name: str, organization_id: str | None
    ) -> Callable[..., Any] | None:
        """The subscribed callback called *name* that would take this event.

        The retry worker's lookup. The tenant filter still applies, so a handler
        scoped to one organization is never retried with another's event.
        """
        for callback, _, org_filter in self._listeners.get(event, []):
            if self.name_of(callback) != name:
                continue
            if org_filter is not None and org_filter != organization_id:
                continue
            return callback
        return None

    async def run_handler(
        self, event: str, callback: Callable[..., Any], payload: EventPayload
    ) -> str | None:
        """Run one handler, bounded; return its failure, or None."""
        return await self._run_handler(event, callback, payload=payload)

    def _sessions(self) -> Any:
        if self._session_factory is not None:
            return self._session_factory
        from app.core import db_facade

        return db_facade.AsyncSessionLocal

    async def _handlers_with_a_delivery_row(self, delivery_key: str) -> set[str]:
        from sqlalchemy import select

        from app.models.event_delivery import EventDelivery

        factory = self._sessions()
        if factory is None:
            return set()
        try:
            async with factory() as db:
                rows = await db.execute(
                    select(EventDelivery.handler).where(
                        EventDelivery.event_id == delivery_key
                    )
                )
                return set(rows.scalars().all())
        except (SQLAlchemyError, OSError) as exc:
            logger.error('[EventBus] Could not read the delivery log: %s', exc)
            return set()

    async def _record_failure(
        self,
        delivery_key: str,
        event: str,
        callback: Callable[..., Any],
        payload: EventPayload | None,
        error: str,
    ) -> bool:
        """Write the failed handler to the delivery log for the retry worker.

        Returns False when the write failed: the caller then leaves the message
        unacknowledged, and reclaim brings the event back. With no database at
        all it returns True, and the failure is only logged.
        """
        from sqlalchemy.dialects.postgresql import insert

        from app.models.event_delivery import EventDelivery

        factory = self._sessions()
        if factory is None:
            logger.error(
                '[EventBus] No database to record the failure of %s for %s',
                self.name_of(callback),
                event,
            )
            return True
        stmt = (
            insert(EventDelivery)
            .values(
                id=uuid.uuid4(),
                event_id=delivery_key,
                event=event,
                handler=self.name_of(callback),
                organization_id=_organization_uuid(payload),
                payload=_payload_to_json_dict(payload) if payload else {},
                status='retrying',
                attempts=1,
                last_error=error,
                next_attempt_at=datetime.now(UTC) + retry_delay(1),
            )
            .on_conflict_do_nothing(constraint='uq_event_deliveries_event_handler')
        )
        try:
            # Its own session, so nothing of a caller's transaction is committed.
            async with factory() as db, db.begin():
                await db.execute(stmt)
        except (SQLAlchemyError, OSError, ValueError) as exc:
            logger.error(
                '[EventBus] Could not record the failure of %s for %s: %s',
                self.name_of(callback),
                event,
                exc,
            )
            return False
        return True

    async def emit(self, event: str, payload: EventPayload) -> None:
        """
        Emit an event.

        - **Redis connected**: a single XADD and no local dispatch, which would
          run the handlers twice. One consumer-group worker (possibly this node)
          runs them and then acknowledges.
        - **TESTING**: inline local dispatch, no stream.
        - **No Redis / Redis failure**: fail-open local dispatch, warned about
          once per process; other nodes miss the event.

        Handlers run *at least* once: a worker that dies before the ACK leaves
        the message for ``reclaim_pending_events``, which runs them again. A
        failing handler is retried and finally parked, as :class:`EventBus`
        says, but only on a stream delivery; the other two just log it.

        Two gaps:

        - ``emit`` is not transactional. A crash between the commit and the XADD
          loses the event, and an emit before a rollback announces something
          that did not happen. Where the event must agree with the transaction,
          use :meth:`emit_transactional`.
        - The stream is capped at ``EVENT_STREAM_MAXLEN``. A consumer offline
          until its backlog is trimmed loses those events, and nothing reports it.
        """
        # The effect survives a rollback, so a request whose transaction later
        # hits a deadlock must not be retried past this point.
        # ``emit_transactional`` does not mark: its event leaves the database
        # only after the commit.
        mark_external_effect(f'event-bus:emit:{event}')
        event_value = str(event)
        warn_if_deprecated(event_value)
        self._refuse_foreign_event(event_value)
        payload = _validate_against_registry(event_value, payload)
        logger.info('[EventBus] Emitting event: %s', event_value)

        if self._redis and not settings.TESTING:
            try:
                message_data: dict[FieldT, EncodableT] = {
                    'event': event_value,
                    # The event's identity in the delivery log, the same on
                    # every redelivery of this message.
                    'event_id': uuid.uuid4().hex,
                    'sender_id': self._node_id,
                    # The emitting module, so its faulty event can be traced;
                    # ``sender_id`` names only a node.
                    'module': current_module() or '',
                    'payload': json.dumps(
                        payload.model_dump(), default=_sa_json_default
                    ),
                }
                await self._redis.xadd(
                    self._stream_name,
                    message_data,
                    maxlen=settings.EVENT_STREAM_MAXLEN,
                    approximate=True,
                )
                return
            except (RedisError, OSError, ValueError) as e:
                logger.error('[EventBus] Failed to XADD to Redis: %s', e)
                _warn_fallback_once()
        elif not settings.TESTING:
            _warn_fallback_once()

        await self._execute_local(event, payload=payload)

    async def emit_transactional(
        self, db: AsyncSession, event: str, payload: EventPayload
    ) -> None:
        """Persist the event to the outbox in the CALLER'S transaction.

        The outbox relay publishes the row only after the commit, so a crash
        cannot lose the event and a rollback drops it. Use this for
        state-changing business operations.

        Call it BEFORE the commit, and :meth:`flush_pending` after it. In
        TESTING the event is buffered on the session instead, and
        ``flush_pending`` dispatches it inline, so handlers read committed state
        from their own sessions; in production that call does nothing.
        """
        event_value = str(event)
        warn_if_deprecated(event_value)
        self._refuse_foreign_event(event_value)
        payload = _validate_against_registry(event_value, payload)

        if settings.TESTING:
            pending = db.info.setdefault('_pending_outbox_events', [])
            pending.append((event_value, payload))
            return

        from app.models.event_outbox import EventOutbox

        org_id = getattr(payload, 'organization_id', None)
        row = EventOutbox(
            organization_id=uuid.UUID(str(org_id)) if org_id else None,
            event=event_value,
            payload=_payload_to_json_dict(payload),
            emitter_module=current_module(),
        )
        batch = current_batch(db)
        if batch is not None:
            # Written with the posting's other appended rows, before its commit.
            row.id = uuid.uuid4()
            batch.add(row)
            return
        db.add(row)
        await db.flush()

    def _refuse_foreign_event(self, event_name: str) -> None:
        """Refuse an emit into a namespace the current module does not own."""
        if current_module() is None:
            return
        from app.core.module_registry import module_registry

        refusal = event_emission_refusal(
            event_name,
            core_owned=is_core_event(event_name),
            runtime_owner=event_owner(event_name),
            known_modules={
                module.metadata.name for module in module_registry.get_all()
            },
        )
        if refusal is not None:
            raise ValueError(refusal)

    async def flush_pending(self, db: AsyncSession) -> None:
        """Dispatch events buffered by :meth:`emit_transactional` in TESTING.

        Call AFTER the surrounding ``db.commit()``. A no-op in production, where
        the outbox relay publishes.
        """
        pending: list[tuple[str, EventPayload]] = db.info.pop(
            '_pending_outbox_events', []
        )
        if not pending or not settings.TESTING:
            return
        # As the relay publishes: from the core, whatever request is running.
        # The right to emit was checked when the event was buffered.
        with module_scope(None):
            for event, payload in pending:
                await self.emit(event, payload)

    async def listen(self) -> None:
        """Read and handle stream events until ``disconnect`` stops the loop."""
        if not self._redis:
            return

        logger.info(
            '[EventBus] Listening for Stream events (Node: %s)...',
            self._node_id,
        )

        async def listen_stream() -> None:
            last_id = '>'
            while not self._stopping:
                try:
                    assert self._redis is not None
                    streams = await self._redis.xreadgroup(
                        self._group_name,
                        self._node_id,
                        {self._stream_name: last_id},
                        count=10,
                        block=1000,
                    )
                    if not streams:
                        continue

                    for _stream, messages in streams:  # type: ignore[str-unpack]
                        for msg_id, data in messages:  # type: ignore[str-unpack,union-attr]
                            # ACK only after the handlers: until then a crash is
                            # a redelivery (``reclaim_pending_events``), not a
                            # loss.
                            settled = await self._handle_stream_message(msg_id, data)  # type: ignore[arg-type]
                            if settled:
                                await self._redis.xack(
                                    self._stream_name, self._group_name, msg_id
                                )
                except asyncio.CancelledError:
                    break
                except redis.ResponseError as e:
                    if 'NOGROUP' not in str(e):
                        logger.error('[EventBus] Stream listen error: %s', e)
                        await asyncio.sleep(1)
                        continue
                    assert self._redis is not None
                    try:
                        if await ensure_consumer_group(
                            self._redis, self._stream_name, self._group_name
                        ):
                            logger.warning(
                                '[EventBus] Consumer group %s was missing on %s; '
                                'recreated.',
                                self._group_name,
                                self._stream_name,
                            )
                    except (RedisError, OSError) as retry_error:
                        logger.error(
                            '[EventBus] Could not recreate consumer group: %s',
                            retry_error,
                        )
                        await asyncio.sleep(1)
                except (RedisError, OSError, ValueError) as e:
                    logger.error('[EventBus] Stream listen error: %s', e)
                    await asyncio.sleep(1)

        await listen_stream()

    async def _handle_stream_message(
        self, msg_id: str, data: dict[str, Any], *, redelivered: bool = False
    ) -> bool:
        """Handle one stream message; True when it may be ACKed.

        False only when a handler failed and the failure could not be written to
        the delivery log: the message stays pending for reclaim.

        The sender's own messages are handled too: this is their only execution
        path, and the sender may be the sole live consumer. A name outside
        ``SystemEvent`` is a custom module event and is dispatched like any other.
        """
        event_name = data.get('event')
        payload_json = data.get('payload', '{}')

        payload: EventPayload | TenantEventPayload
        try:
            payload_data = json.loads(payload_json)
            if 'organization_id' in payload_data:
                payload = TenantEventPayload(**payload_data)
            else:
                payload = EventPayload(**payload_data)
        except (json.JSONDecodeError, ValidationError) as exc:
            # Acknowledged, because reclaim would redeliver it forever and it
            # will never parse. Emit checks the contract, but the sender may be
            # another node or version.
            logger.error(
                '[EventBus] Discarding unparseable payload for %s (%s): %s',
                event_name,
                msg_id,
                exc,
            )
            return True

        try:
            if event_name:
                # A message without an id falls back to the stream id, which is
                # stable across reclaims too.
                return await self._execute_local(
                    str(event_name),
                    payload=payload,
                    delivery_key=str(data.get('event_id') or msg_id),
                    # The relay re-publishes a row whose commit it did not see,
                    # so its messages can repeat as well.
                    may_repeat=redelivered or data.get('sender_id') == 'outbox-relay',
                )
            logger.warning('[EventBus] Stream message without event name: %s', msg_id)
        except (RedisError, OSError) as e:
            logger.error('[EventBus] Error processing stream message %s: %s', msg_id, e)
        return True

    async def reclaim_pending_events(
        self, min_idle_ms: int | None = None, count: int = 100
    ) -> int:
        """XAUTOCLAIM stale pending entries to this node and process them.

        Pending entries were read but never ACKed, e.g. by a consumer that
        crashed mid-handler; nothing else retries them. Returns how many were
        processed.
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
            label='EventBus',
        )

        reclaimed = 0
        for msg_id, data in messages:
            if data:
                reclaimed += 1
                if not await self._handle_stream_message(
                    msg_id, data, redelivered=True
                ):
                    continue  # still unrecorded — left pending for the next reclaim
            # Empty data = entry trimmed from the stream; the ACK drops the
            # dangling pending reference.
            await self._redis.xack(self._stream_name, self._group_name, msg_id)
        if reclaimed:
            logger.info('[EventBus] Reclaimed %d pending event(s)', reclaimed)
        return reclaimed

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
            label='EventBus',
        )

    async def disconnect(self) -> None:
        """Graceful shutdown: let the loop finish, then close Redis.

        The loop holds an unacknowledged message while its handlers run, so it
        is asked to stop and given ``SHUTDOWN_DRAIN_S``. A handler that outlasts
        that is cancelled; the node that reclaims its message runs the handlers
        again.
        """
        self._stopping = True
        if self._listen_task and not self._listen_task.done():
            try:
                await asyncio.wait_for(
                    asyncio.shield(self._listen_task), SHUTDOWN_DRAIN_S
                )
            except TimeoutError:
                logger.warning(
                    '[EventBus] Handlers still running after %ss — cancelling',
                    SHUTDOWN_DRAIN_S,
                )
                self._listen_task.cancel()
                try:
                    await self._listen_task
                except asyncio.CancelledError:
                    pass
            except asyncio.CancelledError:
                pass
        if self._redis:
            # This process's name is never used again. A consumer still holding
            # a cancelled message stays, so the reclaim can find it.
            await prune_consumers(
                self._redis,
                self._stream_name,
                self._group_name,
                min_idle_ms=0,
                only=self._node_id,
                label='EventBus',
            )
            await self._redis.aclose()
            self._redis = None
        self._stopping = False

    async def start_listener(self) -> None:
        """Start the background listener task (safe to call from lifespan)."""
        self._stopping = False
        self._listen_task = asyncio.create_task(self.listen())

    @property
    def is_listening(self) -> bool:
        return self._listen_task is not None and not self._listen_task.done()

    @property
    def is_connected(self) -> bool:
        return self._redis is not None

    @property
    def redis(self) -> redis.Redis | None:
        """The underlying Redis client (for shared use by core services only)."""
        return self._redis

    @property
    def stream_name(self) -> str:
        """The Redis stream events are published to (core services only)."""
        return self._stream_name


event_bus = EventBus()
