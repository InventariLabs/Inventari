#!/usr/bin/env python3
"""Gate: backend tests read the held clock, not the moving one.

A test that reads today or now on the moving clock asserts a moment the code
under test reads a little later, and on a run that crosses midnight UTC the
two disagree by a day. The root ``frozen_clock`` fixture holds the clock for
a whole test; this gate counts the reads that are made without it and refuses
a file that reads more than ``wall-clock-baseline.json`` records. A new file
starts at none.

A read is ``date.today()``, ``datetime.today()``, ``datetime.now()``,
``datetime.utcnow()``, ``time.time()``, ``time.time_ns()`` or the
application's ``utc_now()``. It is held, and not counted, when the file takes
``frozen_clock`` through ``pytestmark``, when its class or function takes it
(``usefixtures`` or an argument), or when it stands inside ``with
time_machine.travel(...)``.

Every recorded file carries a reason it keeps the moving clock: usually that
the code under test orders moments it stamps itself (FIFO layers, a
newest-first journal), so a held clock ties the stamps. Lower the counts with
``--write-baseline``; it keeps each reason and leaves a new entry's reason
empty, which this gate refuses until somebody writes it. A test that takes
the fixture only to leave the count, while its assertions still depend on the
moving clock, is for the reviewer to catch.

Tracked files only. Standard library only: it runs on the host, where
``make lint`` lives.

    python3 backend/scripts/check_wall_clock_reads.py [--write-baseline]
"""

from __future__ import annotations

import argparse
import ast
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from check_test_helper_copies import tracked_tests

_BASELINE = Path(__file__).with_name('wall-clock-baseline.json')
_FIXTURE = 'frozen_clock'
_READS = frozenset(
    {
        'datetime.date.today',
        'datetime.datetime.today',
        'datetime.datetime.now',
        'datetime.datetime.utcnow',
        'time.time',
        'time.time_ns',
        'app.core.datetimes.utc_now',
    }
)
_SCOPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)


def _imported_names(tree: ast.Module) -> dict[str, str]:
    """What each name an import binds stands for, as a dotted path."""
    names: dict[str, str] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                bound = alias.asname or alias.name.partition('.')[0]
                names[bound] = alias.name if alias.asname else bound
        elif isinstance(node, ast.ImportFrom) and node.module:
            for alias in node.names:
                names[alias.asname or alias.name] = f'{node.module}.{alias.name}'
    return names


def _dotted(node: ast.expr, names: dict[str, str]) -> str:
    parts: list[str] = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr)
        node = node.value
    if not isinstance(node, ast.Name) or node.id not in names:
        return ''
    return '.'.join([names[node.id], *reversed(parts)])


def _takes_fixture(expression: ast.AST) -> bool:
    """Whether *expression* spells ``usefixtures(... 'frozen_clock' ...)``."""
    return any(
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr == 'usefixtures'
        and any(
            isinstance(arg, ast.Constant) and arg.value == _FIXTURE for arg in node.args
        )
        for node in ast.walk(expression)
    )


def _marked(body: list[ast.stmt]) -> bool:
    """Whether a module or class body's ``pytestmark`` takes the fixture."""
    return any(
        isinstance(stmt, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == 'pytestmark' for t in stmt.targets)
        and _takes_fixture(stmt.value)
        for stmt in body
    )


def _holds_clock(node: ast.AST) -> bool:
    if any(_takes_fixture(d) for d in node.decorator_list):
        return True
    if isinstance(node, ast.ClassDef):
        return _marked(node.body)
    args = node.args
    return node.name == _FIXTURE or any(
        arg.arg == _FIXTURE for arg in [*args.posonlyargs, *args.args, *args.kwonlyargs]
    )


def _travels(node: ast.With | ast.AsyncWith, names: dict[str, str]) -> bool:
    return any(
        isinstance(item.context_expr, ast.Call)
        and _dotted(item.context_expr.func, names) == 'time_machine.travel'
        for item in node.items
    )


def scan(text: str) -> list[int]:
    """The lines of one test file that read the moving clock, once per read."""
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return []
    names = _imported_names(tree)
    lines: list[int] = []

    def visit(node: ast.AST, held: bool) -> None:
        if isinstance(node, _SCOPES):
            held = held or _holds_clock(node)
        if isinstance(node, (ast.With, ast.AsyncWith)) and _travels(node, names):
            for item in node.items:
                visit(item, held)
            for stmt in node.body:
                visit(stmt, True)
            return
        if not held and isinstance(node, ast.Call):
            if _dotted(node.func, names) in _READS:
                lines.append(node.lineno)
        for child in ast.iter_child_nodes(node):
            visit(child, held)

    visit(tree, _marked(tree.body))
    return sorted(lines)


def check(
    reads: dict[str, list[int]], baseline: dict[str, dict]
) -> tuple[list[str], list[str]]:
    """(what fails the gate, what the baseline could drop to)."""
    failures: list[str] = []
    for path, lines in sorted(reads.items()):
        allowed = baseline.get(path, {}).get('reads', 0)
        if len(lines) > allowed:
            where = ', '.join(str(line) for line in lines)
            failures.append(
                f'{path}: {len(lines)} reads of the moving clock, {allowed} recorded '
                f'(lines {where})'
            )
    for path, entry in sorted(baseline.items()):
        if not str(entry.get('reason', '')).strip():
            failures.append(
                f'{path}: its entry in {_BASELINE.name} gives no reason to keep '
                'the moving clock'
            )
    fallen = [
        f'{path}: {len(reads.get(path, []))} reads, {entry.get("reads", 0)} recorded'
        for path, entry in sorted(baseline.items())
        if len(reads.get(path, [])) < entry.get('reads', 0)
    ]
    return failures, fallen


def rewrite(reads: dict[str, list[int]], baseline: dict[str, dict]) -> dict[str, dict]:
    """The baseline of the tree as it stands, each recorded reason kept."""
    return {
        path: {
            'reads': len(lines),
            'reason': baseline.get(path, {}).get('reason', ''),
        }
        for path, lines in sorted(reads.items())
        if lines
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--write-baseline', action='store_true')
    args = parser.parse_args(argv)

    files = tracked_tests()
    if not files:
        print('check_wall_clock_reads: no test files found — wrong working tree?')
        return 2
    reads = {path: lines for path, text in files.items() if (lines := scan(text))}
    baseline = (
        json.loads(_BASELINE.read_text(encoding='utf-8')) if _BASELINE.exists() else {}
    )
    if args.write_baseline:
        written = rewrite(reads, baseline)
        _BASELINE.write_text(
            json.dumps(written, indent=2, ensure_ascii=False) + '\n', encoding='utf-8'
        )
        total = sum(entry['reads'] for entry in written.values())
        print(f'wall-clock baseline written: {total} reads in {len(written)} files')
        return 0

    failures, fallen = check(reads, baseline)
    for failure in failures:
        print(f'FAIL: {failure}')
    if failures:
        print(
            "Take the root fixture (pytest.mark.usefixtures('frozen_clock')), and "
            'shift it between steps whose order the code stamps; or record the file '
            'with --write-baseline and say why it keeps the moving clock.',
            file=sys.stderr,
        )
        return 1
    for note in fallen:
        print(f'note: {note} — run with --write-baseline to lock it in')
    total = sum(len(lines) for lines in reads.values())
    print(f'wall clock: {len(files)} test files, {total} recorded moving-clock reads')
    return 0


if __name__ == '__main__':
    sys.exit(main())
