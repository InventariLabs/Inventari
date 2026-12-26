"""Guardrail: a new raw ``HTTPException`` raise is a decision, not a habit.

It answers ``detail`` as a plain string, with no code to branch on; routers use
the typed ``AppException`` subclasses (AGENTS.md §3). Sites are keyed
``path::qualname@N``, the Nth raw raise in that function, and the baseline is
empty.

Under ``app/services`` even importing anything that is or builds an HTTP error
is refused, with no baseline: services raise domain errors only
(``ServiceRejectionError``, ``EntityNotFoundError``), which ``app.main`` turns
into responses.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass
from pathlib import Path

from ._constants import _is_test_file, _rel_parts
from ._quality_checks_transaction_ownership import _enclosing_qualname
from ._run_cache import once_per_run

#: What a service may not import.
_HTTP_ERROR_NAMES = frozenset(
    {
        'HTTPException',
        'AppException',
        'NotFoundException',
        'ForbiddenException',
        'ConflictException',
        'ValidationException',
        'UnprocessableException',
        'catalogue_refusal',
        'catalogue_status_refusal',
        'get_org_owned_or_404_async',
    }
)


@dataclass(frozen=True)
class RawHttpExceptionSite:
    """One raw ``raise HTTPException(...)``.

    ``ordinal`` (1-based, per function) makes a second raise in a baselined
    function a new, uncovered site.
    """

    rel_path: str
    qualname: str
    ordinal: int
    lineno: int

    @property
    def key(self) -> str:
        return f'{self.rel_path}::{self.qualname}@{self.ordinal}'


def _is_http_exception_call(node: ast.expr | None) -> bool:
    """Is this expression ``HTTPException(...)``, bare or attribute-qualified?"""
    if not isinstance(node, ast.Call):
        return False
    func = node.func
    if isinstance(func, ast.Name):
        return func.id == 'HTTPException'
    if isinstance(func, ast.Attribute):
        return func.attr == 'HTTPException'
    return False


@once_per_run
def _collect_raw_http_exceptions(roots: list[Path]) -> list[RawHttpExceptionSite]:
    """Every raw ``raise HTTPException(...)`` under *roots*, tests excluded."""
    sites: list[RawHttpExceptionSite] = []
    for root in roots:
        if not root.is_dir():
            continue
        for py_file in sorted(root.rglob('*.py')):
            rel = _rel_parts(py_file, root)
            if _is_test_file(py_file, root) or '__pycache__' in rel:
                continue
            if 'architecture_lint' in rel:
                continue
            try:
                tree = ast.parse(py_file.read_text(encoding='utf-8'))
            except (SyntaxError, OSError, UnicodeDecodeError):
                continue
            raises: list[tuple[int, int]] = []
            for node in ast.walk(tree):
                if isinstance(node, ast.Raise) and _is_http_exception_call(node.exc):
                    raises.append((node.lineno, node.col_offset))
            raises.sort()
            ordinals: dict[str, int] = {}
            for line_no, _col in raises:
                qualname = _enclosing_qualname(tree, line_no)
                ordinals[qualname] = ordinals.get(qualname, 0) + 1
                sites.append(
                    RawHttpExceptionSite(
                        rel_path='/'.join(rel),
                        qualname=qualname,
                        ordinal=ordinals[qualname],
                        lineno=line_no,
                    )
                )
    return sites


def _check_http_errors_in_services(roots: list[Path]) -> list[str]:
    """Emit ``::error`` per HTTP error a file under ``services/`` imports."""
    entries: list[str] = []
    for root in roots:
        for py_file in sorted((root / 'services').rglob('*.py')):
            rel = '/'.join(_rel_parts(py_file, root))
            if _is_test_file(py_file, root) or '__pycache__' in rel:
                continue
            tree = ast.parse(py_file.read_text(encoding='utf-8'))
            entries += [
                f'::error {rel}:{node.lineno}: a service imports {alias.name} — '
                f'services raise domain errors only (ServiceRejectionError or a '
                f'subclass, EntityNotFoundError); app.main turns them into the '
                f'response (docs/api/ERRORS.md).'
                for node in ast.walk(tree)
                if isinstance(node, ast.ImportFrom)
                for alias in node.names
                if alias.name in _HTTP_ERROR_NAMES
            ]
    return entries


def _check_raw_http_exceptions(
    roots: list[Path], baseline: set[str] | None = None
) -> list[str]:
    """``::error``/``::notice`` per raw ``raise HTTPException``, plus the services'
    HTTP error imports.

    Args:
        roots: the directories to scan (``app/``).
        baseline: ``relative/path.py::qualname@N`` sites accepted for now.
    """
    accepted = baseline or set()
    entries = _check_http_errors_in_services(roots)
    for site in _collect_raw_http_exceptions(roots):
        is_baselined = site.key in accepted
        entries.append(
            f'::{"notice" if is_baselined else "error"} '
            f'{site.rel_path}:{site.lineno}: raise HTTPException inside '
            f'{site.qualname} — AGENTS.md §3: answer through the typed '
            f'AppException subclasses (NotFoundException, ForbiddenException, '
            f'ConflictException, ValidationException) or @map_service_errors; '
            f'a raw HTTPException answers detail as a bare string, so the '
            f'client gets no code.'
        )
    return entries
