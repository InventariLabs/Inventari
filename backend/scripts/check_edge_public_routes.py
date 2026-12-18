"""Fail when the production edge stops forwarding ``/public/*`` API calls.

Caddy and the SPA's nginx once forwarded only ``/api`` and ``/uploads``. A
same-origin ``fetch('/public/invitation/<code>')`` then fell through to the SPA
fallback and came back as ``200 text/html``, which axios reads as success: the
invitation check and the attestation page worked on the dev server, whose proxy
has a ``/public`` entry, and nowhere behind a configured edge.

It also refuses the quieter edge mistakes: a path naming another stack or a
backup copy (``/wp-admin``, ``/config.php~``) or a dot-segment that the SPA
fallback answers with the application start page and a 200, which a scanner
reads as a hit; ``/.well-known/security.txt`` falling back to that page instead
of serving the operator's file or answering 404, and the legacy
``/security.txt`` doing the same instead of redirecting there; and a location that adds only
``Cache-Control``, which answers without CSP or X-Frame-Options because nginx
drops *all* inherited ``add_header`` directives the moment a location declares
one of its own. Every block that sets a header must repeat the whole security
set; two locations used to answer that way.

The prefix is shared. Pages of the SPA live under it too, some at the very
address of the call they make, so a browser navigation (``Accept: text/html``)
must stay with the SPA — the split ``vite.config.ts`` makes for the dev server. This pins both halves in
both files, because a config file has no type checker and neither test
container mounts the repository root.

Runs on the host with the standard library only, for the same reason as the
other checks that read files above the backend directory.

    python3 backend/scripts/check_edge_public_routes.py [--caddyfile PATH] [--nginx PATH]
"""

from __future__ import annotations

import argparse
import re
import shlex
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

CADDY_MATCHER = re.compile(
    r'@publicApi \{\s*path /public/\*\s*not header Accept \*text/html\*\s*\}'
)
CADDY_PROXY = 'reverse_proxy @publicApi backend:8000'
CADDY_CATCH_ALL = 'reverse_proxy * frontend:8080'

NGINX_NAVIGATION = re.compile(
    r'if \(\$http_accept ~\* "text/html"\) \{\s*rewrite \^ /index\.html last;\s*\}'
)
NGINX_PROXY = 'proxy_pass http://backend:8000;'

SECURITY_HEADERS = (
    'Content-Security-Policy',
    'X-Frame-Options',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
)

# One whole directive, alone on its line. A line that opens add_header and
# fails this is refused rather than skipped: skipping it would hide the block.
NGINX_ADD_HEADER = re.compile(
    r'^\s*add_header\s+(\S+)\s*(?:"([^"]*)")?[^;"]*?(\balways\s*)?;\s*$'
)
NGINX_ADD_HEADER_LINE = re.compile(r'^\s*add_header\b')

NGINX_SERVER_TOKENS = re.compile(r'^\s*server_tokens off;', re.MULTILINE)
NGINX_DOTFILES = re.compile(
    r'^ *location ~ ' + re.escape(r'/\.(?!well-known/)') + r' \{\s*return 404;\s*\}\n',
    re.MULTILINE,
)
NGINX_REGEX_LOCATION = re.compile(r'^[ \t]*location ~\*? ', re.MULTILINE)
# A prefix location, plain or `^~`; `=` and the regex forms start with no `/`.
NGINX_PREFIX_LOCATION = re.compile(r'^[ \t]*location (\^~ )?(/\S*) \{', re.MULTILINE)
NGINX_LOCATION_HEAD = re.compile(r'^[ \t]*location[ \t]+(~[*]?)[ \t]+(\S+)[ \t]*\{')
NGINX_SECURITY_TXT = 'location = /.well-known/security.txt {'
NGINX_LEGACY_SECURITY_TXT = 'location = /security.txt {'
NGINX_LEGACY_REDIRECT = re.compile(
    r'^\s*return 30[1278] /\.well-known/security\.txt;', re.MULTILINE
)

# Requests a scanner sends at a path that names another stack, or a backup copy
# of a file. Every one of them must reach a location that answers 404: the SPA
# fallback's 200 index.html reads as a hit and lists the instance as running
# WordPress or PHP.
PROBE_URIS = (
    '/wp-config.php.save',
    '/wp-admin',
    '/wp-login.php',
    '/wp/',
    '/wp',
    '/wordpress',
    '/wordpress/wp-admin',
    '/vendor/phpunit/phpunit/phpunit.xsd',
    '/cgi-bin/check',
    '/phpmyadmin',
    '/phpMyAdmin/index.php',
    '/config.php',
    '/config.asp',
    '/config.aspx',
    '/config.jsp',
    '/config.cgi',
    '/config.bak',
    '/config.old',
    '/config.orig',
    '/config.save',
    '/config.swp',
    '/config.php~',
    '/X.PHP',
    '/WP-ADMIN',
)


def check_caddyfile(text: str) -> list[str]:
    problems: list[str] = []
    if not CADDY_MATCHER.search(text):
        problems.append(
            'Caddyfile: no `@publicApi` matcher for `path /public/*` that excludes '
            'requests asking for text/html'
        )
    proxy = text.find(CADDY_PROXY)
    if proxy == -1:
        problems.append(f'Caddyfile: missing `{CADDY_PROXY}`')
    elif proxy > text.find(CADDY_CATCH_ALL):
        problems.append(
            f'Caddyfile: `{CADDY_PROXY}` comes after the catch-all and never runs'
        )
    return problems


def check_nginx(text: str) -> list[str]:
    start = text.find('location /public/ {')
    if start == -1:
        return ['nginx.conf: no `location /public/` block']
    block = text[start : text.find('\n    }', start)]
    problems: list[str] = []
    if NGINX_PROXY not in block:
        problems.append(f'nginx.conf: `location /public/` lacks `{NGINX_PROXY}`')
    if not NGINX_NAVIGATION.search(block):
        problems.append(
            'nginx.conf: `location /public/` does not hand text/html navigations back to the SPA'
        )
    return problems


def check_nginx_document_cache(text: str) -> list[str]:
    start = text.find('location = /index.html {')
    if start == -1:
        return ['nginx.conf: no `location = /index.html` block']
    block = text[start : text.find('\n    }', start)]
    problems: list[str] = []
    if 'expires -1;' not in block:
        problems.append(
            'nginx.conf: `location = /index.html` lacks `expires -1;`, so the browser may '
            "answer the attestation page's own JSON GET with the cached HTML"
        )
    if 'add_header' in block:
        problems.append(
            'nginx.conf: `location = /index.html` uses add_header, which drops the '
            'server-level CSP and X-Frame-Options from the document'
        )
    return problems


_HeaderBlock = tuple[str, int, dict[str, tuple[str | None, bool]]]


def _header_blocks(text: str) -> list[_HeaderBlock]:
    """Every nginx block that declares ``add_header``, with its header values.

    Returns ``(label, line number, {name: (quoted value or None, has always)})`` — outer
    ``server`` first, locations as encountered. The file is hand-formatted one
    directive per line — ``check_nginx_security_headers`` refuses an
    ``add_header`` that is not — so a brace-counting scan is enough: comments are
    dropped, ``{`` pushes the line's block and ``}`` pops it. Labels are the
    block's first line (``server``, ``location = /sw.js``), which is what a
    failure message should name.
    """
    stack: list[_HeaderBlock] = []
    blocks: list[_HeaderBlock] = []
    for line_no, raw in enumerate(text.splitlines(), 1):
        line = raw.split('#', 1)[0]
        header = NGINX_ADD_HEADER.match(line)
        if header and stack:
            stack[-1][2][header.group(1)] = (header.group(2), bool(header.group(3)))
        for _ in range(line.count('{')):
            stack.append((line.split('{', 1)[0].strip(), line_no, {}))
        for _ in range(line.count('}')):
            if stack:
                blocks.append(stack.pop())
    blocks.extend(reversed(stack))
    return blocks


def _without_always(headers: dict[str, tuple[str | None, bool]]) -> list[str]:
    return [h for h in SECURITY_HEADERS if h in headers and not headers[h][1]]


def check_nginx_security_headers(text: str) -> list[str]:
    """Refuse an nginx block whose own headers displace the security set.

    An ``add_header`` at server level is inherited only while every location
    below it declares none; the first location-level ``add_header`` discards
    the inherited set wholesale. The rule: a block may add Cache-Control, but
    then it carries CSP, X-Frame-Options, X-Content-Type-Options,
    Referrer-Policy and Permissions-Policy itself — with the same values, so a
    copied policy cannot go stale in one place. Every one of them also ends in
    ``always``: without it nginx adds the header to 2xx and 3xx responses only,
    so a 404 or a 502 would leave without the policy.
    """
    problems = [
        f'nginx.conf:{line_no}: an add_header that is not one whole directive on '
        'one line; this check reads the file line by line and would not see the '
        'header it sets'
        for line_no, raw in enumerate(text.splitlines(), 1)
        if NGINX_ADD_HEADER_LINE.match(code := raw.split('#', 1)[0])
        and not NGINX_ADD_HEADER.match(code)
    ]
    blocks = _header_blocks(text)
    server = next(
        (block for block in blocks if block[0] == 'server' and block[2]), None
    )
    if server is None:
        return problems + [
            'nginx.conf: no `server` block declares the security headers'
        ]
    expected = server[2]
    absent = [header for header in SECURITY_HEADERS if header not in expected]
    if absent:
        problems.append(
            'nginx.conf: the `server` block does not declare ' + ', '.join(absent)
        )
    unsealed = _without_always(server[2])
    if unsealed:
        problems.append(
            'nginx.conf: the `server` block declares '
            + ', '.join(unsealed)
            + ' without `always`, so error responses leave without them'
        )
    for label, line, headers in blocks:
        if not headers or label == 'server':
            continue
        missing = [header for header in SECURITY_HEADERS if header not in headers]
        if missing:
            problems.append(
                f'nginx.conf:{line}: `{label}` sets add_header of its own, so it '
                'inherits none from the server block; its responses leave without '
                + ', '.join(missing)
            )
            continue
        unsealed = _without_always(headers)
        if unsealed:
            problems.append(
                f'nginx.conf:{line}: `{label}` declares '
                + ', '.join(unsealed)
                + ' without `always`, so its 4xx and 5xx responses leave without them'
            )
        stale = [
            header
            for header in SECURITY_HEADERS
            if header in expected and headers[header][0] != expected[header][0]
        ]
        if stale:
            problems.append(
                f'nginx.conf:{line}: `{label}` carries a different value for '
                + ', '.join(stale)
                + ' than the server block; the edge would answer two policies'
            )
    return problems


def _regex_locations(text: str) -> list[tuple[str, str, bool]]:
    """Regex locations in file order: ``(operator, pattern, answers 404)``.

    A location body is read with brace counting over lines (the file is
    hand-formatted, one directive per line), so a comment cannot hide it.
    """
    lines = text.splitlines()
    locations: list[tuple[str, str, bool]] = []
    index = 0
    while index < len(lines):
        code = lines[index].split('#', 1)[0]
        head = NGINX_LOCATION_HEAD.match(code)
        if head is None:
            index += 1
            continue
        depth = code.count('{') - code.count('}')
        body = [code.split('{', 1)[1].split('}', 1)[0]] if depth <= 0 else []
        while index < len(lines) - 1 and depth > 0:
            index += 1
            code = lines[index].split('#', 1)[0]
            depth += code.count('{') - code.count('}')
            body.append(code if depth > 0 else code.split('}', 1)[0])
        locations.append(
            (head.group(1), head.group(2), ''.join(body).strip() == 'return 404;')
        )
        index += 1
    return locations


def _first_regex_match(locations: list[tuple[str, str, bool]], uri: str) -> bool | None:
    """Whether the first regex location matching ``uri`` answers 404; None if none.

    nginx evaluates regex locations in file order and answers with the first
    that matches, before any prefix location.
    """
    for operator, pattern, answers_404 in locations:
        try:
            if re.search(pattern, uri, re.IGNORECASE if operator == '~*' else 0):
                return answers_404
        except re.error:
            return False  # a pattern no request can be measured against
    return None


def check_nginx_probe_surface(text: str) -> list[str]:
    """Refuse an nginx that names its version or answers a probe with 200.

    Without a rule of its own, ``/.env``, ``/wp-admin`` and ``/config.php~``
    reach the SPA fallback and come back as ``200 index.html``: nothing leaks,
    but a scanner counts it as a hit. The dot-segment 404 rule must be the first
    regex location — the static-asset one matches ``/.env.js`` as well — and a
    rule for paths naming another stack or a backup copy must answer the probes
    listed in ``PROBE_URIS`` 404 before the fallback, case-insensitively.
    """
    code = '\n'.join(line.split('#', 1)[0] for line in text.splitlines()) + '\n'
    problems: list[str] = []
    if not NGINX_SERVER_TOKENS.search(code):
        problems.append(
            'nginx.conf: no `server_tokens off;`, so every response names the nginx version'
        )
    rule = NGINX_DOTFILES.search(code)
    if rule is None:
        problems.append(
            'nginx.conf: no `location ~ /\\.(?!well-known/)` returning 404, so a path '
            'with a dot-segment (/.env, /.git/config) is answered by the SPA fallback'
        )
    else:
        first = NGINX_REGEX_LOCATION.search(code)
        if first and first.start() < rule.start():
            problems.append(
                'nginx.conf: the dot-segment 404 rule is not the first regex location, '
                'so an earlier regex answers the probes it was meant to refuse'
            )
    locations = _regex_locations(code)
    unanswered = [
        uri for uri in PROBE_URIS if _first_regex_match(locations, uri) is None
    ]
    if unanswered:
        problems.append(
            'nginx.conf: no 404 rule answers a path naming another stack or a backup '
            'copy; the SPA fallback would answer 200 index.html: '
            + ', '.join(unanswered)
        )
    answered_with_app = [
        uri for uri in PROBE_URIS if _first_regex_match(locations, uri) is False
    ]
    if answered_with_app:
        problems.append(
            'nginx.conf: an earlier regex location answers a scanner probe with something '
            'other than 404, so a scanner reads it as a hit: '
            + ', '.join(answered_with_app)
        )
    return problems


def check_nginx_security_txt(text: str) -> list[str]:
    """Refuse an nginx that serves the SPA document where ``security.txt`` belongs.

    ``/.well-known/security.txt`` (RFC 9116) belongs to the operator of the
    instance, and the image ships none. Without a location of its own the SPA
    fallback answers it with ``200 index.html``; with one it either serves the
    operator's file as ``text/plain`` or answers nginx's own 404. The file is
    mounted outside the web root, so the block maps the address to it with
    ``alias`` and never falls back to the application.
    """
    code = '\n'.join(line.split('#', 1)[0] for line in text.splitlines()) + '\n'
    start = code.find(NGINX_SECURITY_TXT)
    if start == -1:
        return [
            'nginx.conf: no `location = /.well-known/security.txt` block, so the address '
            'is answered by the SPA fallback with the application start page'
        ]
    block = code[start : code.find('\n    }', start)]
    problems: list[str] = []
    if 'default_type text/plain;' not in block:
        problems.append(
            'nginx.conf: the security.txt location does not declare '
            '`default_type text/plain;`, so the operator file may carry the wrong type'
        )
    if 'charset utf-8;' not in block:
        problems.append(
            'nginx.conf: the security.txt location does not declare `charset utf-8;`, '
            'so the answer does not say what RFC 9116 §3 requires of the file'
        )
    if not re.search(r'^\s*alias\s+\S*security\.txt;', block, re.MULTILINE):
        problems.append(
            'nginx.conf: the security.txt location has no `alias` to the operator file, '
            'so it cannot serve one and does not answer 404 when none is provided'
        )
    if 'index.html' in block:
        problems.append(
            'nginx.conf: the security.txt location falls back to index.html, so an '
            'instance that provided no file answers with the application start page'
        )
    return problems + _check_legacy_security_txt(code)


def _check_legacy_security_txt(code: str) -> list[str]:
    """Refuse an nginx whose ``/security.txt`` reaches the SPA fallback.

    RFC 9116 §3 lets a site keep the file at the top level or redirect there to
    the ``/.well-known/`` one, and scanners ask for both. nginx answers an exact
    location first and a regex one next; a request neither takes ends at the
    fallback, which presents the start page as the policy. The exact block must
    answer 404 or a relative redirect to the ``/.well-known/`` address: an
    absolute one would name nginx's own port, which Caddy does not publish.
    """
    start = code.find(NGINX_LEGACY_SECURITY_TXT)
    if start == -1:
        if _first_regex_match(_regex_locations(code), '/security.txt') is True:
            return []
        return [
            'nginx.conf: /security.txt reaches the SPA fallback, so the legacy '
            'address answers with the application start page; add a '
            '`location = /security.txt` that answers 404 or redirects to '
            '/.well-known/security.txt'
        ]
    block = code[start : code.find('\n    }', start)]
    if re.search(r'^\s*return 404;', block, re.MULTILINE):
        return []
    if NGINX_LEGACY_REDIRECT.search(block) and 'absolute_redirect off;' in block:
        return []
    return [
        'nginx.conf: `location = /security.txt` neither answers 404 nor redirects, '
        'with `absolute_redirect off;`, to /.well-known/security.txt'
    ]


def check_security_txt_mount(compose: str, directory: Path) -> list[str]:
    """Refuse a frontend that cannot see the file its nginx maps ``security.txt`` to.

    The image's nginx answers ``/.well-known/security.txt`` from
    ``/operator/security-txt/security.txt``; the frontend service in the
    production compose file is what puts the operator's directory there. The
    two are a contract in two files, neither of which a type checker reads, so
    a rename in one of them would silently turn every instance's security.txt
    into a 404. The directory itself is tracked (through its ``.gitignore``) so
    a fresh checkout has somewhere to put the file; a missing one would let
    Docker create it owned by root, where the operator cannot write.
    """
    problems: list[str] = []
    if ':/operator/security-txt:ro' not in compose:
        problems.append(
            'docker-compose.prod.yml: the frontend service no longer mounts '
            '/operator/security-txt, so the file nginx aliases cannot reach the container'
        )
    if not directory.is_dir():
        problems.append(
            'security-txt/ is not in the checkout, so a fresh install has no directory '
            'for the operator file and Docker would create one owned by root'
        )
    return problems


def check_nginx_proxy_precedence(text: str) -> list[str]:
    """Refuse a proxying prefix location that a regex location can take over.

    nginx settles on the longest matching prefix and then, unless that prefix
    carries ``^~``, asks the regex locations and answers with the first that
    matches. The static-asset regex matches any path ending in ``.jpg``,
    ``.png`` or ``.svg``, so a plain ``location /uploads`` sent every stored
    photo to that block, which looked for it on disk and answered 404 — out
    of sight behind Caddy, which routes ``/uploads/*`` itself, and every photo
    lost on a deployment that reaches the frontend container directly. A
    block that hands paths to another server must therefore be ``^~``.

    ``location /public/`` is the one exception, and it is one by design: it
    also serves the SPA document to a navigation, so it stays under the
    regexes the way the SPA fallback does — ``^~`` would let ``/public/.env``
    asked as text/html bypass the dot-segment 404 and come back ``200
    index.html``. Its paths are a code or a URL-safe token, never a file name.
    """
    code = '\n'.join(line.split('#', 1)[0] for line in text.splitlines()) + '\n'
    problems: list[str] = []
    for match in NGINX_PREFIX_LOCATION.finditer(code):
        if match.group(1):
            continue
        block = code[match.end() : code.find('\n    }', match.end())]
        if 'proxy_pass' in block and not NGINX_NAVIGATION.search(block):
            path = match.group(2)
            problems.append(
                f'nginx.conf: `location {path}` proxies without `^~`, so a regex '
                f'location answers any {path} path it matches: one ending in '
                '.jpg or .svg reaches the static-asset block and 404s'
            )
    return problems


_LIVE_KEY = 'a-live-attestation-key_value'
_ATTESTATION_REQUEST_SAMPLES = (
    (
        f'GET /public/attestation/{_LIVE_KEY} HTTP/1.1',
        'GET /public/attestation/redacted HTTP/1.1',
    ),
    (
        f'GET /public/attestation/{_LIVE_KEY}?lang=pl HTTP/1.1',
        'GET /public/attestation/redacted?lang=pl HTTP/1.1',
    ),
    (
        f'POST /public/equipment/attestation/{_LIVE_KEY}/confirm?lang=pl HTTP/1.1',
        'POST /public/equipment/attestation/redacted/confirm?lang=pl HTTP/1.1',
    ),
    (
        f'GET /api/v1/equipment/public/attestation/{_LIVE_KEY} HTTP/1.1',
        'GET /api/v1/equipment/public/attestation/redacted HTTP/1.1',
    ),
    (
        'GET /api/v1/items?page=2 HTTP/1.1',
        'GET /api/v1/items?page=2 HTTP/1.1',
    ),
)
_ATTESTATION_REFERER_SAMPLES = (
    (
        f'https://app.example/public/attestation/{_LIVE_KEY}',
        'https://app.example/public/attestation/redacted',
    ),
    (
        f'https://app.example/public/attestation/{_LIVE_KEY}?lang=pl',
        'https://app.example/public/attestation/redacted?lang=pl',
    ),
    (
        f'https://app.example/public/equipment/attestation/{_LIVE_KEY}/confirm',
        'https://app.example/public/equipment/attestation/redacted/confirm',
    ),
    (
        'https://app.example/public/help/page',
        'https://app.example/public/help/page',
    ),
)
_RAW_LOG_PATH_VARIABLES = re.compile(
    r'\$(?:request_uri|request|uri|document_uri|http_referer)(?![A-Za-z0-9_])'
)


def _nginx_map_output(entries: list[tuple[str, str, str]], value: str) -> str:
    """Apply one nginx ``map`` regex entry, or leave *value* for its default."""
    for case_insensitive, pattern, template in entries:
        python_pattern = re.sub(r'\(\?<([A-Za-z_][A-Za-z0-9_]*)>', r'(?P<\1>', pattern)
        try:
            match = re.search(
                python_pattern, value, re.IGNORECASE if case_insensitive else 0
            )
        except re.error:
            continue
        if match is None:
            continue

        def substitute(placeholder: re.Match[str], match: re.Match[str] = match) -> str:
            name = placeholder.group(1) or placeholder.group(2)
            if name.isdigit():
                index = int(name)
                if index <= (match.lastindex or 0):
                    return match.group(index) or ''
                return placeholder.group(0)
            captured = match.groupdict().get(name)
            return captured if captured is not None else placeholder.group(0)

        return re.sub(
            r'\$\{([A-Za-z0-9_]+)\}|\$([A-Za-z0-9_]+)',
            substitute,
            template,
        )
    return value


def _nginx_maps(
    code: str,
) -> list[tuple[str, str, list[tuple[str, str, str]], str | None]]:
    """Read ``map`` blocks as ``(source, target, regex entries, default)``."""
    lines = code.splitlines()
    maps: list[tuple[str, str, list[tuple[str, str, str]], str | None]] = []
    index = 0
    while index < len(lines):
        head = re.match(r'^\s*map\s+(\$\w+)\s+(\$\w+)\s*\{', lines[index])
        if head is None:
            index += 1
            continue
        source, target = head.group(1), head.group(2)
        depth = lines[index].count('{') - lines[index].count('}')
        body: list[str] = []
        index += 1
        while index < len(lines) and depth > 0:
            line = lines[index]
            depth += line.count('{') - line.count('}')
            if depth > 0:
                body.append(line)
            index += 1
        entries: list[tuple[str, str, str]] = []
        default: str | None = None
        for raw in body:
            entry = raw.strip()
            if not entry:
                continue
            default_match = re.match(r'^default\s+(\S+)\s*;$', entry)
            if default_match:
                default = default_match.group(1)
                continue
            try:
                parts = shlex.split(entry.removesuffix(';'))
            except ValueError:
                continue
            if len(parts) < 2 or not parts[0].startswith('~'):
                continue
            pattern = parts[0][1:]
            case_insensitive = ''
            if pattern.startswith('*'):
                pattern = pattern[1:]
                case_insensitive = '*'
            entries.append((case_insensitive, pattern, parts[1]))
        maps.append((source, target, entries, default))
    return maps


def _map_masks_samples(
    source: str,
    entries: list[tuple[str, str, str]],
    default: str | None,
    samples: tuple[tuple[str, str], ...],
) -> bool:
    if default != source:
        return False
    return all(
        _nginx_map_output(entries, value) == expected for value, expected in samples
    )


def _masked_map_targets(code: str) -> tuple[set[str], set[str]]:
    """Variables of maps that mask the key in both places, by field."""
    request_targets: set[str] = set()
    referer_targets: set[str] = set()
    for source, target, entries, default in _nginx_maps(code):
        if source == '$request':
            samples = _ATTESTATION_REQUEST_SAMPLES
        elif source == '$request_uri':
            samples = tuple(
                (value.split(' ', 2)[1], expected.split(' ', 2)[1])
                for value, expected in _ATTESTATION_REQUEST_SAMPLES
            )
        elif source == '$http_referer':
            samples = _ATTESTATION_REFERER_SAMPLES
        else:
            continue
        if not _map_masks_samples(source, entries, default, samples):
            continue
        if source == '$http_referer':
            referer_targets.add(target)
        else:
            request_targets.add(target)
    return request_targets, referer_targets


def _safe_log_formats(
    code: str, request_targets: set[str], referer_targets: set[str]
) -> set[str]:
    formats = {
        match.group(1): match.group(2)
        for match in re.finditer(r'(?ms)^[ \t]*log_format[ \t]+(\S+)[ \t]+(.*?);', code)
    }

    def references(body: str, target: str) -> bool:
        return re.search(re.escape(target) + r'(?![A-Za-z0-9_])', body) is not None

    return {
        name
        for name, body in formats.items()
        if _RAW_LOG_PATH_VARIABLES.search(body) is None
        and any(references(body, target) for target in request_targets)
        and any(references(body, target) for target in referer_targets)
    }


def _access_log_problems(code: str, safe_formats: set[str]) -> list[str]:
    directives = re.findall(r'(?m)^\s*access_log\s+([^;]+);', code)
    active = False
    unmasked: list[str] = []
    for args in directives:
        try:
            parts = shlex.split(args)
        except ValueError:
            parts = args.split()
        if not parts or parts == ['off']:
            continue
        format_name = parts[1] if len(parts) > 1 else 'combined'
        if format_name in safe_formats:
            active = True
        else:
            unmasked.append(f'{parts[0]} ({format_name})')
    problems: list[str] = []
    if not directives:
        problems.append(
            'nginx.conf: the server never sets `access_log` to a masked format; '
            'the inherited `main` format writes `$request` and `$http_referer` raw'
        )
    elif not active:
        problems.append(
            'nginx.conf: no `access_log` uses a format that masks both the '
            'attestation key in the request path and the Referer header'
        )
    if unmasked:
        problems.append(
            'nginx.conf: an `access_log` uses an unmasked format: '
            + ', '.join(unmasked)
        )
    return problems


def _error_log_problems(code: str) -> list[str]:
    directives = re.findall(r'(?m)^\s*error_log\s+([^;]+);', code)
    if not directives:
        return [
            'nginx.conf: no `error_log` raises the server above request-level '
            'errors, which repeat the raw request path, upstream URL and Referer'
        ]
    unsafely_logged: list[str] = []
    for args in directives:
        try:
            parts = shlex.split(args)
        except ValueError:
            parts = args.split()
        if len(parts) < 2 or parts[1] not in {'crit', 'alert', 'emerg'}:
            unsafely_logged.append(' '.join(parts))
    if unsafely_logged:
        return [
            'nginx.conf: an `error_log` keeps request-level lines that repeat the '
            'raw attestation key: ' + ', '.join(unsafely_logged)
        ]
    return []


def check_nginx_log_masking(text: str) -> list[str]:
    """Refuse nginx logging that writes an attestation key verbatim.

    The attestation page's own address and the API calls it makes carry the
    holder's key as a path segment, and the page's asset requests carry the
    page address in ``Referer``. The frontend container's access log reaches
    journald, so both fields go through a ``map`` that replaces the segment
    after ``/attestation/`` with ``redacted``, and the server's ``access_log``
    names a format that uses those masked variables instead of ``main``. The
    error log has no format to mask and repeats the request line and referrer
    on request failures, so the server also raises its level above those lines.
    """
    code = '\n'.join(line.split('#', 1)[0] for line in text.splitlines())
    request_targets, referer_targets = _masked_map_targets(code)
    problems: list[str] = []
    if not request_targets:
        problems.append(
            'nginx.conf: no `map` masks the attestation key in the request path '
            '(`$request` or `$request_uri`); the access log would keep a live key'
        )
    if not referer_targets:
        problems.append(
            'nginx.conf: no `map` masks the attestation key in the Referer header '
            '(`$http_referer`); an asset request would keep a live key'
        )
    safe_formats = _safe_log_formats(code, request_targets, referer_targets)
    return (
        problems + _access_log_problems(code, safe_formats) + _error_log_problems(code)
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--caddyfile', type=Path, default=REPO_ROOT / 'Caddyfile')
    parser.add_argument(
        '--nginx', type=Path, default=REPO_ROOT / 'frontend' / 'nginx.conf'
    )
    parser.add_argument(
        '--compose', type=Path, default=REPO_ROOT / 'docker-compose.prod.yml'
    )
    args = parser.parse_args(argv)

    nginx = args.nginx.read_text()
    problems = (
        check_caddyfile(args.caddyfile.read_text())
        + check_nginx(nginx)
        + check_nginx_document_cache(nginx)
        + check_nginx_log_masking(nginx)
        + check_nginx_security_headers(nginx)
        + check_nginx_probe_surface(nginx)
        + check_nginx_security_txt(nginx)
        + check_security_txt_mount(args.compose.read_text(), REPO_ROOT / 'security-txt')
        + check_nginx_proxy_precedence(nginx)
    )
    for problem in problems:
        print(problem, file=sys.stderr)
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main())
