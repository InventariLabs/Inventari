"""A test that skips itself has to say why, who answers for it, and until when.

A ``pytest.skip()`` on a missing precondition stays green while nothing is
tested. Skips that depend on where a test runs are registered in
``app/core/test_skip_baseline.txt`` with an owner and an expiry, since such a
reason can stop being true unnoticed.

Both findings block: a skip with no entry, and an entry whose test runs
without skipping. Registered skips are ``::notice``. Fixtures, helpers outside test
functions and ``skipif`` markers are not scanned.
"""

from __future__ import annotations

import ast
from collections.abc import Iterable
from pathlib import Path

from ._constants import _rel


def _first_pytest_skip(func: ast.AST) -> ast.Call | None:
    """The first ``pytest.skip(...)`` anywhere inside *func*, nested helpers included."""
    for node in ast.walk(func):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == 'skip'
            and isinstance(node.func.value, ast.Name)
            and node.func.value.id == 'pytest'
        ):
            return node
    return None


def _tests_with_node_ids(
    tree: ast.Module,
) -> Iterable[tuple[str, ast.FunctionDef | ast.AsyncFunctionDef]]:
    """Top-level tests and test methods, named the way pytest names them."""
    for node in tree.body:
        if isinstance(node, ast.ClassDef):
            for member in node.body:
                if isinstance(
                    member, ast.FunctionDef | ast.AsyncFunctionDef
                ) and member.name.startswith('test'):
                    yield f'{node.name}::{member.name}', member
        elif isinstance(
            node, ast.FunctionDef | ast.AsyncFunctionDef
        ) and node.name.startswith('test'):
            yield node.name, node


def _check_test_skips(roots: Iterable[Path], registered: set[str]) -> list[str]:
    """One finding per unregistered skip and per entry with no skip behind it.

    Keyed by pytest node id, not line, so edits above do not break the match.
    """
    findings: list[str] = []
    skipping: set[str] = set()

    for root in roots:
        if not root.exists():
            continue
        for py_file in sorted(root.rglob('test_*.py')):
            if '__pycache__' in py_file.parts:
                continue
            try:
                tree = ast.parse(py_file.read_text(encoding='utf-8'))
            except (SyntaxError, OSError, UnicodeDecodeError, ValueError):
                continue
            rel = _rel(py_file)
            for node_id, func in _tests_with_node_ids(tree):
                call = _first_pytest_skip(func)
                if call is None:
                    continue
                key = f'{rel}::{node_id}'
                skipping.add(key)
                if key in registered:
                    findings.append(
                        f'::notice file={rel},line={call.lineno},'
                        f'title=Test hygiene: registered skip::{node_id}'
                    )
                    continue
                findings.append(
                    f'::error file={rel},line={call.lineno},'
                    f'title=Test hygiene: unregistered skip::{node_id} calls '
                    f'pytest.skip() with no entry in app/core/test_skip_baseline.txt. '
                    f'If the test can set up what it is waiting for, do that and '
                    f'assert it; a skip on missing data passes when the feature is '
                    f'gone. If the reason is the environment, register it: '
                    f'"{key} | owner=<who> | expires=<YYYY-MM-DD> | <reason>".'
                )

    for key in sorted(registered - skipping):
        findings.append(
            f'::error file=app/core/test_skip_baseline.txt,'
            f'title=Test hygiene: stale skip entry::{key} no longer skips '
            f'(or no longer exists). Delete the entry.'
        )
    return findings
