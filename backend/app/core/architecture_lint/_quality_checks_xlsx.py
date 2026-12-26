"""Guardrail: a workbook is never written on the event loop.

Writing a spreadsheet holds the interpreter for the whole sheet, so inside an
async function every other request of the worker waits. The synchronous builders
of :mod:`app.core.xlsx_export` are refused inside an ``async def`` under
``app/api`` and the modules' routers: use
:func:`app.core.xlsx_export.xlsx_response_async`, or hand the builder to an
executor in a nested function.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass
from pathlib import Path

from ._constants import _is_test_file, _rel_parts
from ._quality_checks_transaction_ownership import _enclosing_qualname

#: Helpers that build a whole workbook before returning. ``xlsx_file_response``
#: is not one: it only streams a file a job wrote.
_BLOCKING_BUILDERS = frozenset(
    {
        'to_xlsx_response',
        'rows_to_xlsx_response',
        'write_rows_xlsx',
    }
)

_NESTED_CODE = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)


@dataclass(frozen=True)
class AsyncWorkbookBuild:
    """One synchronous workbook builder called in an async function's body."""

    rel_path: str
    qualname: str
    helper: str
    lineno: int


def _called_name(call: ast.Call) -> str | None:
    """The bare name of *call*'s callee, whether written plain or after a dot."""
    func = call.func
    if isinstance(func, ast.Name):
        return func.id
    if isinstance(func, ast.Attribute):
        return func.attr
    return None


def _calls_in_the_async_body(function: ast.AsyncFunctionDef) -> list[ast.Call]:
    """Calls that run in *function*'s own body, on the event loop.

    A nested ``def`` or ``lambda`` is how work is offloaded, so it is skipped.
    """
    calls: list[ast.Call] = []
    pending: list[ast.AST] = list(function.body)
    while pending:
        node = pending.pop()
        if isinstance(node, _NESTED_CODE):
            continue
        if isinstance(node, ast.Call):
            calls.append(node)
        pending.extend(ast.iter_child_nodes(node))
    return calls


def collect_async_workbook_builds(roots: list[Path]) -> list[AsyncWorkbookBuild]:
    """Every blocking workbook builder called in an async body under *roots*."""
    builds: list[AsyncWorkbookBuild] = []
    for root in roots:
        if not root.is_dir():
            continue
        for py_file in sorted(root.rglob('*.py')):
            rel = _rel_parts(py_file, root)
            if _is_test_file(py_file, root) or '__pycache__' in rel:
                continue
            try:
                tree = ast.parse(py_file.read_text(encoding='utf-8'))
            except (SyntaxError, OSError, UnicodeDecodeError):
                continue
            rel_path = '/'.join(rel)
            for node in ast.walk(tree):
                if not isinstance(node, ast.AsyncFunctionDef):
                    continue
                for call in _calls_in_the_async_body(node):
                    helper = _called_name(call)
                    if helper not in _BLOCKING_BUILDERS:
                        continue
                    builds.append(
                        AsyncWorkbookBuild(
                            rel_path=rel_path,
                            qualname=_enclosing_qualname(tree, call.lineno),
                            helper=helper,
                            lineno=call.lineno,
                        )
                    )
    return builds


def _check_async_workbook_builds(roots: list[Path]) -> list[str]:
    """Emit an ``::error`` per workbook built in an async function's body."""
    return [
        f'::error '
        f'{build.rel_path}:{build.lineno}: {build.qualname} calls '
        f'{build.helper} in an async body — it writes the whole workbook on '
        f'the event loop, and every other request of the worker waits for '
        f'the file. Await app.core.xlsx_export.xlsx_response_async, which '
        f'writes it off the event loop.'
        for build in collect_async_workbook_builds(roots)
    ]
