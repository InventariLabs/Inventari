"""Guardrail: services, core and vertical modules never commit or roll back.

They flush and the caller commits; for a request that is
``app/database.py::get_async_db``, once, on success. A mid-stack commit splits
the caller's unit of work, and a rollback erases everything the caller wrote,
journal entries included.

Any ``.commit()``/``.rollback()`` call counts, whatever the receiver is named.

Transaction owners (the request dependency, CLI, seeds, background jobs) are
listed in ``transaction_owner_allowlist.txt``: a grant, not debt. Other sites
ride ``transaction_ownership_baseline.txt`` (commits) or
``transaction_rollback_baseline.txt``, keyed per site ``path::qualname@N``, the
Nth such operation in that function, so an added one is uncovered.

``app/core/architecture_lint/`` is skipped.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass
from pathlib import Path

from ._constants import _is_test_file, _rel_parts
from ._run_cache import once_per_run

#: The two session operations only a transaction owner may perform.
_TRANSACTION_OPS = frozenset({'commit', 'rollback'})

_MESSAGES = {
    'commit': 'the caller owns the commit; flush and return.',
    'rollback': 'the caller owns the transaction; raise instead of rolling back.',
}


@dataclass(frozen=True)
class _TransactionSite:
    """One ``.commit()``/``.rollback()`` call.

    ``ordinal`` is 1-based among the same operations in the same function, so
    the key identifies the site.
    """

    rel_path: str
    qualname: str
    op: str
    ordinal: int
    lineno: int
    receiver: str

    @property
    def key(self) -> str:
        return f'{self.rel_path}::{self.qualname}@{self.ordinal}'

    @property
    def owner_key(self) -> str:
        """Function-level key, the shape the owner allowlist speaks."""
        return f'{self.rel_path}::{self.qualname}'


def _enclosing_qualname(tree: ast.AST, lineno: int) -> str:
    """The dotted name of the innermost function/class containing *lineno*.

    Used in keys instead of the line number, which moves with every edit above.
    """
    best = ''
    for node in ast.walk(tree):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            continue
        if not (node.lineno <= lineno <= getattr(node, 'end_lineno', node.lineno)):
            continue
        if isinstance(node, ast.ClassDef):
            best = f'{best}{node.name}.'
        else:
            best = f'{best}{node.name}'
    return best or '<module>'


@once_per_run
def _collect_transaction_sites(roots: list[Path]) -> list[_TransactionSite]:
    """Every ``.commit()``/``.rollback()`` call in the flush-only layers."""
    sites: list[_TransactionSite] = []
    for root in roots:
        if not root.is_dir():
            continue
        for py_file in sorted(root.rglob('*.py')):
            rel = _rel_parts(py_file, root)
            if _is_test_file(py_file, root) or '__pycache__' in rel:
                continue
            rel_path = '/'.join(rel)
            if 'architecture_lint' in rel:
                continue
            try:
                src = py_file.read_text(encoding='utf-8')
                tree = ast.parse(src)
            except (SyntaxError, OSError, UnicodeDecodeError):
                continue
            # The tree, not the text: prose naming a commit does not count.
            calls: list[tuple[int, int, str, str]] = []
            for node in ast.walk(tree):
                if not isinstance(node, ast.Call):
                    continue
                func = node.func
                if (
                    not isinstance(func, ast.Attribute)
                    or func.attr not in _TRANSACTION_OPS
                ):
                    continue
                calls.append(
                    (node.lineno, node.col_offset, func.attr, ast.unparse(func.value))
                )
            calls.sort(key=lambda call: (call[0], call[1]))
            ordinals: dict[tuple[str, str], int] = {}
            for line_no, _col, op, receiver in calls:
                qualname = _enclosing_qualname(tree, line_no)
                ordinals[(qualname, op)] = ordinals.get((qualname, op), 0) + 1
                sites.append(
                    _TransactionSite(
                        rel_path=rel_path,
                        qualname=qualname,
                        op=op,
                        ordinal=ordinals[(qualname, op)],
                        lineno=line_no,
                        receiver=receiver,
                    )
                )
    return sites


def _check_transaction_ownership(
    roots: list[Path],
    *,
    commit_baseline: set[str] | None = None,
    rollback_baseline: set[str] | None = None,
    owner_allowlist: set[str] | None = None,
) -> tuple[list[str], list[str]]:
    """``::error``/``::notice`` per mid-stack commit and rollback.

    Args:
        roots: the directories to scan (``app/services``, ``app/core``,
            ``app/modules``).
        commit_baseline: ``relative/path.py::qualname@N`` commit sites
            accepted for now.
        rollback_baseline: the same shape for rollbacks.
        owner_allowlist: function-level ``relative/path.py::qualname`` keys
            whose transactions are legal.

    Returns:
        Annotations: commits first, rollbacks second.
    """
    commit_base = commit_baseline or set()
    rollback_base = rollback_baseline or set()
    allow = owner_allowlist or set()
    commit_errors: list[str] = []
    rollback_errors: list[str] = []
    for site in _collect_transaction_sites(roots):
        if site.owner_key in allow:
            continue
        accepted = site.key in (commit_base if site.op == 'commit' else rollback_base)
        entry = (
            f'::{"notice" if accepted else "error"} '
            f'{site.rel_path}:{site.lineno}: '
            f'{site.receiver}.{site.op}() inside {site.qualname} — '
            f'{_MESSAGES[site.op]}'
        )
        (commit_errors if site.op == 'commit' else rollback_errors).append(entry)
    return commit_errors, rollback_errors
