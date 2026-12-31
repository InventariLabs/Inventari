import hashlib
import time
from collections import OrderedDict
from typing import cast

import jwt
from jwt.exceptions import PyJWTError
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.config import settings
from app.core.contracts import API_KEY_HEADER, API_KEY_PREFIX


def _jwt_subject(token: str) -> str | None:
    """Extract the subject from a signed JWT without a DB lookup.

    The signature is verified so a forged token cannot claim a user's bucket;
    expiry is ignored, as an expired token still identifies the client.
    """
    try:
        payload = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
            options={'verify_exp': False},
        )
    except PyJWTError:
        return None
    sub = payload.get('sub')
    return str(sub) if sub else None


def _api_key_bucket(raw_key: str) -> str:
    # Hash the raw key so key material never lands in Redis keys.
    return f'apikey:{hashlib.sha256(raw_key.encode()).hexdigest()[:16]}'


# Buckets of API keys authentication has accepted, most recent last, each with
# its expiry. A key header taken on trust would give every made-up value a
# fresh count, so a key earns a bucket only once ``resolve_api_key`` accepted
# it (the middleware asks first for unknown ones, ``unverified_api_key``). A
# refusal forgets it at once; the TTL stops a revoked key counting on routes
# that never authenticate it.
_ISSUED_API_KEYS_REMEMBERED = 10_000
_ISSUED_API_KEY_TTL_SECONDS = 60.0
_issued_api_key_buckets: OrderedDict[str, float] = OrderedDict()


def record_api_key_verdict(raw_key: str, *, issued: bool) -> None:
    """Tell the limiter whether authentication accepted ``raw_key``."""
    bucket = _api_key_bucket(raw_key)
    if not issued:
        _issued_api_key_buckets.pop(bucket, None)
        return
    _issued_api_key_buckets[bucket] = time.monotonic() + _ISSUED_API_KEY_TTL_SECONDS
    _issued_api_key_buckets.move_to_end(bucket)
    while len(_issued_api_key_buckets) > _ISSUED_API_KEYS_REMEMBERED:
        _issued_api_key_buckets.popitem(last=False)


# A sender can ask for that database check with nothing but a header, and a
# refusal is not remembered. So each address gets a fixed number of lookups
# per window, returned when the key proves issued; past it only keys on the
# middleware's issued-key list are looked up (``app.core.limiter_middleware``)
# and others count under the sender.
_FORGED_LOOKUPS_PER_WINDOW = 20
_FORGED_LOOKUP_WINDOW_SECONDS = 60.0
_FORGED_LOOKUP_SENDERS_REMEMBERED = 10_000
_forged_lookups: OrderedDict[str, tuple[float, int]] = OrderedDict()


def reserve_api_key_lookup(request: Request) -> bool:
    """Spend one of the sender's lookups, if it has any left.

    Charged at the start, or concurrent requests would all pass;
    :func:`refund_api_key_lookup` returns it for an issued key.
    """
    sender = get_remote_address(request)
    now = time.monotonic()
    started, count = _forged_lookups.get(sender, (now, 0))
    if now - started >= _FORGED_LOOKUP_WINDOW_SECONDS:
        started, count = now, 0
    if count >= _FORGED_LOOKUPS_PER_WINDOW:
        return False
    _forged_lookups[sender] = (started, count + 1)
    _forged_lookups.move_to_end(sender)
    while len(_forged_lookups) > _FORGED_LOOKUP_SENDERS_REMEMBERED:
        _forged_lookups.popitem(last=False)
    return True


def refund_api_key_lookup(request: Request) -> None:
    """Give back the lookup :func:`reserve_api_key_lookup` charged."""
    sender = get_remote_address(request)
    entry = _forged_lookups.get(sender)
    if entry is not None and entry[1] > 0:
        _forged_lookups[sender] = (entry[0], entry[1] - 1)


def _is_known_issued(raw_key: str) -> bool:
    expires = _issued_api_key_buckets.get(_api_key_bucket(raw_key))
    return expires is not None and expires > time.monotonic()


def _presented_api_key(request: Request) -> tuple[str, str]:
    """The API key a request carries, if any, and its Bearer token."""
    api_key = request.headers.get(API_KEY_HEADER, '').strip()
    scheme, _, value = request.headers.get('authorization', '').partition(' ')
    token = value.strip() if scheme.lower() == 'bearer' else ''
    if not api_key and token.startswith(API_KEY_PREFIX):
        api_key = token
    return api_key, token


def unverified_api_key(request: Request) -> str | None:
    """A key-shaped credential this process has no current verdict on.

    A value without the issued prefix is never looked up.
    """
    api_key, _ = _presented_api_key(request)
    if api_key.startswith(API_KEY_PREFIX) and not _is_known_issued(api_key):
        return api_key
    return None


def get_client_key(request: Request) -> str:
    """Rate-limit bucket key: issued API key > JWT user > client IP.

    Behind a reverse proxy the client IP is right only if the server trusts proxy
    headers (prod gunicorn: ``--forwarded-allow-ips``).
    """
    api_key, token = _presented_api_key(request)
    if api_key and _is_known_issued(api_key):
        return _api_key_bucket(api_key)
    if token:
        user_id = _jwt_subject(token)
        if user_id:
            return f'user:{user_id}'
    return f'ip:{get_remote_address(request)}'


# Redis if configured, else memory; the dedicated noeviction instance is
# preferred so an allkeys-lru flush cannot drop counters.
#
# The default limit is a provider with no argument: from the middleware
# slowapi calls it without one, so a ``key`` argument would raise on every
# request. Per-client keys belong in ``key_func``, per-endpoint values in
# ``@limiter.limit``. Read per request, so a test can set its own ceiling.
#
# ``key_style='endpoint'``: with ``'url'`` every path-parameter value is its
# own bucket, so guessing tokens one by one never reaches the ceiling.
def _default_limit() -> str:
    return settings.RATE_LIMIT_PER_IP


limiter = Limiter(
    key_func=get_client_key,
    key_style='endpoint',
    storage_uri=settings.REDIS_CRITICAL_URL or settings.REDIS_URL,
    default_limits=[_default_limit],
    enabled=not (settings.TESTING or settings.LOAD_TESTING),
)


def rate_limit_exceeded_handler(request: Request, exc: RateLimitExceeded) -> Response:
    """Answer a refused request in the usual envelope:
    ``{"detail": {"code", "message", "limit", "lang"}}``, ``limit`` being the
    ceiling hit (``10 per 1 minute``), with the limiter's headers.

    Synchronous on purpose: ``RouterAwareSlowAPIMiddleware`` falls back to
    slowapi's handler for a coroutine. The language comes from the request: the
    middleware refuses before ``LanguageMiddleware`` has set it.
    """
    from app.i18n.service import get_error_message, get_language_from_accept_header

    lang = get_language_from_accept_header(request.headers.get('accept-language'))
    response = JSONResponse(
        status_code=429,
        content={
            'detail': {
                'code': 'RATE_LIMIT_EXCEEDED',
                'message': get_error_message('rate_limit_exceeded', lang),
                'limit': str(exc.detail),
                'lang': lang,
            }
        },
    )
    return cast(
        Response,
        request.app.state.limiter._inject_headers(
            response, request.state.view_rate_limit
        ),
    )
