"""A module's secret has to be bound to that module.

Binding puts the module name in the cipher's authenticated data, so a value
cannot be read as another module's. A module using the app-wide helpers instead
skips it; this check refuses that.
"""

from __future__ import annotations

import ast
from pathlib import Path

from ._constants import _is_test_file, _rel, _rel_parts

#: Unbound calls: a value written through them reads back as any module's secret.
#: For Core's own credentials (SMTP, a provider key), never for a module.
_APP_WIDE_SECRET_CALLS = (
    ('secrets', 'encrypt'),
    ('secrets', 'decrypt'),
)

#: The app-wide helpers, reached from anywhere, called or only passed on.
_APP_WIDE_SECRET_NAMES = frozenset({'encrypt_app_secret', 'decrypt_app_secret'})


def _app_wide_secret_call(node: ast.AST) -> str | None:
    """``core_api.secrets.encrypt(...)``, and any reach for the app-wide helpers."""
    if isinstance(node, ast.ImportFrom):
        for alias in node.names:
            if alias.name in _APP_WIDE_SECRET_NAMES:
                return alias.name
        return None
    if isinstance(node, ast.Attribute) and node.attr in _APP_WIDE_SECRET_NAMES:
        return node.attr
    if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
        return None
    owner = node.func.value
    if not isinstance(owner, ast.Attribute):
        return None
    for namespace, method in _APP_WIDE_SECRET_CALLS:
        if owner.attr == namespace and node.func.attr == method:
            return f'{namespace}.{method}'
    return None


def _check_module_secret_binding(modules_root: Path) -> list[str]:
    """``::error`` for a module reaching for the unbound crypto surface.

    No baseline, and none should appear.
    """
    errors: list[str] = []
    for py_file in sorted(modules_root.rglob('*.py')):
        parts = _rel_parts(py_file, modules_root)
        if _is_test_file(py_file, modules_root) or '__pycache__' in parts:
            continue
        try:
            tree = ast.parse(py_file.read_text(encoding='utf-8'))
        except (SyntaxError, OSError, UnicodeDecodeError, ValueError):
            continue
        for node in ast.walk(tree):
            called = _app_wide_secret_call(node)
            if called is None:
                continue
            assert isinstance(node, (ast.Call, ast.Attribute, ast.ImportFrom))
            errors.append(
                f'::error file={_rel(py_file)},line={node.lineno},'
                f'title=Architecture: module secret is not bound to its module::'
                f'{called}() encrypts with no owner, so the value '
                f"reads back as any module's secret. Use "
                f'core_api.secrets.encrypt_for_module(<module>, value) / '
                f'decrypt_for_module, or core_api.settings.encrypt_secret('
                f'<module>, value) for a settings field.'
            )
    return errors
