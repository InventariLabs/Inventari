import asyncio
import json
from contextlib import suppress
from typing import Any, cast

import jwt
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.config import settings
from app.core.logging import get_logger
from app.core.token_blacklist import token_blacklist
from app.services.identity_service import resolve_notification_user

logger = get_logger(__name__)

router = APIRouter()

USER_CHANNEL_PREFIX = 'notifications:user:'

#: How often an open socket re-asks whether its credential is still good.
#: The handler checks the credential again at this cadence, so a session revoked
#: while the socket is open stops receiving notifications at the next check,
#: not only when the client happens to disconnect.
REVALIDATE_EVERY_SECONDS = 30.0

#: The subprotocol a client offers just ahead of its access token. The browser
#: WebSocket API cannot set an ``Authorization`` header, but the subprotocols
#: it offers travel in the ``Sec-WebSocket-Protocol`` header — a header, which
#: access logs leave out, where the query string goes into every one of them.
BEARER_SUBPROTOCOL = 'bearer'

#: How long the notification listener rests between subscription attempts
#: while Redis is unreachable, so an outage is waited out without a spin.
LISTEN_RETRY_PAUSE_SECONDS = 1.0


class NotificationHub:
    """Manages WebSocket connections + Redis Pub/Sub for real-time notifications.

    Rooms are keyed by user id so each delivery is scoped to a single recipient
    (no cross-user leak). The hub subscribes to ``notifications:user:*`` and
    forwards each message to every socket registered for the matching user.
    """

    def __init__(self) -> None:
        self._redis: Redis | None = None
        self._connections: dict[str, set[WebSocket]] = {}

    async def connect_redis(self) -> None:
        self._redis = Redis.from_url(settings.REDIS_URL, decode_responses=True)

    async def disconnect_redis(self) -> None:
        if self._redis:
            await self._redis.close()

    async def connect(
        self, websocket: WebSocket, user_id: str, subprotocol: str | None = None
    ) -> None:
        await websocket.accept(subprotocol=subprotocol)
        self._connections.setdefault(user_id, set()).add(websocket)

    async def disconnect(self, websocket: WebSocket, user_id: str) -> None:
        if user_id in self._connections:
            self._connections[user_id].discard(websocket)
            if not self._connections[user_id]:
                del self._connections[user_id]

    async def broadcast(self, user_id: str, data: dict[str, Any]) -> None:
        """Push a message to all WebSocket connections for a user."""
        if user_id not in self._connections:
            return
        dead: list[WebSocket] = []
        for ws in self._connections[user_id]:
            try:
                await ws.send_json(data)
            except Exception:  # noqa: BLE001 — WebSocket send may fail on disconnected clients; must not crash the broadcast loop
                dead.append(ws)
        for ws in dead:
            await self.disconnect(ws, user_id)

    async def listen_redis(self) -> None:
        """Listen for Redis Pub/Sub messages and broadcast to WebSocket clients.

        A subscription lost to a Redis outage or restart is made again after a
        pause, until shutdown cancels this task.
        """
        if not self._redis:
            return
        while True:
            pubsub = self._redis.pubsub()
            try:
                await pubsub.psubscribe(f'{USER_CHANNEL_PREFIX}*')
                async for message in pubsub.listen():
                    if message['type'] != 'pmessage':
                        continue
                    channel = message['channel']
                    if not channel.startswith(USER_CHANNEL_PREFIX):
                        continue
                    user_id = channel[len(USER_CHANNEL_PREFIX) :]
                    try:
                        data = json.loads(message['data'])
                    except (json.JSONDecodeError, TypeError):
                        data = {'message': str(message.get('data', ''))}
                    await self.broadcast(user_id, data)
            except asyncio.CancelledError:
                break
            except (RedisError, OSError) as exc:
                logger.warning(
                    '[NotificationHub] Redis subscription lost (%s); retrying.',
                    exc,
                )
            finally:
                # Cleanup must never raise during shutdown.
                with suppress(Exception):
                    await pubsub.punsubscribe()
                    await pubsub.close()
            try:
                await asyncio.sleep(LISTEN_RETRY_PAUSE_SECONDS)
            except asyncio.CancelledError:
                break


hub = NotificationHub()


async def _credential_is_live(token: str, payload: dict[str, Any]) -> bool:
    """Everything the HTTP paths ask of an access token, asked here too.

    The socket checked the per-token blacklist and nothing else, so it missed
    both markers the HTTP flow honours: the credential-change one (a token
    minted before a password reset opened a socket the reset was supposed to
    have ended) and the session family (reuse detection and logout).
    """
    if await token_blacklist.is_revoked(token):
        return False

    user_id = str(payload.get('sub') or '')
    if not user_id:
        return False

    if await token_blacklist.is_issued_before_credential_change(
        user_id, payload.get('iat')
    ):
        return False

    return not await token_blacklist.is_user_revoked(
        user_id, str(payload.get('sid') or '')
    )


async def _close_when_credential_dies(
    websocket: WebSocket, token: str, payload: dict[str, Any]
) -> None:
    """Close the socket once its credential stops being good.

    Closing from here makes the reader's ``receive_text()`` raise, which
    unwinds the handler and deregisters the socket — no second copy of the
    teardown, and no cancelling a receive that is mid-flight.
    """
    while True:
        await asyncio.sleep(REVALIDATE_EVERY_SECONDS)
        if await _credential_is_live(token, payload):
            continue
        logger.info('WS: closing a socket whose credential was revoked.')
        try:
            await websocket.close(code=4001, reason='Token revoked')
        except RuntimeError:
            # Already closing from the other side; nothing left to do.
            pass
        return


def _offered_token(websocket: WebSocket) -> str:
    """The access token offered as the subprotocol that follows ``bearer``."""
    offered = list(websocket.scope.get('subprotocols') or [])
    if len(offered) == 2 and offered[0] == BEARER_SUBPROTOCOL:
        return cast(str, offered[1])
    return ''


async def _refuse(
    websocket: WebSocket,
    code: int,
    reason: str,
    subprotocol: str | None = None,
) -> None:
    """Finish the handshake, then close with a code the browser can read.

    A close sent before ``accept`` is not a WebSocket close: the handshake is
    answered with HTTP 403 and the browser reports 1006. A client that reads
    1006 as a dropped connection then retries a dead credential forever, and
    the close code never leaves the server. Accepting first turns the refusal
    into a close frame whose code the client can act on.
    """
    await websocket.accept(subprotocol=subprotocol)
    await websocket.close(code=code, reason=reason)


@router.websocket('/ws/notifications')
async def notifications_ws(websocket: WebSocket) -> None:
    """WebSocket endpoint for real-time notifications.

    The client offers two subprotocols, ``bearer`` and then its JWT access
    token, and the socket answers with ``bearer``. The token is not read from
    the query string, where uvicorn's own log and every proxy's access log
    would write it down on each connect, and those logs outlive the token by far.
    In a header it goes where every other API request already sends one.
    A ``token`` query parameter is not read: a client still putting it there
    is refused, so the address never becomes a way in again.

    Query params:
        org_id  — ignored; the WS room is always the authenticated user's id,
                  derived server-side from the user record (a client-supplied
                  org_id must not let a user join another user's room).

    Close codes:
        4001 — missing/invalid token, token revoked, or user record invalid.
        4003 — user is blocked.

    Every refusal completes the handshake before it closes, so the browser
    receives the code; a close before ``accept`` would reach it as 1006.
    """
    token = _offered_token(websocket)
    if not token:
        await _refuse(websocket, 4001, 'Missing token')
        return

    try:
        payload = jwt.decode(
            token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM]
        )
        user_id_claim: str | None = payload.get('sub')
        if not user_id_claim:
            await _refuse(websocket, 4001, 'Invalid token', BEARER_SUBPROTOCOL)
            return
        # The socket takes an access token, not a long-lived refresh one.
        if payload.get('type') != 'access':
            await _refuse(websocket, 4001, 'Invalid token', BEARER_SUBPROTOCOL)
            return
    except jwt.PyJWTError:
        await _refuse(websocket, 4001, 'Invalid token', BEARER_SUBPROTOCOL)
        return

    # Enforce token revocation (logout) on the WebSocket too: the HTTP
    # JWT path checks the blacklist, but the WS handler only decoded the JWT,
    # so a logged-out user could keep an open notification socket otherwise.
    if not await _credential_is_live(token, payload):
        await _refuse(websocket, 4001, 'Token revoked', BEARER_SUBPROTOCOL)
        return

    # Resolve the authoritative user from the user record instead of trusting
    # the client-supplied org_id query param. Done via a service helper so the
    # API layer never imports app.models / app.database directly, and the
    # session is short-lived (not held for the WS connection lifetime). The
    # helper also reports is_blocked so the WS can refuse blocked users.
    resolved_user_id, organization_id, is_blocked = await resolve_notification_user(
        user_id_claim
    )
    if resolved_user_id is None:
        await _refuse(websocket, 4001, 'Invalid user', BEARER_SUBPROTOCOL)
        return

    if organization_id is None:
        await _refuse(websocket, 4001, 'User has no organization', BEARER_SUBPROTOCOL)
        return

    # resolve_notification_user already rejects inactive users; also enforce
    # is_blocked here so a blocked-but-still-active user cannot subscribe.
    if is_blocked:
        await _refuse(websocket, 4003, 'User blocked', BEARER_SUBPROTOCOL)
        return

    user_id = str(resolved_user_id)

    await hub.connect(websocket, user_id, subprotocol=BEARER_SUBPROTOCOL)
    watchdog = asyncio.create_task(
        _close_when_credential_dies(websocket, token, payload)
    )
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        watchdog.cancel()
        await hub.disconnect(websocket, user_id)
