#!/usr/bin/env python3
"""Gate: a test must not hard-code a calendar date that "now" will overtake.

``expiry_date = '2027-01-31'`` silently turns from future into past, so the gate
looks for such literals.

Flagged: an absolute date in a test file — an ISO literal (with or without a
time) or a constructor call (``date(2027, 1, 31)``, ``datetime(...)``,
``new Date(2027, 0, 31)``) — on or after today. A past date stays past, and 2099
or later is a sentinel for "never", so the clock alone never turns the gate red.

``time-bomb-allowlist.json`` exempts a literal in a file (every occurrence) and
requires a reason, such as a round-trip test that never reads the clock. An entry
without one fails; an entry that no longer fires is only reported.

Prefer a date relative to the clock (``date.today() + timedelta(days=30)``,
``addDays(new Date(), 30)``).

Second rule: a backend test file may not read the clock at import time (module or
class body, decorator, default argument). Collection and request can straddle
midnight UTC and disagree by a day; read it in the test or a helper.

Standard library only: it runs on the host, where ``make lint`` lives.

    python3 backend/scripts/check_time_bombs.py [--today YYYY-MM-DD]
"""

from __future__ import annotations

import argparse
import ast
import json
import re
import subprocess
import sys
from datetime import date
from pathlib import Path
from typing import NamedTuple

_ROOT = Path(__file__).resolve().parents[2]
_ALLOWLIST = Path(__file__).with_name('time-bomb-allowlist.json')

# Test files only, in every root a gate collects them from. Backend: pytest.ini's
# ``testpaths`` (backend/tests, any ``tests`` directory in backend/app, and
# ``test_*.py`` beside the code). Frontend: ``*.test.ts(x)`` in src, the lint
# scripts' ``*.test.mjs``, and all of frontend/tests.
_SENTINEL_YEAR = 2099

_BACKEND_TEST = re.compile(
    r'^backend/(?:tests/.+|app/(?:.+/)?tests/.+|app/(?:.+/)?test_[^/]+)\.py$'
)
_FRONTEND_TEST = re.compile(
    r'^frontend/(?:src/.+\.(?:test|spec)\.tsx?|scripts/.+\.test\.mjs|tests/.+\.tsx?)$'
)

_ISO = re.compile(r'(?<![\d-])(\d{4})-(\d{2})-(\d{2})(?![\d-]\d)')
_CALL = re.compile(
    r'\b(?P<fn>date|datetime|new Date)\(\s*(?P<y>\d{4})\s*,\s*(?P<m>\d{1,2})\s*,\s*(?P<d>\d{1,2})\b'
)


_CLOCK_READS = frozenset({'today', 'now', 'utcnow'})
_DEFS = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)


class ClockRead(NamedTuple):
    path: str
    line: int
    call: str


class Hit(NamedTuple):
    path: str
    line: int
    literal: str
    day: date


def _day(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def scan_text(path: str, text: str) -> list[Hit]:
    """Every absolute date in ``text``, as written, with its line."""
    hits: list[Hit] = []
    for number, line in enumerate(text.splitlines(), start=1):
        for match in _ISO.finditer(line):
            day = _day(*(int(g) for g in match.groups()))
            if day:
                hits.append(Hit(path, number, match.group(0), day))
        for match in _CALL.finditer(line):
            month = int(match['m'])
            if match['fn'] == 'new Date':
                month += 1  # JavaScript months count from zero
            day = _day(int(match['y']), month, int(match['d']))
            if day:
                hits.append(Hit(path, number, match.group(0), day))
    return hits


def _import_time_nodes(body: list[ast.stmt]) -> list[ast.AST]:
    """The nodes Python evaluates while importing a module with this body: class
    bodies, decorators and defaults, but not function bodies.
    """
    nodes: list[ast.AST] = []
    for stmt in body:
        if isinstance(stmt, _DEFS):
            nodes.extend(stmt.decorator_list)
            if isinstance(stmt, ast.ClassDef):
                nodes.extend(stmt.bases)
                nodes.extend(_import_time_nodes(stmt.body))
            else:
                args = stmt.args
                nodes.extend(args.defaults)
                nodes.extend(d for d in args.kw_defaults if d is not None)
        else:
            nodes.append(stmt)
    return nodes


def scan_clock(path: str, text: str) -> list[ClockRead]:
    """Every clock read a Python test module performs while it is imported."""
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return []
    reads: list[ClockRead] = []
    pending = _import_time_nodes(tree.body)
    while pending:
        node = pending.pop()
        if isinstance(node, ast.Lambda):
            continue  # its body waits for a call
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr in _CLOCK_READS
        ):
            reads.append(ClockRead(path, node.lineno, f'.{node.func.attr}()'))
        pending.extend(ast.iter_child_nodes(node))
    return sorted(set(reads))


def load_allowlist(raw: str) -> tuple[dict[tuple[str, str], str], list[str]]:
    """(path, literal) -> reason, and a message per malformed entry."""
    entries: dict[tuple[str, str], str] = {}
    problems: list[str] = []
    for index, entry in enumerate(json.loads(raw).get('entries', [])):
        path, literal = entry.get('path', ''), entry.get('literal', '')
        reason = str(entry.get('reason', '')).strip()
        if not path or not literal:
            problems.append(f'allowlist entry {index}: needs "path" and "literal"')
        elif not reason:
            problems.append(f'allowlist entry {path} {literal}: needs a "reason"')
        else:
            entries[(path, literal)] = reason
    return entries, problems


def check(
    files: dict[str, str], allowlist_raw: str, today: date
) -> tuple[list[Hit], list[str], list[str]]:
    """(unlisted hits, allowlist problems, stale allowlist entries)."""
    allowed, problems = load_allowlist(allowlist_raw)
    used: set[tuple[str, str]] = set()
    unlisted: list[Hit] = []
    for path, text in sorted(files.items()):
        for hit in scan_text(path, text):
            if hit.day < today or hit.day.year >= _SENTINEL_YEAR:
                continue
            if (hit.path, hit.literal) in allowed:
                used.add((hit.path, hit.literal))
            else:
                unlisted.append(hit)
    stale = [f'{p} {lit}' for p, lit in sorted(set(allowed) - used)]
    return unlisted, problems, stale


def check_clock(files: dict[str, str]) -> list[ClockRead]:
    """Import-time clock reads in the backend's Python test files."""
    return [
        read
        for path, text in sorted(files.items())
        if _BACKEND_TEST.match(path)
        for read in scan_clock(path, text)
    ]


def _tracked_test_files() -> dict[str, str]:
    names = subprocess.run(
        ['git', 'ls-files', '-z', '--', 'backend/tests', 'backend/app', 'frontend'],
        cwd=_ROOT,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.split('\0')
    files: dict[str, str] = {}
    for name in names:
        if name and (_BACKEND_TEST.match(name) or _FRONTEND_TEST.match(name)):
            target = _ROOT / name
            if target.is_file():
                files[name] = target.read_text(encoding='utf-8', errors='replace')
    return files


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--today', type=date.fromisoformat, default=date.today())
    args = parser.parse_args()

    files = _tracked_test_files()
    if not files:
        print('check_time_bombs: no test files found — wrong working tree?')
        return 2
    unlisted, problems, stale = check(
        files, _ALLOWLIST.read_text(encoding='utf-8'), args.today
    )
    for note in stale:
        print(f'note: allowlist entry no longer fires: {note}')
    for problem in problems:
        print(f'FAIL: {problem}')
    for hit in unlisted:
        print(
            f'FAIL: {hit.path}:{hit.line}: {hit.literal} is on or after '
            f'{args.today} — write it relative to the clock, or allowlist it '
            f'with a reason in backend/scripts/{_ALLOWLIST.name}'
        )
    clock_reads = check_clock(files)
    for read in clock_reads:
        print(
            f'FAIL: {read.path}:{read.line}: {read.call} is read when the module '
            'is imported — read the clock inside the test or a helper function, '
            'so a run that crosses midnight UTC cannot split the day'
        )
    if unlisted or problems or clock_reads:
        return 1
    print(f'time bombs: {len(files)} test files, none unlisted')
    return 0


if __name__ == '__main__':
    sys.exit(main())
