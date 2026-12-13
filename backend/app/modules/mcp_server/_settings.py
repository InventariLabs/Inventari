"""How an allowed host or origin is written down.

The MCP transport compares a request's ``Host`` and ``Origin`` headers with
the saved lists character for character, with a wildcard only for the port. A
person copies an address from the browser's address bar, so a saved value is
reduced to the part that will ever match — the host and its port for
``allowed_hosts``, the scheme, host and port for ``allowed_origins`` — and a
line that names neither is refused with the line in the message.

The reduction runs when the settings are saved and again when they are read,
so a stored list that still carries an address answers for the host it names.
"""

from __future__ import annotations

import ipaddress
import re
from collections.abc import Callable

from app.core.module_sdk import (
    ServiceRejectionError,
    get_module_error_message,
)

from ._identity import MODULE_NAME

_HOSTS_KEY = 'allowed_hosts'
_ORIGINS_KEY = 'allowed_origins'

#: The catalogue key each list's refusal raises, named in full so the
#: catalogue of refusal codes can read them.
_REFUSALS = {
    _HOSTS_KEY: 'allowed_host_invalid',
    _ORIGINS_KEY: 'allowed_origin_invalid',
}

#: A DNS label as a Host header carries it. Underscores appear in container
#: and service names and match what a reverse proxy forwards.
_LABEL = re.compile(r'^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$')

#: The scheme of an address a person pastes, before it is reduced to its host.
_SCHEME = re.compile(r'^[a-z][a-z0-9+.-]*$', re.IGNORECASE)

#: The ports a browser leaves out of ``Host`` and ``Origin``; a saved address
#: that spells one out is reduced to the form the header actually carries.
_DEFAULT_PORTS = {'http': 80, 'https': 443, 'ws': 80, 'wss': 443}

_WHITESPACE = re.compile(r'\s')


class _SettingsRefusalError(ServiceRejectionError):
    """A settings refusal worded from this module's own catalogue."""

    def sentence(self, lang):
        return get_module_error_message(MODULE_NAME, self.key, lang, **self.kwargs)


def _split_address(line: str) -> tuple[str | None, str] | None:
    """The scheme and authority of *line*, with any path, query or fragment dropped.

    ``None`` when the line names a scheme that is not one, and for a line that
    runs straight into ``//`` with no scheme before it: ``https//host`` is a
    scheme that lost its colon, and read as a host it would name the bare word
    ``https`` while the address a person meant stayed refused.
    """
    scheme: str | None = None
    if '://' in line:
        raw_scheme, _, rest = line.partition('://')
        if not _SCHEME.fullmatch(raw_scheme):
            return None
        scheme = raw_scheme.lower()
    elif '//' in line:
        return None
    else:
        rest = line
    authority = re.split(r'[/?#]', rest, maxsplit=1)[0]
    return scheme, authority


def _split_netloc(netloc: str) -> tuple[str, str | None, bool] | None:
    """Split *netloc* into host, port and whether the host is bracketed.

    ``None`` for user information, an unbracketed IPv6 address or a bracket
    the port does not follow cleanly. A wildcard port stays ``*`` for the
    transport's own matching.
    """
    if '@' in netloc:
        return None
    if netloc.startswith('['):
        end = netloc.find(']')
        if end < 0:
            return None
        host = netloc[1:end]
        rest = netloc[end + 1 :]
        if not rest:
            return host, None, True
        if not rest.startswith(':'):
            return None
        return host, rest[1:], True
    if ':' not in netloc:
        return netloc, None, False
    host, _, port = netloc.partition(':')
    if ':' in port:
        return None
    return host, port, False


def _host(raw_host: str, *, bracketed: bool) -> str | None:
    host = raw_host.strip().lower()
    if host.endswith('.'):
        host = host[:-1]
    if bracketed:
        try:
            ipaddress.IPv6Address(host)
        except ValueError:
            return None
        return f'[{host}]'
    if not host or ':' in host:
        return None
    if not all(_LABEL.fullmatch(label) for label in host.split('.')):
        return None
    return host


def _host_and_port(netloc: str, scheme: str | None) -> str | None:
    parts = _split_netloc(netloc)
    if parts is None:
        return None
    raw_host, port, bracketed = parts
    host = _host(raw_host, bracketed=bracketed)
    if host is None:
        return None
    if port is None:
        return host
    if port == '*':
        return f'{host}:*'
    if not port.isdigit() or len(port) > 5:
        return None
    number = int(port)
    if not 1 <= number <= 65535:
        return None
    if scheme is not None and _DEFAULT_PORTS.get(scheme) == number:
        return host
    return f'{host}:{number}'


def normalize_host(value: str) -> str | None:
    """The ``host[:port]`` a saved line names, or ``None`` when it names none.

    A pasted ``https://host/path`` keeps the host; whitespace inside the line,
    a scheme with no host, a port outside the range and any other free text
    are refused.
    """
    line = value.strip()
    if not line or _WHITESPACE.search(line):
        return None
    address = _split_address(line)
    if address is None:
        return None
    scheme, authority = address
    return _host_and_port(authority, scheme)


def normalize_origin(value: str) -> str | None:
    """The ``scheme://host[:port]`` a saved line names, or ``None``.

    An origin is matched whole, so a path is dropped and the scheme is kept as
    sent. Not every MCP client is a page on the web: a desktop app or a browser
    extension calls with its own scheme (``app://obsidian.md``), and the
    transport compares that origin like any other.
    """
    line = value.strip()
    if not line or _WHITESPACE.search(line):
        return None
    address = _split_address(line)
    if address is None:
        return None
    scheme, authority = address
    if scheme is None:
        return None
    host = _host_and_port(authority, scheme)
    if host is None:
        return None
    return f'{scheme}://{host}'


def _normalized(value: object, normalize: Callable[[str], str | None]) -> list[str]:
    """The distinct normalized entries of a stored list, malformed ones dropped."""
    if not isinstance(value, list):
        return []
    cleaned: dict[str, None] = {}
    for entry in value:
        if not isinstance(entry, str):
            continue
        normalized = normalize(entry)
        if normalized is not None:
            cleaned.setdefault(normalized)
    return list(cleaned)


def allowed_hosts(value: object) -> list[str]:
    """The hosts a stored ``allowed_hosts`` value answers for."""
    return _normalized(value, normalize_host)


def allowed_origins(value: object) -> list[str]:
    """The origins a stored ``allowed_origins`` value answers for."""
    return _normalized(value, normalize_origin)


def check_settings(settings: dict[str, object]) -> None:
    """Reduce every saved line to what it names, refusing a line that names nothing.

    Runs on the settings as they would stand after a write, so a list that
    still carries an address is cleaned on the next save of any key.
    """
    rules: tuple[tuple[str, Callable[[str], str | None]], ...] = (
        (_HOSTS_KEY, normalize_host),
        (_ORIGINS_KEY, normalize_origin),
    )
    for key, normalize in rules:
        stored = settings.get(key)
        entries = stored if isinstance(stored, list) else []
        cleaned: dict[str, None] = {}
        for line_number, entry in enumerate(entries, start=1):
            if not isinstance(entry, str):
                continue
            normalized = normalize(entry)
            if normalized is None:
                raise _SettingsRefusalError(
                    _REFUSALS[key], line=line_number, value=entry
                )
            cleaned.setdefault(normalized)
        settings[key] = list(cleaned)
