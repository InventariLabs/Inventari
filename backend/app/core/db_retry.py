"""Central retry for deadlocks, serialization failures and lost unique keys.

The database kills a transaction on a deadlock (``40P01``) or serialization
conflict (``40001``). Locks (ADR-020 and siblings) cannot exclude every two
paths locking the same rows in opposite orders, so the request is replayed.

So is a request that lost a unique key (``23505``) to another one. Two requests
for one thing both find nothing and both insert; the second insert waits for the
first to commit and is then refused. Replayed, it finds the row and answers as
the second of two presses does: the service's own refusal, or the write over
what is there.

A pure ASGI middleware, not a route wrapper: from FastAPI 0.141,
``include_router`` materialises route copies at match time, so wrapping the
original routes covers nothing included.

A replay is safe only if the failed attempt did nothing a rollback cannot
undo (mail, webhook, file, LLM bill, published event). Outbox rows are
exempt: they leave only after the commit. The places performing such effects
(:meth:`EventBus.emit`, email, file-storage writes, LLM clients, webhook
delivery) call :func:`mark_external_effect`, and a marked attempt is not
replayed.

Two more gates:

* **A started response** is never replayed: the caller holds half an answer.
* **A replayable body**: it is recorded as the first attempt reads it, under
  a byte cap from settings. A handler that never read it leaves the original
  channel intact for the retry.
"""

from __future__ import annotations

import asyncio
import random
from contextvars import ContextVar
from typing import TYPE_CHECKING

from app.core.logging import get_logger, redact_path_secrets

if TYPE_CHECKING:
    from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = get_logger(__name__)

#: ``unique_violation``: the key was taken while this transaction was writing it.
UNIQUE_VIOLATION = '23505'

#: The only codes worth a retry; anything else cannot succeed a second time or
#: must not be papered over.
RETRYABLE_SQLSTATES = frozenset({'40001', '40P01', UNIQUE_VIOLATION})

#: How a stale write is logged and retried. Not a SQLSTATE: the ORM raises
#: ``StaleDataError`` when a versioned row changed after it was read
#: (``app.core.edit_version``). On replay, an edit naming the copy it was made
#: on is refused with the current version; one naming none is applied.
STALE_WRITE = 'stale-write'

#: Every failure the middleware replays.
RETRYABLE_CODES = RETRYABLE_SQLSTATES | {STALE_WRITE}

#: Response header naming the number of attempts, sent only after a retry.
RETRY_ATTEMPTS_HEADER = 'x-db-retry-attempts'

#: Indirection for tests, so backoff is observable without waiting.
_sleep = asyncio.sleep


def sqlstate_of(exc: BaseException) -> str | None:
    """The SQLSTATE of *exc*, found through the wrapper chain.

    Every link is read for ``sqlstate`` (asyncpg) and ``pgcode`` (psycopg),
    since where the chain stops depends on the raising layer. A cycle ends the
    walk.
    """
    seen: BaseException | None = exc
    visited: set[int] = set()
    while seen is not None and id(seen) not in visited:
        visited.add(id(seen))
        code = getattr(seen, 'sqlstate', None) or getattr(seen, 'pgcode', None)
        if isinstance(code, str):
            return code
        seen = getattr(seen, 'orig', None) or seen.__cause__
    return None


def _stale_write_code(exc: BaseException) -> str | None:
    """``STALE_WRITE`` when *exc* is the ORM's refusal of a stale versioned write."""
    from sqlalchemy.orm.exc import StaleDataError

    return STALE_WRITE if isinstance(exc, StaleDataError) else None


class _RetryState:
    """One attempt's view of what forbids repeating it; ``taint_reason`` is
    logged when the answer is no.
    """

    __slots__ = ('taint_reason',)

    def __init__(self) -> None:
        self.taint_reason: str | None = None

    @property
    def tainted(self) -> bool:
        return self.taint_reason is not None


_retry_state: ContextVar[_RetryState | None] = ContextVar(
    'inventari_db_retry_state', default=None
)


def mark_external_effect(reason: str) -> None:
    """Say that the running request has done something a rollback cannot undo.

    A no-op outside a retried request (worker, script, test). A mark made in a
    thread with a copied context still lands: the state object is shared.
    """
    state = _retry_state.get()
    if state is not None and not state.tainted:
        state.taint_reason = reason


def _retry_delay_seconds(attempt: int) -> float:
    """Linear backoff plus jitter, so colliding requests do not meet again.

    Milliseconds suffice: Postgres has already waited out ``deadlock_timeout``.
    """
    from app.config import settings

    backoff = settings.DB_RETRY_BACKOFF_MS / 1000 * attempt
    jitter = random.uniform(0, settings.DB_RETRY_JITTER_MS / 1000)
    return backoff + jitter


class _RequestBody:
    """The request body, read once and replayed to every attempt.

    The first attempt reads through :meth:`live`, which records it up to the byte
    cap; later ones read :meth:`replay`, or the original channel if the body was
    never touched.
    """

    def __init__(self, receive: Receive, cap: int) -> None:
        self._receive = receive
        self._cap = cap
        self._messages: list[Message] = []
        self._bytes_seen = 0
        self._consumed_any = False
        self._complete = False
        self._unreplayable = False

    def live(self) -> Receive:
        """A channel that records the body as the first attempt reads it."""

        async def _receive() -> Message:
            message = await self._receive()
            if message['type'] == 'http.request':
                self._consumed_any = True
                self._bytes_seen += len(message.get('body', b''))
                if self._bytes_seen > self._cap:
                    # Past the cap: stop recording and refuse replay. The body still
                    # flows to the handler unchanged.
                    self._unreplayable = True
                else:
                    self._messages.append(message)
                if not message.get('more_body', False):
                    self._complete = True
            elif message['type'] == 'http.disconnect':
                self._unreplayable = True
            return message

        return _receive

    def replay(self) -> Receive:
        """A channel that serves the recorded body to a later attempt."""
        cursor = 0

        async def _receive() -> Message:
            nonlocal cursor
            if cursor < len(self._messages):
                message = self._messages[cursor]
                cursor += 1
                return message
            return {'type': 'http.disconnect'}

        return _receive

    def channel_for(self, attempt: int) -> Receive:
        if attempt == 1:
            return self.live()
        if not self._consumed_any:
            # Nothing was read; the original channel still holds the body.
            return self._receive
        return self.replay()

    @property
    def replayable(self) -> bool:
        if self._unreplayable:
            return False
        # A partially read body cannot be reconstructed.
        return self._complete or not self._consumed_any


class TransactionRetryMiddleware:
    """Replays a request the database aborted with one of ``RETRYABLE_SQLSTATES``,
    or a stale write.

    Registered in ``app.main`` right outside the body-size gate, and inside CORS,
    security headers and the performance log on purpose: a request keeps one
    request id, rate-limit count, performance record and set of headers.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope['type'] != 'http':
            await self.app(scope, receive, send)
            return

        from app.config import settings

        max_attempts = max(1, settings.DB_RETRY_MAX_ATTEMPTS)
        body = _RequestBody(receive, settings.DB_RETRY_MAX_BODY_BYTES)

        response_started = False
        attempts_used = 0

        async def _guarded_send(message: Message) -> None:
            nonlocal response_started
            if message['type'] == 'http.response.start':
                response_started = True
                if attempts_used > 1:
                    header = RETRY_ATTEMPTS_HEADER.encode()
                    message['headers'] = [
                        *message.get('headers', []),
                        (
                            header,
                            str(attempts_used).encode(),
                        ),
                    ]
            await send(message)

        attempt = 0
        while True:
            attempt += 1
            attempts_used = attempt
            state = _RetryState()
            token = _retry_state.set(state)
            try:
                await self.app(scope, body.channel_for(attempt), _guarded_send)
                return
            except Exception as exc:  # retried by SQLSTATE, anything else re-raised
                code = sqlstate_of(exc) or _stale_write_code(exc)
                retryable = (
                    code in RETRYABLE_CODES
                    and attempt < max_attempts
                    and not state.tainted
                    and not response_started
                    and body.replayable
                )
                if not retryable:
                    if (
                        code in RETRYABLE_CODES
                        and attempt < max_attempts
                        and state.tainted
                    ):
                        logger.warning(
                            '[DbRetry] Not retrying %s %s after %s: external '
                            'effect before the failure (%s)',
                            scope.get('method', '?'),
                            redact_path_secrets(scope.get('path', '?')),
                            code,
                            state.taint_reason,
                        )
                    raise
                delay = _retry_delay_seconds(attempt)
                logger.warning(
                    '[DbRetry] %s on %s %s (attempt %d/%d); replaying in %.0f ms',
                    code,
                    scope.get('method', '?'),
                    redact_path_secrets(scope.get('path', '?')),
                    attempt,
                    max_attempts,
                    delay * 1000,
                )
                await _sleep(delay)
            finally:
                _retry_state.reset(token)
