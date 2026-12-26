"""Sync/async pair checks: ``foo_sync.py``/``foo_async.py`` files and same-named
module-level functions.

No file or function length is measured: a line count forces splits by number,
not by responsibility. Branches are measured by ruff (C901) and ESLint
(``complexity``).
"""

from __future__ import annotations

import ast
from pathlib import Path

from ._constants import _is_test_file, _rel, _rel_parts


def _check_sync_async_file_pairs(app_root: Path) -> list[str]:
    """``::notice`` (non-blocking) per foo_sync.py / foo_async.py pair."""
    warnings: list[str] = []
    seen_async: dict[Path, Path] = {}

    for py_file in sorted(app_root.rglob('*_async.py')):
        if _is_test_file(py_file, app_root):
            continue
        seen_async[py_file.parent / py_file.name.replace('_async.py', '')] = py_file

    for py_file in sorted(app_root.rglob('*_sync.py')):
        if _is_test_file(py_file, app_root):
            continue
        stem = py_file.parent / py_file.name.replace('_sync.py', '')
        if stem in seen_async:
            async_file = seen_async[stem]
            rel_sync = py_file.relative_to(Path.cwd())
            rel_async = async_file.relative_to(Path.cwd())
            warnings.append(
                f'::notice file={rel_sync},title=Architecture: sync/async file pair detected::'
                f'Found {rel_sync.name} alongside {rel_async.name}. '
                f'Prefer async-only; delete the sync variant or merge into a single async file. '
                f'One of the pair is redundant; the async one is the one to keep.'
            )
    return warnings


def _check_sync_async_function_pairs(app_root: Path) -> list[str]:
    """Warn on a module-level sync and async function with the same name.

    Methods are ignored on purpose: a mirrored API across wrapper classes (e.g.
    ``AsyncModuleScopedSession``) is legitimate.
    """
    warnings: list[str] = []
    for py_file in sorted(app_root.rglob('*.py')):
        if _is_test_file(py_file, app_root) or '__pycache__' in _rel_parts(
            py_file, app_root
        ):
            continue
        try:
            tree = ast.parse(py_file.read_text(encoding='utf-8'))
        except (SyntaxError, UnicodeDecodeError):
            continue
        sync_funcs = {
            node.name for node in tree.body if isinstance(node, ast.FunctionDef)
        }
        async_funcs = {
            node.name for node in tree.body if isinstance(node, ast.AsyncFunctionDef)
        }
        pairs = (sync_funcs & async_funcs) - {'__init__'}
        if pairs:
            rel = _rel(py_file)
            names = ', '.join(sorted(pairs))
            warnings.append(
                f'::warning file={rel},title=Code quality: sync/async function pairs::'
                f'{rel} has sync+async functions with same name: {names}. '
                f'Prefer async-only; remove sync variants.'
            )
    return warnings
