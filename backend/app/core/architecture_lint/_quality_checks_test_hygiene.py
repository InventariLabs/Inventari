"""An assertion that admits a success and a refusal at once cannot fail.

Parses rather than greps, so ``status.HTTP_*`` constants count like digits. Only
``in`` comparisons inside an ``assert`` in test files are checked, and only a 2xx
with a >= 400 in one set: ``in (200, 201)`` narrows a shape, and a production
``if code in (200, 404)`` is a branch.
"""

from __future__ import annotations

import ast
import re
from collections.abc import Iterable
from pathlib import Path

from ._constants import _rel

#: ``status.HTTP_404_NOT_FOUND`` -> 404.
_HTTP_CONST = re.compile(r'^HTTP_(\d{3})_')


def _status_code(node: ast.AST) -> int | None:
    """The HTTP code an element stands for, written either way."""
    if isinstance(node, ast.Constant) and isinstance(node.value, int):
        return node.value
    if isinstance(node, ast.Attribute):
        match = _HTTP_CONST.match(node.attr)
        if match:
            return int(match.group(1))
    return None


def _mixed_codes(compare: ast.Compare) -> list[int]:
    """Codes of an ``x in (...)`` that holds both an answer and a refusal."""
    if not compare.ops or not isinstance(compare.ops[0], ast.In):
        return []
    container = compare.comparators[0]
    if not isinstance(container, ast.Tuple | ast.List | ast.Set):
        return []
    codes = [
        code
        for code in (_status_code(elt) for elt in container.elts)
        if code is not None
    ]
    if len(codes) < 2:
        return []
    if any(200 <= code < 300 for code in codes) and any(code >= 400 for code in codes):
        return sorted(codes)
    return []


def _test_functions(
    tree: ast.Module,
) -> Iterable[ast.FunctionDef | ast.AsyncFunctionDef]:
    for node in ast.walk(tree):
        if isinstance(
            node, ast.FunctionDef | ast.AsyncFunctionDef
        ) and node.name.startswith('test'):
            yield node


def _check_mixed_status_assertions(
    roots: Iterable[Path], baseline: set[str] | None = None
) -> list[str]:
    """One finding per assertion that accepts a 2xx and a >= 400 together.

    Keyed by ``path::test_name``, not line, so the baseline does not go stale.
    """
    baseline = baseline or set()
    findings: list[str] = []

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
            for func in _test_functions(tree):
                for node in ast.walk(func):
                    if not isinstance(node, ast.Assert):
                        continue
                    for compare in ast.walk(node.test):
                        if not isinstance(compare, ast.Compare):
                            continue
                        codes = _mixed_codes(compare)
                        if not codes:
                            continue
                        key = f'{rel}::{func.name}'
                        severity = 'notice' if key in baseline else 'error'
                        findings.append(
                            f'::{severity} file={rel},line={node.lineno},'
                            f'title=Test hygiene: assertion cannot fail::'
                            f'{func.name} accepts {codes} — a success and a '
                            f'refusal in one set, so it passes whichever the '
                            f'endpoint does. Name the one code the application '
                            f'returns; if the scenario genuinely reaches two, '
                            f'the test does not pin its own starting state.'
                        )
    return findings
