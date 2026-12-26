"""Makes the error state of a screen reachable on purpose.

A ``qa_fail`` cookie holding a status code makes every API call under it
answer with that status; ``qa_fail_path`` narrows it to one endpoint.

    document.cookie = "qa_fail=500; path=/";
    document.cookie = "qa_fail_path=/api/v1/items; path=/";
    document.cookie = "qa_fail=; path=/; max-age=0";   // back to normal

Set both: ``qa_fail_path`` alone fails nothing, and an unnarrowed ``qa_fail``
also fails the who-is-signed-in call, so the frontend shows the login form.

Registered only when ``QA_FAULT_INJECTION`` and ``DEBUG`` are both on (see
``app/main.py``). Pure ASGI, so it answers before any handler reads the body.
"""

from __future__ import annotations

import json
from http.cookies import SimpleCookie

from starlette.types import ASGIApp, Receive, Scope, Send

STATUS_COOKIE = 'qa_fail'
PATH_COOKIE = 'qa_fail_path'

#: Only API traffic: failing the document request would show the browser's own
#: error page.
GUARDED_PREFIX = '/api/'

_MIN_STATUS = 400
_MAX_STATUS = 599


def _cookies(scope: Scope) -> dict[str, str]:
    for name, value in scope.get('headers') or []:
        if name.lower() != b'cookie':
            continue
        jar = SimpleCookie()
        jar.load(value.decode('latin-1'))
        return {key: morsel.value for key, morsel in jar.items()}
    return {}


def _requested_status(cookies: dict[str, str]) -> int | None:
    raw = cookies.get(STATUS_COOKIE, '').strip()
    if not raw.isdigit():
        return None
    status = int(raw)
    return status if _MIN_STATUS <= status <= _MAX_STATUS else None


class FaultInjectionMiddleware:
    """Answers with the status a ``qa_fail`` cookie asks for."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope['type'] != 'http':
            await self.app(scope, receive, send)
            return

        path = scope.get('path', '')
        if not path.startswith(GUARDED_PREFIX):
            await self.app(scope, receive, send)
            return

        cookies = _cookies(scope)
        status = _requested_status(cookies)
        if status is None:
            await self.app(scope, receive, send)
            return

        only = cookies.get(PATH_COOKIE, '').strip()
        if only and only not in path:
            await self.app(scope, receive, send)
            return

        body = json.dumps(
            {
                'detail': (
                    f'Injected failure ({status}) — the {STATUS_COOKIE} cookie is '
                    'set. Clear it to restore normal responses.'
                ),
                'error': 'qa_fault_injection',
            }
        ).encode()
        await send(
            {
                'type': 'http.response.start',
                'status': status,
                'headers': [
                    (b'content-type', b'application/json'),
                    (b'content-length', str(len(body)).encode()),
                    # Tells an injected status from a real one.
                    (b'x-qa-fault-injection', b'1'),
                ],
            }
        )
        await send({'type': 'http.response.body', 'body': body})
