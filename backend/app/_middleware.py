"""Custom ASGI middleware: body size limit, language detection, performance tracking,
request ID correlation and the API key's deprecated Bearer form.

All pure ASGI: BaseHTTPMiddleware has event-loop binding issues with async SQLAlchemy
and asyncpg connections.
"""

import json
import re
import time
from collections.abc import MutableMapping
from typing import Any

from starlette.types import ASGIApp, Receive, Scope, Send

from app.core._request_id import generate_request_id, request_id_var
from app.core.contracts import API_KEY_HEADER, API_KEY_PREFIX
from app.core.datetimes import set_request_country
from app.core.logging import redact_path_secrets
from app.core.performance import get_performance_stats, reset_query_count
from app.i18n.service import (
    get_current_lang,
    get_error_message,
    get_language_from_accept_header,
    set_current_lang,
)


def _get_settings():
    from app.config import settings

    return settings


def _logger():
    from app.core.logging import get_logger

    return get_logger('app.middleware')


class BodySizeLimitMiddleware:
    """Reject oversized request bodies before they are buffered.

    Endpoint-level size checks run after Starlette has read the whole body, so they cap
    what is processed, not what is accepted. The reverse proxy caps bodies too; a
    backend exposed directly has only this.

    A declared ``Content-Length`` over the limit is refused without reading a byte; a
    chunked body, which declares nothing, is counted as it arrives and cut off when it
    crosses the line.

    The refusal is written from the receive channel, not raised through it: Starlette's
    multipart parser would turn the exception into a 400 "error parsing the body" where
    a plain handler gives a 413. Once the 413 is sent, the application's own response is
    dropped.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> Any:
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)

        limit = getattr(_get_settings(), 'MAX_REQUEST_BODY_SIZE', 0)
        if limit <= 0:
            return await self.app(scope, receive, send)

        if self._declares_more_than(scope, limit):
            return await self._reject(send, scope, limit)

        return await self._count_while_reading(scope, receive, send, limit)

    @staticmethod
    def _declares_more_than(scope: Scope, limit: int) -> bool:
        """True when ``Content-Length`` already says the body is too big.

        A malformed header says nothing; the counting path answers for it.
        """
        declared = dict(scope.get('headers', [])).get(b'content-length')
        if declared is None:
            return False
        try:
            return int(declared) > limit
        except ValueError:
            return False

    async def _count_while_reading(
        self, scope: Scope, receive: Receive, send: Send, limit: int
    ) -> Any:
        received = 0
        response_started = False
        refused = False

        async def limited_receive() -> MutableMapping[str, Any]:
            nonlocal received, refused
            if refused:
                return {'type': 'http.disconnect'}
            message = await receive()
            if message['type'] == 'http.request':
                received += len(message.get('body', b''))
                if received > limit:
                    refused = True
                    if not response_started:
                        await self._reject(send, scope, limit)
                    # The body ends here for the application. Whatever it answers is
                    # dropped: the 413 is already on the wire.
                    return {'type': 'http.disconnect'}
            return message

        async def send_wrapper(message: MutableMapping[str, Any]) -> None:
            nonlocal response_started
            if refused:
                return
            if message['type'] == 'http.response.start':
                response_started = True
            await send(message)

        try:
            return await self.app(scope, limited_receive, send_wrapper)
        except Exception:
            # The application sees the cut as a disconnect, and what it raises about
            # that varies by route. With the 413 sent there is nothing left to report;
            # any other request's exception still travels.
            if not refused:
                raise
            return None

    async def _reject(self, send: Send, scope: Scope, limit: int) -> None:
        """Answer the coded envelope every other refusal carries.

        Built by hand because no exception handler shapes it, in the language
        ``LanguageMiddleware`` (outside this one) has already set.
        """
        from app.core.exceptions import rejection_code
        from app.core.upload_validation import format_size_limit

        _logger().warning(
            'Request body over the limit rejected: %s %s',
            scope.get('method', '?'),
            redact_path_secrets(scope.get('path', '?')),
        )
        lang = get_current_lang()
        key = 'request_body_too_large'
        body = json.dumps(
            {
                'detail': {
                    'code': rejection_code(key),
                    'message': get_error_message(
                        key, lang, limit=format_size_limit(limit)
                    ),
                    'lang': lang,
                }
            }
        ).encode()
        await send(
            {
                'type': 'http.response.start',
                'status': 413,
                'headers': [
                    (b'content-type', b'application/json'),
                    (b'content-length', str(len(body)).encode()),
                ],
            }
        )
        await send({'type': 'http.response.body', 'body': body})


class LanguageMiddleware:
    """Detect the language from ``Accept-Language`` and store it in a contextvar, read
    back through :func:`get_current_lang`.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> Any:
        if scope['type'] == 'http':
            headers = dict(scope.get('headers', []))
            # Latin-1 maps every byte, so a value outside UTF-8 is read as a
            # language tag nobody speaks, never a ``UnicodeDecodeError``.
            accept_language = headers.get(b'accept-language', b'').decode('latin-1')
            lang = get_language_from_accept_header(accept_language)
            set_current_lang(lang)
            # Known once the user is: see ``get_current_user``.
            set_request_country(None)
        return await self.app(scope, receive, send)


# Keeps a response that is not a refusal's short JSON from being held whole.
_REFUSAL_BODY_LIMIT = 64 * 1024
_REFUSAL_FIELDS_SHOWN = 5
# A key the caller chose can hold anything, a line break included, so only a code, a
# field or a location part of this shape reaches the log.
_LOG_WORD = re.compile(r'[\w.\-\[\]:]{1,80}')


def _log_word(value: object) -> str | None:
    """Return *value* as a word fit for the log line, or ``None``."""
    if isinstance(value, bool) or not isinstance(value, str | int):
        return None
    word = str(value)
    return word if _LOG_WORD.fullmatch(word) else None


def _failing_field(entry: object) -> str | None:
    """Return ``<location>:<type>`` for one entry of a 422's list, or ``None``."""
    if not isinstance(entry, dict) or not isinstance(entry.get('loc'), list):
        return None
    kind = _log_word(entry.get('type'))
    parts = [_log_word(part) for part in entry['loc']]
    words = [part for part in parts if part is not None]
    if kind is None or not words or len(words) != len(parts):
        return None
    return f'{".".join(words)}:{kind}'


def _refusal_reason(body: bytes) -> str:
    """Name why a response refused, from its JSON body, in words for the log line.

    A coded refusal gives ``code=<CODE>`` and, when it names one, ``field=<name>``; a
    request the framework refused gives ``fields=<location>:<type>,…`` for the first few
    failing fields. The sentence and the submitted value are never read out: they can
    hold names and figures. Any other body gives ``''``.
    """
    try:
        payload = json.loads(body)
    except (ValueError, RecursionError):
        return ''
    detail = payload.get('detail') if isinstance(payload, dict) else None
    if isinstance(detail, dict):
        words = []
        if code := _log_word(detail.get('code')):
            words.append(f'code={code}')
        if field := _log_word(detail.get('field')):
            words.append(f'field={field}')
        return ' '.join(words)
    if isinstance(detail, list):
        failing = [named for entry in detail if (named := _failing_field(entry))]
        if failing:
            more = len(failing) - _REFUSAL_FIELDS_SHOWN
            shown = ','.join(failing[:_REFUSAL_FIELDS_SHOWN])
            return f'fields={shown}' + (f',+{more}' if more > 0 else '')
    return ''


class _RefusalBody:
    """The body of a 4xx response, held up to a limit so its reason can be read."""

    def __init__(self) -> None:
        self._chunks = bytearray()
        self._overflowed = False

    def add(self, chunk: bytes) -> None:
        if self._overflowed:
            return
        self._chunks += chunk
        if len(self._chunks) > _REFUSAL_BODY_LIMIT:
            self._overflowed = True
            self._chunks.clear()

    def reason(self) -> str:
        return '' if self._overflowed else _refusal_reason(bytes(self._chunks))


class PerformanceMiddleware:
    """Count DB queries, measure process time, and log per-request stats.

    The access line of a 4xx answer also says why it refused (``409
    code=PERIOD_CLOSED``, see :func:`_refusal_reason`). It is logged when the response
    body has gone by, or when the request ends without it; every other answer logs as
    soon as the status is known.

    In ``DEBUG`` mode the response carries these headers:
    - ``x-process-time`` — total request handling time in seconds
    - ``x-db-queries`` — number of SQL queries executed during the request
    - ``x-db-time`` — cumulative time spent in SQL queries (seconds)
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> Any:
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)

        reset_query_count()
        start_time = time.time()
        settings = _get_settings()
        held_line: tuple[str, str] | None = None
        refusal_body = _RefusalBody()

        def log_held_line() -> None:
            nonlocal held_line
            if held_line is None:
                return
            head, stats = held_line
            held_line = None
            reason = refusal_body.reason()
            _logger().info(f'{head} {reason} {stats}' if reason else f'{head} {stats}')

        async def send_with_headers(message: MutableMapping[str, Any]) -> None:
            nonlocal held_line
            if message['type'] == 'http.response.start':
                status_code = message.get('status', 500)
                process_time = time.time() - start_time
                queries, db_time = get_performance_stats()

                if settings.DEBUG:
                    headers = list(message.get('headers', []))
                    headers.extend(
                        [
                            (b'x-process-time', f'{process_time:.3f}s'.encode()),
                            (b'x-db-queries', str(queries).encode()),
                            (b'x-db-time', f'{db_time:.3f}s'.encode()),
                        ]
                    )
                    message['headers'] = headers

                client_host = scope.get('client', ('unknown', 0))[0]
                method = scope.get('method', '?')
                path = redact_path_secrets(scope.get('path', '?'))
                head = f'{client_host} - "{method} {path}" {status_code}'
                stats = f'[time:{process_time:.3f}s, queries:{queries}, db_time:{db_time:.3f}s]'
                if 400 <= status_code < 500:
                    held_line = (head, stats)
                else:
                    _logger().info(f'{head} {stats}')
            elif held_line is not None and message['type'] == 'http.response.body':
                refusal_body.add(message.get('body', b''))
                if not message.get('more_body', False):
                    log_held_line()
            await send(message)

        try:
            return await self.app(scope, receive, send_with_headers)
        finally:
            log_held_line()


class RequestIDMiddleware:
    """Generate or propagate an ``X-Request-ID`` for every request.

    A client's id is reused when it is 8 to 64 letters, digits and hyphens, as a UUID or
    a trace id is; otherwise a new UUID4 is generated. The id is written verbatim into
    every log line of the request, so a space or a quote would let a client shape those
    lines, and a byte outside UTF-8 would stop the request with a 500. The ID is stored
    in a contextvar (``request_id_var``) for log correlation and returned in the
    ``X-Request-ID`` response header.
    """

    HEADER_NAME = b'x-request-id'
    _ACCEPTED_ID = re.compile(r'[0-9A-Za-z-]{8,64}')

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> Any:
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)

        headers = dict(scope.get('headers', []))
        incoming = headers.get(self.HEADER_NAME, b'').decode('latin-1').strip()
        accepted = self._ACCEPTED_ID.fullmatch(incoming) is not None
        rid = incoming if accepted else generate_request_id()

        token = request_id_var.set(rid)
        # Also on the request, for the 500 handler: Starlette runs it outside every
        # middleware, after the contextvar is reset, and its answer does not pass
        # through ``send_with_request_id``.
        scope.setdefault('state', {})['request_id'] = rid

        async def send_with_request_id(message: MutableMapping[str, Any]) -> None:
            if message['type'] == 'http.response.start':
                resp_headers = list(message.get('headers', []))
                resp_headers.append((self.HEADER_NAME, rid.encode()))
                message['headers'] = resp_headers
            await send(message)

        try:
            return await self.app(scope, receive, send_with_request_id)
        finally:
            request_id_var.reset(token)


class ApiKeyBearerDeprecationMiddleware:
    """Mark a response to an API key sent as ``Authorization: Bearer``.

    A key has its own header; the Bearer form, shared with the session token, is
    honoured for one more minor release. Every answer to it, a refusal included, carries
    ``Deprecation`` (RFC 9745). A request that also sends the key's own header is not
    marked: that client bridges old servers and new.
    """

    #: 2026-10-23T00:00:00Z, the day keys got their own header.
    DEPRECATED_SINCE = b'@1792713600'
    _BEARER_KEY = f'bearer {API_KEY_PREFIX}'.encode()
    _OWN_HEADER = API_KEY_HEADER.lower().encode()

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> Any:
        if scope['type'] != 'http' or not self._uses_bearer_form(scope):
            return await self.app(scope, receive, send)

        async def send_with_deprecation(message: MutableMapping[str, Any]) -> None:
            if message['type'] == 'http.response.start':
                headers = list(message.get('headers', []))
                headers.append((b'deprecation', self.DEPRECATED_SINCE))
                message['headers'] = headers
            await send(message)

        return await self.app(scope, receive, send_with_deprecation)

    def _uses_bearer_form(self, scope: Scope) -> bool:
        headers = dict(scope.get('headers', []))
        if self._OWN_HEADER in headers:
            return False
        return headers.get(b'authorization', b'').lower().startswith(self._BEARER_KEY)
