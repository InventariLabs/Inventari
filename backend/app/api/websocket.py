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

#: How often an open socket re-checks its credential, so a session revoked while the
#: socket is open stops receiving notifications at the next check.
REVALIDATE_EVERY_SECONDS = 30.0

#: The subprotocol a client offers just ahead of its access token. The browser WebSocket
#: API cannot set an ``Authorization`` header, but the subprotocols it offers travel in
#: a header, which access logs leave out, unlike the query string.
BEARER_SUBPROTOCOL = 'bearer'

#: How long the notification listener rests between subscription attempts while Redis is
#: unreachable.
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

    The token's own blacklist entry, the credential-change marker (a password reset ends
    every token minted before it) and the session family (reuse detection and logout).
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

    Closing from here makes the reader's ``receive_text()`` raise, which unwinds the
    handler and deregisters the socket, without a second copy of the teardown.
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

    A close sent before ``accept`` reaches the browser as HTTP 403 and code 1006, which
    a client reads as a dropped connection and retries forever with a dead credential.
    """
    await websocket.accept(subprotocol=subprotocol)
    await websocket.close(code=code, reason=reason)


@router.websocket('/ws/notifications')
async def notifications_ws(websocket: WebSocket) -> None:
    """WebSocket endpoint for real-time notifications.

    The client offers two subprotocols, ``bearer`` and then its JWT access token, and
    the socket answers with ``bearer``. A ``token`` query parameter is not read and a
    client that relies on it is refused: every access log would write it down, and those
    logs outlive the token by far.

    Query params:
        org_id  — ignored; the WS room is always the authenticated user's id,
                  derived server-side from the user record (a client-supplied
                  org_id must not let a user join another user's room).

    Close codes:
        4001 — missing/invalid token, token revoked, or user record invalid.
        4003 — user is blocked.

    Every refusal completes the handshake before it closes, so the browser receives the
    code (see ``_refuse``).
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

    # The blacklist is checked here too, or a logged-out user could open a notification
    # socket.
    if not await _credential_is_live(token, payload):
        await _refuse(websocket, 4001, 'Token revoked', BEARER_SUBPROTOCOL)
        return

    # The user comes from the user record, not from the client-supplied org_id. The
    # helper keeps app.models / app.database out of the API layer and its session short:
    # it is not held for the connection's lifetime.
    resolved_user_id, organization_id, is_blocked = await resolve_notification_user(
        user_id_claim
    )
    if resolved_user_id is None:
        await _refuse(websocket, 4001, 'Invalid user', BEARER_SUBPROTOCOL)
        return

    if organization_id is None:
        await _refuse(websocket, 4001, 'User has no organization', BEARER_SUBPROTOCOL)
        return

    # resolve_notification_user rejects inactive users; a blocked user can still be
    # active, so that is checked here.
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
