"""Manifest permission keys must be enforced somewhere.

A declared key shows up as a switch in the roles matrix; with no code asking for
it, the switch promises a restriction it does not apply.

Enforcement is a string literal handed to a call that decides access:
``require_permission``, ``require_read_write``, ``has_permission`` or a module's
own wrapper. Mounting the read/write pair on a module's top-level router covers
all its endpoints (``require_read_write`` in ``app/core/deps.py``).

Core keys are out of scope: a manifest may name ``items:read`` to say what it
needs, and Core enforces it through ``SystemPermission``.
"""

from __future__ import annotations

import ast
import json
from pathlib import Path

from app.core.module_manifest_schema import CORE_PERMISSION_KEYS

from ._constants import _is_test_file, _rel, _rel_parts

_ENFORCING_CALLS = frozenset(
    {'require_permission', 'require_read_write', 'has_permission'}
)


def _is_enforcing_call(name: str) -> bool:
    """Whether a call by this name decides access.

    Besides ``_ENFORCING_CALLS``, any name containing "permission" counts, so
    module wrappers need no list.
    """
    return name in _ENFORCING_CALLS or 'permission' in name.lower()


def _manifest_permission_keys(modules_root: Path) -> dict[str, str]:
    """Every permission key declared in a manifest, mapped to its module.

    An entry is a bare string or an object with ``key``.
    """

    keys: dict[str, str] = {}
    for manifest in sorted(modules_root.glob('*/manifest.json')):
        try:
            data = json.loads(manifest.read_text(encoding='utf-8'))
        except (json.JSONDecodeError, UnicodeDecodeError):
            continue
        for entry in data.get('permissions') or []:
            key = entry if isinstance(entry, str) else entry.get('key')
            if key:
                keys.setdefault(str(key), manifest.parent.name)
    return keys


def _called_func_name(node: ast.Call) -> str:
    func = node.func
    if isinstance(func, ast.Name):
        return func.id
    if isinstance(func, ast.Attribute):
        return func.attr
    return ''


def _enforced_permission_keys(app_root: Path) -> set[str]:
    """Keys named as a string literal in one of the enforcing call shapes."""
    enforced: set[str] = set()
    for py_file in sorted(app_root.rglob('*.py')):
        if _is_test_file(py_file, app_root) or '__pycache__' in _rel_parts(
            py_file, app_root
        ):
            continue
        try:
            tree = ast.parse(py_file.read_text(encoding='utf-8'))
        except (SyntaxError, UnicodeDecodeError):
            continue
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            if not _is_enforcing_call(_called_func_name(node)):
                continue
            for arg in node.args:
                if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                    enforced.add(arg.value)
    return enforced


def _check_manifest_permissions_enforced(
    modules_root: Path, app_root: Path, deferred: set[str]
) -> list[str]:
    """Flag manifest permission keys with no enforcement point anywhere."""
    declared = _manifest_permission_keys(modules_root)
    enforced = _enforced_permission_keys(app_root)
    errors: list[str] = []
    for key, module in sorted(declared.items()):
        if key in enforced or key in deferred or key in CORE_PERMISSION_KEYS:
            continue
        rel = _rel(modules_root / module / 'manifest.json')
        errors.append(
            f'::error file={rel},title=Architecture: permission declared but never enforced::'
            f"Permission '{key}' is declared by the {module} manifest and reaches the roles "
            f'matrix, but no code asks for it. Mount '
            f"require_read_write('{module}:read', '{module}:write') on the module router, "
            f'guard the endpoints that need it, or drop the key from the manifest.'
        )
    return errors
