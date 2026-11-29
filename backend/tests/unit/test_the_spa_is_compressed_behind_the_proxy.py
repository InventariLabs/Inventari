"""The application's scripts and styles leave the edge compressed.

Two proxies stand between the browser and the built files: Caddy, which
terminates TLS and compresses nothing itself (the ``Caddyfile`` has no
``encode``), and nginx in the frontend image, which serves the files and
holds the only ``gzip on`` in the path. Caddy's ``reverse_proxy`` adds
``Via: 1.1 Caddy`` to every request it forwards, and nginx's default
``gzip_proxied off`` refuses to compress any request carrying ``Via``.
Without the two directives checked here every chunk leaves the edge at full
size — the English catalog at 438 kB where gzip makes it 166 kB.
``gzip_proxied any`` compresses those requests as well, and ``gzip_vary on``
says so to any cache between, so a cache never hands a compressed body to a
client that did not ask for one.

Nothing here starts Docker; the config is read as text, comments dropped.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)


def _directives() -> dict[str, str]:
    """``{name: value}`` for every ``gzip*`` directive in the frontend's nginx config."""
    path = _REPO_ROOT / 'frontend' / 'nginx.conf'
    assert path.exists(), (
        f'{path} is not reachable, so this check would measure nothing; point '
        'INVENTARI_REPO_ROOT at the checkout'
    )
    found: dict[str, str] = {}
    for raw in path.read_text(encoding='utf-8').splitlines():
        line = raw.split('#', 1)[0]
        for match in re.finditer(r'\b(gzip\w*)\s+([^;]+);', line):
            found[match.group(1)] = match.group(2).strip()
    return found


def test_nginx_compresses_what_it_serves() -> None:
    assert _directives().get('gzip') == 'on'


def test_nginx_compresses_requests_that_came_through_caddy() -> None:
    """``Via`` marks every request Caddy forwards; ``any`` is the value that covers it."""
    proxied = _directives().get('gzip_proxied', 'off').split()
    assert 'any' in proxied, (
        f'gzip_proxied is {proxied}: nginx sends every request forwarded by Caddy '
        'uncompressed, because Caddy adds a Via header to it'
    )


def test_nginx_tells_caches_the_body_depends_on_accept_encoding() -> None:
    assert _directives().get('gzip_vary') == 'on'
