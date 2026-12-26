"""The address a printed code points at, for labels and documents alike.

A QR carries ``{base}/s/{code}``. Every byte of the payload costs modules: with
a 58-character base URL the older ``{base}/scan?code={code}`` needed 37
modules, 18.8 mm at the 0.5 mm module a phone needs, past the 18 mm a label
has. With the lighter error correction the renderer falls back to, the short
path keeps an eight-character code at 33 modules up to a 67-character base URL
(``scan?code=``: 59).

The older shapes still resolve (:func:`scan_code_in`), ``?code=`` and the app's
``/labels/scan/{code}``, because labels on shelves carry them.
"""

from __future__ import annotations

from urllib.parse import parse_qs, quote, unquote, urlsplit

#: The path a printed QR opens, one letter to save modules.
SHORT_SCAN_PATH = '/s/'

#: The app's scan page, which early stickers opened. A 2D hardware scanner
#: types the whole address into the focused field, so it is parsed too.
APP_SCAN_PATH = '/labels/scan/'

# A printed link to one of these would open the reader's own device.
_UNROUTABLE_HOSTS = frozenset(
    {'localhost', '127.0.0.1', '::1', '0.0.0.0', ''}  # noqa: S104 — matched, not bound
)


def scan_url(code: str, base_url: str) -> str:
    """The scan address for *code* under *base_url*.

    The code is quoted as a path, keeping slashes (``IN/2026/0001``), so ``?``,
    ``#`` or a space cannot cut it short.
    """
    return f'{base_url.rstrip("/")}{SHORT_SCAN_PATH}{quote(code, safe="/")}'


def scan_code_in(raw: str) -> str | None:
    """The code a scan address carries, or ``None`` when *raw* is not one.

    Reads ``?code=``, ``/s/{code}`` and ``/labels/scan/{code}``. A path shape
    counts only at the root of an http(s) address, where the app is served.
    """
    if 'code=' in raw:
        params = parse_qs(urlsplit(raw).query)
        if 'code' in params:
            return params['code'][0]
    parts = urlsplit(raw)
    if parts.scheme not in ('http', 'https'):
        return None
    for path in (SHORT_SCAN_PATH, APP_SCAN_PATH):
        if parts.path.startswith(path):
            return unquote(parts.path[len(path) :]) or None
    return None


def scanned_code(raw: str) -> str:
    """What a scan field matches: the code inside a scan address, else *raw*.

    A malformed address (an unclosed IPv6 bracket, say) is matched as typed.
    """
    try:
        return scan_code_in(raw) or raw
    except ValueError:
        return raw


def printable_scan_url(code: str) -> str | None:
    """The scan address worth printing, or ``None`` when there is none.

    ``None`` when ``FRONTEND_URL`` is unset or names a host that resolves only
    on this machine; callers then encode the bare code.
    """
    from app.config import settings

    base = str(getattr(settings, 'FRONTEND_URL', '') or '')
    host = urlsplit(base).hostname if '//' in base else None
    if not base or host is None or host.strip('[]') in _UNROUTABLE_HOSTS:
        return None
    return scan_url(code, base)
