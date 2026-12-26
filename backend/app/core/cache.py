"""Redis-backed cache helper for rarely-changing endpoints.

Usage::

    data = await cache_get_or_set(
        f'org:{org_id}:modules', ttl=300, factory=lambda: compute_modules(org_id)
    )
    await cache_delete(f'org:{org_id}:modules')  # on write

Analytics read-models are many keys named after a per-organization version;
one ``INCR`` drops them all (:func:`org_query_key`,
:func:`cache_invalidate_org_queries`).
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any
from uuid import UUID

from app.core.logging import get_logger

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

    from redis.asyncio import Redis as RedisClient

logger = get_logger(__name__)

_redis: RedisClient | None = None


def set_cache_redis(redis_instance: RedisClient) -> None:
    """Inject the Redis connection (called during app startup)."""
    global _redis
    _redis = redis_instance


def org_query_version_key(org_id: UUID) -> str:
    """Cache key holding *org_id*'s current analytics query version.

    No TTL on purpose: an expired counter would restart lower and old entries
    could be found again. ``allkeys-lru`` may still evict it; accepted, since old
    entries die on their own TTL (300 s for analytics), so an answer is at most
    that stale.
    """
    return f'org:{org_id}:query_version'


async def _org_query_version(org_id: UUID) -> int:
    """Version to name *org_id*'s analytics cache entries with.

    0 without Redis, before any invalidation, or when the read fails: a Redis
    hiccup must degrade a query to recomputing, never to an error.
    """
    if _redis is None:
        return 0
    try:
        raw = await _redis.get(org_query_version_key(org_id))
    except Exception:  # noqa: BLE001 — cache read must never break the endpoint
        logger.debug('Cache version read failed for org %s', org_id)
        return 0
    if raw is None:
        return 0
    try:
        return int(raw)
    except (TypeError, ValueError):
        logger.debug('Cache version for org %s is not a number: %r', org_id, raw)
        return 0


async def org_query_key(org_id: UUID, query_name: str) -> str:
    """The cache key of a per-organization analytics query, under the current
    version: ``org:{org_id}:query:v{n}:{query_name}``.

    Entries of older versions are not deleted; they are unreachable and expire on
    their TTL (300 s for analytics read-models).
    """
    version = await _org_query_version(org_id)
    return f'org:{org_id}:query:v{version}:{query_name}'


def _serialize(value: Any) -> str:
    """JSON-encode *value*, handling Pydantic models.

    Lists of models need ``mode='json'`` for UUIDs and datetimes. An encoding
    error would be swallowed by the guarded cache write and leave the cache
    silently empty, hence ``default=str``: a slightly lossy entry beats none.
    """
    if hasattr(value, 'model_dump_json'):
        return value.model_dump_json()  # type: ignore[no-any-return]
    if isinstance(value, list) and value and hasattr(value[0], 'model_dump_json'):
        return json.dumps([item.model_dump(mode='json') for item in value])
    return json.dumps(value, default=str)


def _deserialize(raw: str) -> Any:
    """Inverse of :func:`_serialize`: models come back as plain dicts and lists, to
    ``model_validate`` by the caller.
    """
    return json.loads(raw)


async def cache_get_or_set(
    key: str,
    ttl: int,
    factory: Callable[[], Awaitable[Any]],
    *,
    deserializer: Callable[[str], Any] | None = None,
) -> Any:
    """Get value from cache, or compute and store it.

    *ttl* is in seconds. *deserializer* (e.g. ``MyDTO.model_validate_json``)
    turns the cached JSON into a typed object; without it the raw decoded value
    is returned.
    """
    if _redis is None:
        return await factory()

    try:
        cached = await _redis.get(key)
        if cached is not None:
            return deserializer(cached) if deserializer else _deserialize(cached)  # type: ignore[arg-type]
    except Exception:  # noqa: BLE001 — cache read must never break the endpoint
        logger.debug('Cache read failed for %s', key)

    value = await factory()

    try:
        await _redis.set(key, _serialize(value), ex=ttl)
    except Exception:  # noqa: BLE001 — cache write must never break the endpoint
        logger.debug('Cache write failed for %s', key)

    return value


async def cache_delete(*keys: str) -> None:
    """Delete one or more cache keys (for invalidation on write)."""
    if _redis is None:
        return
    try:
        await _redis.delete(*keys)
    except Exception:  # noqa: BLE001 — invalidation is best-effort
        logger.debug('Cache delete failed for %s', keys)


async def cache_delete_standalone(*keys: str) -> None:
    """Delete cache keys from a process that never ran the app lifespan.

    A CLI command has no injected client, so :func:`cache_delete` would silently
    do nothing and the app would serve stale answers until the TTL. A short-lived
    connection from ``REDIS_URL`` is opened then. Failures are logged and
    swallowed: the write has committed.
    """
    if _redis is not None:
        await cache_delete(*keys)
        return
    try:
        from redis.asyncio import Redis

        from app.config import settings

        client = Redis.from_url(settings.REDIS_URL)
        try:
            await client.delete(*keys)
        finally:
            await client.aclose()
    except Exception:  # noqa: BLE001 — invalidation is best-effort
        logger.debug('Standalone cache delete failed for %s', keys)


async def cache_invalidate_org_queries(org_id: UUID) -> None:
    """Invalidate every cached analytics query of *org_id*.

    One ``INCR`` of the version key, whatever the number of entries: the old ones
    become unreachable and expire.
    """
    if _redis is None:
        return
    try:
        await _redis.incr(org_query_version_key(org_id))
    except Exception:  # noqa: BLE001 — invalidation must never break writes
        logger.debug('Cache invalidate failed for org %s', org_id)
