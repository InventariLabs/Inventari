"""A saved host or origin is kept in the form the headers carry.

The transport security compares the whole ``Host`` and ``Origin`` headers
with the saved lists, so a value saved with a scheme or a path never matched.
The reduction keeps the part a request can carry; a line that names no host
or origin is refused with its line and text.
"""

from __future__ import annotations

import pytest

from app.modules.mcp_server._settings import (
    allowed_hosts,
    allowed_origins,
    check_settings,
    normalize_host,
    normalize_origin,
)

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ('line', 'expected'),
    [
        ('magazyn.zlotanic.pl', 'magazyn.zlotanic.pl'),
        ('  Magazyn.Zlotanic.PL  ', 'magazyn.zlotanic.pl'),
        ('https://magazyn.zlotanic.pl', 'magazyn.zlotanic.pl'),
        ('https://magazyn.zlotanic.pl/szukaj?q=1#top', 'magazyn.zlotanic.pl'),
        ('http://magazyn.zlotanic.pl:8080/', 'magazyn.zlotanic.pl:8080'),
        ('magazyn.zlotanic.pl:8443', 'magazyn.zlotanic.pl:8443'),
        ('https://magazyn.zlotanic.pl:443', 'magazyn.zlotanic.pl'),
        ('[::1]:8000', '[::1]:8000'),
        ('http://[::1]/path', '[::1]'),
        ('magazyn.zlotanic.pl.:443', 'magazyn.zlotanic.pl:443'),
        ('magazyn.zlotanic.pl:*', 'magazyn.zlotanic.pl:*'),
        ('https://magazyn.zlotanic.pl:*', 'magazyn.zlotanic.pl:*'),
    ],
)
def test_a_host_line_keeps_what_a_host_header_can_carry(
    line: str, expected: str
) -> None:
    assert normalize_host(line) == expected


@pytest.mark.parametrize(
    'line',
    [
        '',
        '   ',
        'zła nazwa hosta',
        'https://',
        'https:///path',
        'magazyn.zlotanic.pl:0',
        'magazyn.zlotanic.pl:70000',
        'magazyn.zlotanic.pl:abc',
        'user@magazyn.zlotanic.pl',
        '::1',
        '[::1]extra',
        '[not-an-ipv6]',
        'magazyn_zlotanic!pl',
        # A scheme that lost its colon: read as a host this is the bare word
        # `https`, and the address the person meant stays refused.
        'https//magazyn.zlotanic.pl',
    ],
)
def test_a_line_that_names_no_host_is_refused(line: str) -> None:
    assert normalize_host(line) is None


@pytest.mark.parametrize(
    ('line', 'expected'),
    [
        ('https://sklep.zlotanic.pl', 'https://sklep.zlotanic.pl'),
        ('  HTTPS://Sklep.Zlotanic.PL/panel?x=1  ', 'https://sklep.zlotanic.pl'),
        ('https://sklep.zlotanic.pl:443/', 'https://sklep.zlotanic.pl'),
        ('http://sklep.zlotanic.pl:80', 'http://sklep.zlotanic.pl'),
        ('http://localhost:3000', 'http://localhost:3000'),
        ('https://localhost:*', 'https://localhost:*'),
        # Not every client is a page on the web: a desktop app or a browser
        # extension calls with its own scheme, and the transport compares the
        # origin it sends like any other.
        ('app://obsidian.md', 'app://obsidian.md'),
        ('chrome-extension://abcdefghijklmnop', 'chrome-extension://abcdefghijklmnop'),
        ('vscode-webview://0a1b2c3d', 'vscode-webview://0a1b2c3d'),
        ('App://Obsidian.md', 'app://obsidian.md'),
        ('tauri://localhost/panel', 'tauri://localhost'),
    ],
)
def test_an_origin_line_keeps_what_an_origin_header_can_carry(
    line: str, expected: str
) -> None:
    assert normalize_origin(line) == expected


@pytest.mark.parametrize(
    'line',
    [
        '',
        'sklep.zlotanic.pl',
        'https://',
        'https://sklep.zlotanic.pl:0',
        'https://a b',
        '//sklep.zlotanic.pl',
    ],
)
def test_a_line_that_names_no_origin_is_refused(line: str) -> None:
    assert normalize_origin(line) is None


def test_malformed_stored_lines_are_ignored_when_read() -> None:
    """A stored list that still carries an address answers for its host."""
    assert allowed_hosts(
        ['https://legacy.example/path', 'zła nazwa', 7, 'legacy.example']
    ) == ['legacy.example']
    assert allowed_origins(
        ['https://legacy.example/panel', 'nonsense', 'app://obsidian.md']
    ) == ['https://legacy.example', 'app://obsidian.md']


def test_a_stored_value_that_is_not_a_list_reads_empty() -> None:
    assert allowed_hosts(None) == []
    assert allowed_origins('https://example.com') == []


def test_the_same_host_spelled_twice_is_kept_once() -> None:
    assert allowed_hosts(['Example.com', 'https://example.com']) == ['example.com']


def test_check_settings_keeps_only_what_each_line_names() -> None:
    settings: dict[str, object] = {
        'allowed_hosts': ['example.com', 7, 'https://example.com'],
        'allowed_origins': ['https://example.com/panel', 'app://obsidian.md'],
    }

    check_settings(settings)

    assert settings == {
        'allowed_hosts': ['example.com'],
        'allowed_origins': ['https://example.com', 'app://obsidian.md'],
    }


def test_check_settings_reads_a_malformed_list_as_empty() -> None:
    settings: dict[str, object] = {'allowed_hosts': 'example.com'}

    check_settings(settings)

    assert settings == {'allowed_hosts': [], 'allowed_origins': []}
