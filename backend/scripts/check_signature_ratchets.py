#!/usr/bin/env python3
"""Gate: fewer signatures typed ``Any`` and fewer imports inside functions.

Two counts over the production code under ``backend/app``, each held per file
against ``signature-ratchets-baseline.json``:

* **any_signatures** -- functions with ``Any`` anywhere in their signature
  (a parameter, ``*args``, ``**kwargs`` or the return). mypy checks nothing
  across such a boundary: name the shape with a ``TypedDict``, a DTO or the
  class that is really passed. ``object`` is the type for a value the function
  only hands on or narrows.
* **local_imports** -- imports of this application (``app...`` or relative)
  inside a function body. Each one hides a dependency from a reader and from
  the import graph. Import at the top; where that closes a cycle, move the
  shared piece to a file both sides can import.

A file above its entry fails, and a file with no entry starts at 0. A file
below its entry passes with a note. ``--write-baseline`` rewrites the entries
from the tree and refuses to when either total would grow, so the counts only
go down.

Tests and migrations are not counted. Tracked files only. Standard library
only: it runs on the host, where ``make lint`` lives.

    python3 backend/scripts/check_signature_ratchets.py [--write-baseline]
"""

from __future__ import annotations

import argparse
import ast
import json
import re
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[2]
BASELINE = Path(__file__).with_name('signature-ratchets-baseline.json')

_FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)
_ANY = re.compile(r'\bAny\b')

WHAT = {
    'any_signatures': 'function(s) with Any in the signature',
    'local_imports': 'import(s) of the application inside a function',
}


def _mentions_any(annotation: ast.expr) -> bool:
    for node in ast.walk(annotation):
        if isinstance(node, ast.Name) and node.id == 'Any':
            return True
        if isinstance(node, ast.Attribute) and node.attr == 'Any':
            return True
        # A quoted annotation is a string holding the same expression.
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            if _ANY.search(node.value):
                return True
    return False


def any_signatures(tree: ast.Module) -> Iterator[int]:
    """The line of every function with ``Any`` in its signature."""
    for node in ast.walk(tree):
        if not isinstance(node, _FUNCTIONS):
            continue
        args = node.args
        parameters = [*args.posonlyargs, *args.args, *args.kwonlyargs]
        parameters += [a for a in (args.vararg, args.kwarg) if a is not None]
        annotations = [a.annotation for a in parameters] + [node.returns]
        if any(a is not None and _mentions_any(a) for a in annotations):
            yield node.lineno


def _is_app_import(node: ast.AST) -> bool:
    if isinstance(node, ast.ImportFrom):
        names = [node.module or '']
        if node.level:
            return True
    elif isinstance(node, ast.Import):
        names = [alias.name for alias in node.names]
    else:
        return False
    return any(name == 'app' or name.startswith('app.') for name in names)


def local_imports(tree: ast.Module) -> Iterator[int]:
    """The line of every application import inside a function body."""
    found: set[ast.AST] = set()
    for node in ast.walk(tree):
        if isinstance(node, _FUNCTIONS):
            found.update(child for child in ast.walk(node) if _is_app_import(child))
    yield from sorted(child.lineno for child in found)


COUNTERS = {'any_signatures': any_signatures, 'local_imports': local_imports}


def is_production(path: str) -> bool:
    parts = path.split('/')
    return (
        path.endswith('.py')
        and 'tests' not in parts
        and 'migrations' not in parts
        and not parts[-1].startswith('test_')
        and parts[-1] != 'conftest.py'
    )


def tracked_files() -> list[str]:
    out = subprocess.run(
        ['git', 'ls-files', '-z', '--', 'backend/app'],
        cwd=_ROOT,
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return sorted(
        name
        for name in out.split('\0')
        if is_production(name) and (_ROOT / name).is_file()
    )


def measure() -> dict[str, dict[str, list[int]]]:
    """Measure -> file -> the lines counted there."""
    found: dict[str, dict[str, list[int]]] = {key: {} for key in COUNTERS}
    for name in tracked_files():
        tree = ast.parse((_ROOT / name).read_text(encoding='utf-8'), filename=name)
        for key, counter in COUNTERS.items():
            if lines := list(counter(tree)):
                found[key][name] = lines
    return found


def read_baseline() -> dict[str, dict[str, int]]:
    if not BASELINE.exists():
        return {}
    body = json.loads(BASELINE.read_text(encoding='utf-8'))
    return {key: body.get(key, {}) for key in COUNTERS}


def write_baseline() -> list[str]:
    """Record the tree's counts; return why not, when a total would grow."""
    recorded = read_baseline()
    counts = {
        key: {name: len(lines) for name, lines in files.items()}
        for key, files in measure().items()
    }
    grown = [
        f'{key}: {sum(counts[key].values())} {WHAT[key]}, '
        f'{sum(recorded[key].values())} recorded.'
        for key in COUNTERS
        if recorded and sum(counts[key].values()) > sum(recorded[key].values())
    ]
    if grown:
        return grown
    body = {
        'about': (
            'Per file: functions with Any in the signature, and imports of the '
            'application inside a function. A ratchet: written only by '
            '`python3 backend/scripts/check_signature_ratchets.py '
            '--write-baseline`, and a file with no entry starts at 0.'
        ),
        **{key: dict(sorted(files.items())) for key, files in counts.items()},
    }
    BASELINE.write_text(json.dumps(body, indent=1) + '\n', encoding='utf-8')
    return []


def check() -> tuple[list[str], list[str]]:
    """Return (failures, notices)."""
    baseline = read_baseline()
    found = measure()
    failures: list[str] = []
    notices: list[str] = []
    for key, what in WHAT.items():
        allowed = baseline.get(key, {})
        for name, lines in sorted(found[key].items()):
            if len(lines) > allowed.get(name, 0):
                where = ', '.join(str(line) for line in lines)
                failures.append(
                    f'{name}: {len(lines)} {what} (allowed: {allowed.get(name, 0)}), '
                    f'at line(s) {where}.'
                )
        for name, count in sorted(allowed.items()):
            if len(found[key].get(name, [])) < count:
                notices.append(f'{name}: {key} below the recorded {count}.')
    return failures, notices


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--write-baseline', action='store_true')
    args = parser.parse_args(argv)
    if args.write_baseline:
        if refused := write_baseline():
            for message in refused:
                print(
                    f'::error title=Ratchet only goes down::{message}', file=sys.stderr
                )
            return 1
        totals = {key: sum(files.values()) for key, files in read_baseline().items()}
        print(f'signature ratchets written: {totals}')
        return 0
    failures, notices = check()
    for message in failures:
        print(f'::error title=Signature ratchet::{message}', file=sys.stderr)
    if failures:
        print(
            'What each count asks for: the docstring of this script.', file=sys.stderr
        )
    if notices:
        print(
            f'{len(notices)} count(s) are below their baseline; lower it with '
            f'`python3 backend/scripts/check_signature_ratchets.py --write-baseline`.'
        )
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
