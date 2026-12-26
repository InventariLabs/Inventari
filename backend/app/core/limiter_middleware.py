"""Rate-limit middleware that sees through ``include_router``.

slowapi finds the handler through ``route.endpoint`` in ``app.routes``, where
FastAPI keeps each included router as one node without an endpoint. Every
routed path then counts as unknown and is exempt from the default limits.
``iter_route_contexts()`` flattens those nodes, at a regex match per candidate
route on each request.
"""

import asyncio
import time
from collections.abc import Callable, Iterable
from typing import Any

from fastapi.routing import iter_route_contexts
from slowapi import Limiter
from slowapi.middleware import SlowAPIMiddleware, _should_exempt, sync_check_limits
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.applications import Starlette
from starlette.middleware.base import RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import Response
from starlette.routing import BaseRoute
from starlette.routing import Match as RouteMatch
from starlette.types import Scope

from app.core import db_facade
from app.core.api_key_auth import load_issued_api_keys, resolve_api_key
from app.core.limiter import (
    refund_api_key_lookup,
    reserve_api_key_lookup,
    unverified_api_key,
)


def find_route_handler(
    routes: Iterable[BaseRoute], scope: Scope
) -> Callable[..., Any] | None:
    """The endpoint that will serve ``scope``, or None if none matches."""
    for route_context in iter_route_contexts(list(routes)):
        match, _ = route_context.matches(scope)
        if match != RouteMatch.FULL:
            continue
        # A plain Starlette Route (the MCP endpoint's) leaves the context's
        # ``endpoint`` unset; the built route carries it.
        effective = getattr(route_context, 'starlette_route', None)
        endpoint = route_context.endpoint or getattr(effective, 'endpoint', None)
        if endpoint is not None:
            return endpoint
    return None


# A sender out of lookups (``app.core.limiter``) may still carry an issued key
# (a client behind a forger's address), so its keys are checked against the list
# of issued keys, loaded in one query. An unlisted key waits for a list whose
# load began after it arrived, so a load in flight or a key issued since does not
# refuse it; loads start at most once per refresh interval, so a forger buys a
# wait and a share of one query. A listed key is looked up once per load and the
# answer shared, so one since refused (expired, module off) stays bounded; a
# later request waits for the next load and asks again, so a key valid again is
# not refused.
_ISSUED_LIST_REFRESH_SECONDS = 1.0


def _nothing_issued(raw_key: str) -> bool:
    return False


_issued_list: Callable[[str], bool] = _nothing_issued
# When that list's query started: a key committed before then is on it.
_issued_list_loaded_at = float('-inf')
_issued_list_load: asyncio.Future[None] | None = None
_listed_lookups: dict[str, asyncio.Future[None]] = {}


async def _load_issued_list(session_factory: Callable[[], AsyncSession]) -> None:
    global _issued_list, _issued_list_loaded_at
    await asyncio.sleep(
        _issued_list_loaded_at + _ISSUED_LIST_REFRESH_SECONDS - time.monotonic()
    )
    started = time.monotonic()
    async with session_factory() as db:
        is_issued = await load_issued_api_keys(db)
    _issued_list, _issued_list_loaded_at = is_issued, started
    _listed_lookups.clear()


async def _issued_list_loaded_since(
    moment: float, session_factory: Callable[[], AsyncSession]
) -> None:
    """Wait until the issued-key list was loaded at or after ``moment``."""
    global _issued_list_load
    while _issued_list_loaded_at < moment:
        if _issued_list_load is None or _issued_list_load.done():
            _issued_list_load = asyncio.ensure_future(
                _load_issued_list(session_factory)
            )
        await asyncio.shield(_issued_list_load)


async def _look_up_listed(
    session_factory: Callable[[], AsyncSession], raw_key: str
) -> None:
    async with session_factory() as db:
        if await resolve_api_key(db, raw_key) is not None:
            # An accepted key is asked about again once its verdict lapses.
            _listed_lookups.pop(raw_key, None)


async def _look_up_if_issued(
    session_factory: Callable[[], AsyncSession], raw_key: str
) -> None:
    """Look ``raw_key`` up if the issued-key list names it, sharing the lookup."""
    arrived = time.monotonic()
    while True:
        lookup = _listed_lookups.get(raw_key)
        if lookup is not None and lookup.done():
            # A refusal answers only those who waited on it; a later request
            # waits for a newer list, which forgets it.
            await _issued_list_loaded_since(arrived, session_factory)
            continue
        if lookup is None and _issued_list(raw_key):
            lookup = _listed_lookups[raw_key] = asyncio.ensure_future(
                _look_up_listed(session_factory, raw_key)
            )
        if lookup is not None:
            await asyncio.shield(lookup)
            return
        if _issued_list_loaded_at >= arrived:
            return
        await _issued_list_loaded_since(arrived, session_factory)


class RouterAwareSlowAPIMiddleware(SlowAPIMiddleware):
    """``SlowAPIMiddleware`` with a handler lookup that understands routers.

    ``dispatch`` mirrors the parent's, which calls a module-level lookup that
    cannot be overridden, and checks an API key before limits are counted.
    """

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        app: Starlette = request.app
        limiter: Limiter = app.state.limiter

        if not limiter.enabled:
            return await call_next(request)

        handler = find_route_handler(app.routes, request.scope)
        if _should_exempt(limiter, handler):
            return await call_next(request)

        # The key function cannot ask the database, so a key with no verdict yet
        # is checked here: an issued key counts in its own bucket from its first
        # request, a made-up one against its sender. A sender past its share of
        # refused lookups is looked up only for keys the issued list names.
        raw_key = unverified_api_key(request)
        session_factory = db_facade.AsyncSessionLocal
        if raw_key is not None and session_factory is not None:
            if reserve_api_key_lookup(request):
                async with session_factory() as db:
                    if await resolve_api_key(db, raw_key) is not None:
                        refund_api_key_lookup(request)
            else:
                await _look_up_if_issued(session_factory, raw_key)

        error_response, should_inject_headers = sync_check_limits(
            limiter, request, handler, app
        )
        if error_response is not None:
            return error_response

        response = await call_next(request)
        if should_inject_headers:
            with_headers: Response = limiter._inject_headers(
                response, request.state.view_rate_limit
            )
            return with_headers
        return response
