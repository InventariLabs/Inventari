from __future__ import annotations

from datetime import UTC, datetime
from typing import TYPE_CHECKING

import jwt

from app.core.logging import get_logger

if TYPE_CHECKING:
    from redis.asyncio import Redis as RedisClient

logger = get_logger(__name__)

_REDIS_AVAILABLE = False
try:
    import redis.asyncio as _aioredis  # noqa: F401
    from redis.exceptions import RedisError

    _REDIS_AVAILABLE = True
except ImportError:
    pass


class TokenBlacklist:
    """
    Redis-backed JWT access-token blacklist.

    Logout stores the access token for its remaining lifetime;
    ``get_current_user`` checks it on every request.

    In production (``DEBUG`` and ``TESTING`` off) every check that can deny
    access fails **closed** without Redis (the blacklist, the session-family
    marker, the credential-change marker), and writers raise rather than drop a
    revocation. Development and tests fail open.
    """

    PREFIX = 'token_blacklist:'

    def __init__(self) -> None:
        self._redis: RedisClient | None = None
        # Warn once per process: in fail-open mode every request would.
        self._warned_no_redis = False

    def set_redis(self, redis_instance: RedisClient) -> None:
        """Inject the Redis connection (called during app startup)."""
        self._redis = redis_instance
        self._warned_no_redis = False

    def _fail_closed(self) -> bool:
        """Return True when running in production mode (fail-closed)."""
        import os

        from app.config import settings

        testing_env = os.getenv('TESTING', '').lower() == 'true'
        return not settings.DEBUG and not settings.TESTING and not testing_env

    def _token_key(self, token: str) -> str:
        """Where a token's revocation is filed: under its ``jti``, if it has one.

        One token has many spellings (the decoder ignores padding after the
        signature), so its text is no identity. The claims are read unverified:
        callers verify a token before acting on it.
        """
        try:
            claims = jwt.decode(token, options={'verify_signature': False})
        except jwt.PyJWTError:
            claims = {}
        return f'{self.PREFIX}{claims.get("jti") or token}'

    def _lookup_keys(self, token: str) -> list[str]:
        """The ``jti`` key, then the text one an older entry may still be under."""
        return list(dict.fromkeys([self._token_key(token), f'{self.PREFIX}{token}']))

    async def revoke(self, token: str, expires_at: datetime) -> None:
        if self._redis is None:
            if self._fail_closed():
                raise RuntimeError(
                    '[TokenBlacklist] Redis unavailable in production — cannot revoke token.'
                )
            logger.warning(
                '[TokenBlacklist] Redis not available – token not revoked (fail-open).'
            )
            return

        now = datetime.now(tz=UTC)
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=UTC)

        ttl_seconds = int((expires_at - now).total_seconds())
        if ttl_seconds <= 0:
            return

        try:
            key = self._token_key(token)
            now_ts = str(int(now.timestamp()))
            # NX, not SETEX: the first revocation time must survive.
            # /auth/refresh forgives a replay within a grace window measured
            # from it, so a fresh timestamp would let a stolen cookie be
            # replayed for ever. The TTL comes from the token's own expiry.
            first_time = await self._redis.set(key, now_ts, ex=ttl_seconds, nx=True)
            if first_time:
                logger.info('[TokenBlacklist] Token revoked (TTL=%ds).', ttl_seconds)
            else:
                logger.info(
                    '[TokenBlacklist] Token was already revoked — keeping the '
                    'original revocation time.'
                )
        except RedisError as exc:
            if self._fail_closed():
                raise RuntimeError(
                    f'[TokenBlacklist] Failed to revoke token in production: {exc}'
                ) from exc
            logger.error('[TokenBlacklist] Failed to revoke token: %s', exc)

    async def is_revoked(self, token: str) -> bool:
        if self._redis is None:
            if self._fail_closed():
                logger.error(
                    '[TokenBlacklist] Redis unavailable in production – treating token as revoked (fail-closed).'
                )
                return True
            if not self._warned_no_redis:
                logger.warning(
                    '[TokenBlacklist] Redis not available – skipping revocation check (fail-open). '
                    'Logged once per process.'
                )
                self._warned_no_redis = True
            return False

        try:
            for key in self._lookup_keys(token):
                if await self._redis.exists(key):
                    return True
            return False
        except RedisError as exc:
            if self._fail_closed():
                logger.error(
                    '[TokenBlacklist] Error checking token blacklist in production: %s – treating as revoked.',
                    exc,
                )
                return True
            logger.error('[TokenBlacklist] Error checking token blacklist: %s', exc)
            return False

    async def get_revoked_at(self, token: str) -> datetime | None:
        """Return the UTC datetime when *token* was revoked, or ``None``."""
        if self._redis is None:
            return None
        try:
            for key in self._lookup_keys(token):
                val = await self._redis.get(key)
                if val is not None:
                    return datetime.fromtimestamp(int(val), tz=UTC)
            return None
        except (RedisError, ValueError, TypeError, OSError):
            return None

    async def revoke_user_family(self, user_id: str, session_id: str = '') -> None:
        """Revoke all tokens for a user+session pair (reuse detection).

        Other sessions of the user are unaffected; an empty *session_id* marks the
        whole user. Fail-closed in production: this is written when an attack is
        detected, so it raises rather than being dropped.
        """
        if self._redis is None:
            if self._fail_closed():
                raise RuntimeError(
                    '[TokenBlacklist] Redis unavailable in production — cannot '
                    'revoke the token family after reuse detection.'
                )
            logger.warning(
                '[TokenBlacklist] Redis not available – token family not '
                'revoked (fail-open).'
            )
            return
        try:
            key = (
                f'{self.PREFIX}user:{user_id}:{session_id}'
                if session_id
                else f'{self.PREFIX}user:{user_id}'
            )
            from app.config import settings

            ttl = settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60
            await self._redis.setex(key, ttl, '1')
            logger.info(
                '[TokenBlacklist] Token family revoked (user_id=%s, session_id=%s).',
                user_id,
                session_id or '*',
            )
        except RedisError as exc:
            if self._fail_closed():
                raise RuntimeError(
                    f'[TokenBlacklist] Failed to revoke the token family in '
                    f'production: {exc}'
                ) from exc
            logger.error('[TokenBlacklist] Failed to revoke family: %s', exc)

    async def mark_credentials_changed(self, user_id: str) -> None:
        """Invalidate every token issued for *user_id* before this moment.

        Not ``revoke_user_family``: nothing clears its user-wide key and the
        API-key flow honours it, so API keys would be locked out for the
        refresh-token lifetime, while ``/auth/refresh`` consults only the
        session key. A timestamp cuts exactly older tokens and lets the next
        login work.

        In production a marker that cannot be written raises, as in ``revoke``.
        """
        if self._redis is None:
            if self._fail_closed():
                raise RuntimeError(
                    '[TokenBlacklist] Redis unavailable in production — cannot '
                    'invalidate sessions after a credential change.'
                )
            logger.warning(
                '[TokenBlacklist] Redis not available – credential change not '
                'recorded, earlier sessions stay valid (fail-open).'
            )
            return
        try:
            from app.config import settings

            ttl = settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60
            # Sub-second on purpose: ``iat`` is whole seconds, so a token minted
            # in the same second compares as older (fail-closed).
            now_ts = str(datetime.now(tz=UTC).timestamp())
            await self._redis.setex(f'{self.PREFIX}credchg:{user_id}', ttl, now_ts)
            logger.info(
                '[TokenBlacklist] Credentials changed (user_id=%s) — '
                'earlier tokens invalidated.',
                user_id,
            )
        except RedisError as exc:
            if self._fail_closed():
                raise RuntimeError(
                    f'[TokenBlacklist] Failed to record credential change in '
                    f'production: {exc}'
                ) from exc
            logger.error('[TokenBlacklist] Failed to mark credential change: %s', exc)

    async def is_issued_before_credential_change(
        self, user_id: str, issued_at: float | None
    ) -> bool:
        """True when the credential predates the user's last credential change.

        A token without ``iat`` counts as older than any marker. ``issued_at`` is a
        float because an API key knows its creation time to the microsecond, and
        truncating would refuse one minted in the marker's second.

        Fails closed in production: only a marker that is *readable and absent*
        means the token survives.
        """
        if self._redis is None:
            if self._fail_closed():
                logger.error(
                    '[TokenBlacklist] Redis unavailable in production – treating '
                    'token as issued before a credential change (fail-closed).'
                )
                return True
            return False
        try:
            raw = await self._redis.get(f'{self.PREFIX}credchg:{user_id}')
        except (RedisError, OSError) as exc:
            if self._fail_closed():
                logger.error(
                    '[TokenBlacklist] Error reading credential-change marker in '
                    'production: %s – treating token as stale.',
                    exc,
                )
                return True
            return False
        if raw is None:
            return False
        try:
            changed_at = float(raw)
        except (TypeError, ValueError):
            # A corrupted marker means a reset happened: deny in production.
            return self._fail_closed()
        if issued_at is None:
            return True
        return issued_at < changed_at

    async def is_user_revoked(self, user_id: str, session_id: str = '') -> bool:
        """Check if a user+session token family has been revoked.

        Fails closed in production: reuse detection acts on this marker.
        """
        if self._redis is None:
            if self._fail_closed():
                logger.error(
                    '[TokenBlacklist] Redis unavailable in production – treating '
                    'token family as revoked (fail-closed).'
                )
                return True
            return False
        try:
            key = (
                f'{self.PREFIX}user:{user_id}:{session_id}'
                if session_id
                else f'{self.PREFIX}user:{user_id}'
            )
            return bool(await self._redis.exists(key))
        except RedisError as exc:
            if self._fail_closed():
                logger.error(
                    '[TokenBlacklist] Error checking revoked family in production: '
                    '%s – treating as revoked.',
                    exc,
                )
                return True
            return False

    async def clear_user_family(self, user_id: str, session_id: str = '') -> None:
        """Remove session-family revocation marker (e.g. on successful login)."""
        if self._redis is None:
            return
        try:
            key = (
                f'{self.PREFIX}user:{user_id}:{session_id}'
                if session_id
                else f'{self.PREFIX}user:{user_id}'
            )
            await self._redis.delete(key)
        except RedisError as exc:
            logger.warning(
                'Failed to clear family for %s/%s: %s',
                user_id,
                session_id or '*',
                exc,
            )


# Module-level singleton.
token_blacklist = TokenBlacklist()
