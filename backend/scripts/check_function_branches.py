#!/usr/bin/env python3
"""Gate: no backend function above 25 branches, but those already recorded.

The count of a function is 1 plus every place its body can go two ways:

* ``if`` and ``elif``, a conditional expression, ``for``, ``while``, ``except``;
* each ``and`` / ``or`` between two conditions;
* a comprehension's ``for`` and each of its ``if``;
* a ``case``, but not the plain ``case _`` that takes what is left.

ruff's ``C901`` counts statements only, so a function that decides in
conditional expressions, ``or`` defaults and comprehensions passes it at any
size. The limit is the one ESLint's ``complexity`` holds in the frontend. A
function or class defined inside a function is counted on its own (a router
factory is not heavy for the endpoints it registers); a ``lambda`` belongs to
the function that writes it. Length is not measured: split a function by what
its parts do, and name them for it.

Functions above the limit stand in ``function-branches-baseline.json`` with the
count each had when it was recorded. The check fails on a function above the
limit with no entry, on one above its entry, and on an entry higher than the
function is now, so a slimmer function cannot grow back.

``--write-baseline`` rewrites the entries from the tree. It lowers and removes
them, and refuses to raise one or to add one, with one exception: a function
that was moved to another file under its own name, or renamed inside its file,
takes the entry it left, at the same count or a lower one.

Tests and migrations are not counted. Tracked files only. Standard library
only: it runs on the host, where ``make lint`` lives.

    python3 backend/scripts/check_function_branches.py [--write-baseline]
"""

from __future__ import annotations

import argparse
import ast
import json
import sys
from collections.abc import Iterator
from pathlib import Path

from check_signature_ratchets import tracked_files

_ROOT = Path(__file__).resolve().parents[2]
BASELINE = Path(__file__).with_name('function-branches-baseline.json')
LIMIT = 25

_FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)
_DEFINITIONS = (*_FUNCTIONS, ast.ClassDef)
_FORKS = (ast.If, ast.IfExp, ast.For, ast.AsyncFor, ast.While, ast.ExceptHandler)

#: (file, qualified name of the function) -> its count.
Counts = dict[tuple[str, str], int]


def _takes_what_is_left(case: ast.match_case) -> bool:
    pattern = case.pattern
    return (
        case.guard is None
        and isinstance(pattern, ast.MatchAs)
        and pattern.pattern is None
    )


def _forks_at(node: ast.AST) -> int:
    if isinstance(node, _FORKS):
        return 1
    if isinstance(node, ast.BoolOp):
        return len(node.values) - 1
    if isinstance(node, ast.comprehension):
        return 1 + len(node.ifs)
    if isinstance(node, ast.match_case):
        return 0 if _takes_what_is_left(node) else 1
    return 0


def _own_nodes(function: ast.AST) -> Iterator[ast.AST]:
    """Every node of *function* but those of a definition inside it."""
    for child in ast.iter_child_nodes(function):
        if not isinstance(child, _DEFINITIONS):
            yield child
            yield from _own_nodes(child)


def branches(function: ast.AST) -> int:
    return 1 + sum(_forks_at(node) for node in _own_nodes(function))


def functions(node: ast.AST, prefix: str = '') -> Iterator[tuple[str, int]]:
    """The qualified name and the count of every function under *node*."""
    for child in ast.iter_child_nodes(node):
        if not isinstance(child, _DEFINITIONS):
            yield from functions(child, prefix)
            continue
        name = f'{prefix}{child.name}'
        if isinstance(child, _FUNCTIONS):
            yield name, branches(child)
        yield from functions(child, f'{name}.')


def measure() -> Counts:
    """The count of every function; of one name's definitions, the heaviest."""
    found: Counts = {}
    for path in tracked_files():
        tree = ast.parse((_ROOT / path).read_text(encoding='utf-8'), filename=path)
        for name, count in functions(tree):
            found[path, name] = max(count, found.get((path, name), 0))
    return found


def read_baseline() -> Counts:
    if not BASELINE.exists():
        return {}
    files = json.loads(BASELINE.read_text(encoding='utf-8'))['functions']
    return {
        (path, name): count
        for path, entries in files.items()
        for name, count in entries.items()
    }


def moved_from(
    key: tuple[str, str], count: int, vacated: Counts
) -> tuple[str, str] | None:
    """The entry the function at *key* left when it was moved or renamed."""
    path, name = key
    own_name = name.rsplit('.', 1)[-1]
    fitting = [
        (old_name.rsplit('.', 1)[-1] != own_name, entry, (old_path, old_name))
        for (old_path, old_name), entry in vacated.items()
        if entry >= count
        and (old_path == path or old_name.rsplit('.', 1)[-1] == own_name)
    ]
    return min(fitting)[2] if fitting else None


def write_baseline() -> tuple[list[str], list[str]]:
    """Record the tree's counts; return (refusals, the entries that moved)."""
    recorded = read_baseline()
    found = measure()
    above = {key: count for key, count in found.items() if count > LIMIT}
    # An entry is free to move only when its function is gone from its place: one
    # that was slimmed below the limit has paid, and leaves nothing to inherit.
    vacated = {key: count for key, count in recorded.items() if key not in found}
    refused: list[str] = []
    moves: list[str] = []
    for key, count in sorted(above.items()) if BASELINE.exists() else ():
        path, name = key
        if key in recorded:
            if count > recorded[key]:
                refused.append(f'{path}: {name} {count}, recorded {recorded[key]}.')
            continue
        source = moved_from(key, count, vacated)
        if source is None:
            refused.append(f'{path}: {name} {count} is new above {LIMIT}.')
            continue
        moves.append(f'{path}: {name} {count} takes the entry of {source[1]}.')
        del vacated[source]
    if refused:
        return refused, []
    files: dict[str, dict[str, int]] = {}
    for (path, name), count in sorted(above.items()):
        files.setdefault(path, {})[name] = count
    body = {
        'about': (
            f'Functions above {LIMIT} branches, per file. A ratchet: written only '
            'by `python3 backend/scripts/check_function_branches.py '
            '--write-baseline`, which lowers and removes entries.'
        ),
        'functions': files,
    }
    BASELINE.write_text(json.dumps(body, indent=1) + '\n', encoding='utf-8')
    return [], moves


def check() -> list[str]:
    recorded = read_baseline()
    found = measure()
    failures = [
        f'{path}: {name} has {count} branches '
        f'(allowed: {recorded.get((path, name), LIMIT)}).'
        for (path, name), count in sorted(found.items())
        if count > recorded.get((path, name), LIMIT)
    ]
    for (path, name), entry in sorted(recorded.items()):
        count = found.get((path, name), 0)
        if count < entry:
            now = f'has {count}' if count else 'is gone'
            failures.append(
                f'{path}: {name} is recorded at {entry} and {now}; record it with '
                '`python3 backend/scripts/check_function_branches.py '
                '--write-baseline`.'
            )
    return failures


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--write-baseline', action='store_true')
    args = parser.parse_args(argv)
    if args.write_baseline:
        refused, moves = write_baseline()
        for message in refused:
            print(f'::error title=Ratchet only goes down::{message}', file=sys.stderr)
        for message in moves:
            print(message)
        if not refused:
            print(f'function branches written: {len(read_baseline())} function(s)')
        return 1 if refused else 0
    failures = check()
    for message in failures:
        print(f'::error title=Function branches::{message}', file=sys.stderr)
    if failures:
        print(
            'What is counted, and how to split: the docstring of this script.',
            file=sys.stderr,
        )
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
