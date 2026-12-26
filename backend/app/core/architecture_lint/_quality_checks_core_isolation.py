"""Core isolation check: Core must not import feature modules.

A module's capability reaches Core through a registry
(e.g. :mod:`app.core.period_guard`) or a cross-module ``*_api.py``, never by a
direct import. No baseline: every new violation is ``::error``.
"""

from __future__ import annotations

import ast
from pathlib import Path

from ._constants import _is_test_file, _rel

#: Deliberate imports of a module from Core: the caller checks the module is
#: enabled and degrades when it is not. Listed, so a new one is a reviewed
#: decision.
GATED_EXCEPTIONS: frozenset[tuple[str, str]] = frozenset(
    {
        # A documents preset, only when warehouse is enabled for the org.
        ('app/services/onboarding_service.py', 'app.modules.warehouse'),
        ('app/services/profile_switch_service.py', 'app.modules.warehouse'),
        # Barcode lookup falls back to Open Food Facts when nutrition is on.
        ('app/api/_items_product_templates.py', 'app.modules.nutrition'),
    }
)


def _is_gated_exception(rel_path: object, module_path: str) -> bool:
    text = str(rel_path)
    return any(
        text.endswith(path) and module_path.startswith(prefix)
        for path, prefix in GATED_EXCEPTIONS
    )


def _check_core_module_imports(core_dir: Path) -> list[str]:
    """``::error`` for ``app.modules.*`` imports inside a Core directory.

    ``app/core/``, ``app/services/`` and ``app/api/`` are all Core.
    """
    errors: list[str] = []
    for py_file in sorted(core_dir.rglob('*.py')):
        if _is_test_file(py_file, core_dir):
            continue
        try:
            tree = ast.parse(py_file.read_text(encoding='utf-8'))
        except (SyntaxError, OSError):
            continue
        for node in ast.walk(tree):
            module_path: str | None = None
            lineno = 0
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name.startswith('app.modules'):
                        module_path = alias.name
                        lineno = node.lineno
                        break
            elif (
                isinstance(node, ast.ImportFrom)
                and node.module
                and node.module.startswith('app.modules')
            ):
                module_path = node.module
                lineno = node.lineno
            if module_path is None:
                continue
            rel = _rel(py_file)
            if _is_gated_exception(rel, module_path):
                continue
            errors.append(
                f'::error file={rel},line={lineno},'
                f'title=Architecture: Core imports feature module::'
                f"Import of '{module_path}' in app/core/** inverts the "
                f'dependency direction — modules depend on Core, never the '
                f'reverse. Expose the capability through a Core registry '
                f'(e.g. app.core.period_guard) or a cross-module *_api.py.'
            )
    return errors
