from collections.abc import MutableMapping
from typing import Any

from starlette.types import ASGIApp, Receive, Scope, Send

_BASE_HEADERS: list[tuple[bytes, bytes]] = [
    (b'x-content-type-options', b'nosniff'),
    (b'x-frame-options', b'DENY'),
    (b'x-xss-protection', b'0'),
    (b'referrer-policy', b'strict-origin-when-cross-origin'),
    (b'permissions-policy', b'camera=(), microphone=(), geolocation=()'),
    (
        b'content-security-policy',
        b"default-src 'self'; script-src 'self'; style-src 'self'; "
        b"img-src 'self' data: blob:; font-src 'self'; frame-ancestors 'none'",
    ),
]
# ``/public/…`` answers belong to whoever holds the link: not cached, not
# indexed.
_PUBLIC_HEADERS: list[tuple[bytes, bytes]] = [
    (b'cache-control', b'no-store'),
    (b'x-robots-tag', b'noindex'),
]
# No HSTS here: Caddy terminates TLS and sets it on every response.


class SecurityHeadersMiddleware:
    """Pure ASGI middleware that injects security headers.

    Not ``BaseHTTPMiddleware``, which causes event-loop issues with the async
    SQLAlchemy engine.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> Any:
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)

        public = scope.get('path', '').startswith('/public/')

        async def send_with_headers(
            message: MutableMapping[str, Any],
        ) -> None:
            if message['type'] == 'http.response.start':
                headers = list(message.get('headers', []))
                headers.extend(_BASE_HEADERS)
                if public:
                    headers.extend(_PUBLIC_HEADERS)
                message['headers'] = headers
            await send(message)

        return await self.app(scope, receive, send_with_headers)
