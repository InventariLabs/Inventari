"""module SDK snapshot: additive-only stability for the module contract.

It freezes what ``app.core.module_sdk`` exports and the shape of the hooks a
module implements; an outside module subclasses or raises through them.

Recorded per exported name:

- the kind (function, class, value);
- a function's parameters, in call order, with their requiredness;
- a class's constructor parameters, its base classes, and the methods and
  properties it defines itself, each with its parameters and whether it is
  abstract;
- for a value (a registry or pipeline singleton), its type and, when the type is
  this repository's own, that type's methods.

The policy mirrors the facade:

- name removed from ``__all__``                        -> ::error
- kind changed                                         -> ::error
- parameter removed, renamed, reordered or made required -> ::error
- new *required* parameter or new required field       -> ::error
- method removed or changed kind on a hook base        -> ::error
- base class changed                                   -> ::error
- concrete method becoming abstract                    -> ::error
- new *abstract* method on a hook base                 -> ::error

New exported names, optional parameters and fields, concrete methods, and
required -> optional, pass.

There is no deprecation window: none can be honoured before 0.11.0, the first
version an outside module can be built against. After it, a removal is a
deliberate change to this snapshot, a reviewed JSON diff.

Regenerate after an intentional, additive change:

    python manage.py arch lint --update-module-sdk-snapshot
"""

from __future__ import annotations

import inspect
import json
from pathlib import Path
from typing import Any

from ._core_api_snapshot import _diff_params, _signature_of

SNAPSHOT_VERSION = 1

#: Framework bookkeeping, not contract: recording it would turn a pydantic or
#: SQLAlchemy upgrade into a breaking change. Everything else a class defines is
#: frozen, including the SQLAlchemy ``metadata`` a module's migration
#: environment reads off ``ModuleModelBase``.
_FRAMEWORK_ATTRIBUTES = frozenset(
    {'model_config', 'model_fields', 'model_computed_fields'}
)


def _member_entry(attr: Any) -> dict[str, Any]:
    """What one class-level name means for a module.

    A ``property`` is a hook too (``BaseModule.metadata`` is abstract), so it is
    not dropped as a non-callable.
    """
    if isinstance(attr, property):
        return {
            'kind': 'property',
            'abstract': bool(getattr(attr.fget, '__isabstractmethod__', False)),
        }
    if isinstance(attr, staticmethod):
        return {
            'kind': 'static_method',
            'abstract': bool(getattr(attr.__func__, '__isabstractmethod__', False)),
            'params': _signature_of(attr.__func__),
        }
    if isinstance(attr, classmethod):
        return {
            'kind': 'class_method',
            'abstract': bool(getattr(attr.__func__, '__isabstractmethod__', False)),
            'params': _signature_of(attr.__func__),
        }
    if inspect.isfunction(attr):
        return {
            'kind': 'method',
            'abstract': bool(getattr(attr, '__isabstractmethod__', False)),
            'params': _signature_of(attr),
        }
    return {'kind': 'attribute'}


def _init_signature(obj: type) -> list[dict[str, Any]]:
    """A class's constructor parameters, or nothing when Python cannot say.

    ``inspect.signature`` raises for an inherited C-level ``__init__``
    (``ValueError`` subclasses such as ``PeriodClosedError``): nothing to record.
    """
    try:
        return _signature_of(obj)
    except (TypeError, ValueError):
        return []


def _class_entry(obj: type) -> dict[str, Any]:
    """A class's contract: its constructor, its bases and the hooks it offers."""
    members: dict[str, Any] = {}
    for name, attr in vars(obj).items():
        if name.startswith('_') or name in _FRAMEWORK_ATTRIBUTES:
            continue
        members[name] = _member_entry(attr)
    return {
        'kind': 'class',
        'bases': [base.__name__ for base in obj.__bases__],
        'init': _init_signature(obj),
        'members': members,
    }


def _entry(name: str) -> dict[str, Any]:
    from app.core import module_sdk

    obj = getattr(module_sdk, name)
    if inspect.isclass(obj):
        return _class_entry(obj)
    if inspect.isroutine(obj):
        return {'kind': 'function', 'params': _signature_of(obj)}
    # A registry or pipeline singleton: a rename of its type is the signal.
    entry: dict[str, Any] = {'kind': 'value', 'type': type(obj).__name__}
    # A module calls the singleton's methods (``scan_registry.register``), but
    # only a type of this repository has methods of ours to freeze.
    if type(obj).__module__.startswith('app.'):
        entry['members'] = _class_entry(type(obj))['members']
    return entry


def build_snapshot() -> dict[str, Any]:
    """Introspect the live ``app.core.module_sdk`` into a canonical dict."""
    from app.core import module_sdk

    return {
        'version': SNAPSHOT_VERSION,
        'names': {name: _entry(name) for name in sorted(module_sdk.__all__)},
    }


def load_snapshot(path: Path) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(path.read_text())
    return data


def write_snapshot(path: Path) -> int:
    """Write the current SDK snapshot. Returns the exported-name count."""
    snapshot = build_snapshot()
    path.write_text(json.dumps(snapshot, indent=2, sort_keys=True) + '\n')
    return len(snapshot['names'])


def _diff_members(
    label: str, old_members: dict[str, Any], new_members: dict[str, Any]
) -> list[str]:
    errors: list[str] = []
    for name in sorted(old_members):
        old = old_members[name]
        new = new_members.get(name)
        if new is None:
            errors.append(
                f'{label}.{name}: member removed — a module that overrides or '
                'calls it stops working'
            )
            continue
        if old['kind'] != new['kind']:
            errors.append(
                f'{label}.{name}: kind changed {old["kind"]} -> {new["kind"]}'
            )
            continue
        if not old.get('abstract', False) and new.get('abstract', False):
            errors.append(
                f'{label}.{name}: concrete member became abstract — every '
                'subclass must now implement it'
            )
        if 'params' in old and 'params' in new:
            errors.extend(_diff_params(f'{label}.{name}', old['params'], new['params']))
    for name in sorted(set(new_members) - set(old_members)):
        if new_members[name].get('abstract', False):
            errors.append(
                f'{label}.{name}: new abstract member — every module '
                'subclass must implement it, so it cannot be added to a hook '
                'base (give it a default body instead)'
            )
    return errors


def _diff_class(name: str, old: dict[str, Any], new: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    if old.get('bases') != new.get('bases'):
        errors.append(
            f'{name}: base class changed {old.get("bases")} -> {new.get("bases")}'
        )
    errors.extend(_diff_params(name, old.get('init', []), new.get('init', [])))
    errors.extend(_diff_members(name, old.get('members', {}), new.get('members', {})))
    return errors


def diff_snapshot(old: dict[str, Any], new: dict[str, Any]) -> list[str]:
    """Return human-readable breaking changes (empty list = additive-only)."""
    errors: list[str] = []
    old_names = old.get('names', {})
    new_names = new.get('names', {})

    for name in sorted(old_names):
        if name not in new_names:
            errors.append(
                f'{name}: removed from app.core.module_sdk — a module '
                'importing it stops working'
            )
            continue
        before = old_names[name]
        after = new_names[name]
        if before['kind'] != after['kind']:
            errors.append(f'{name}: kind changed {before["kind"]} -> {after["kind"]}')
        elif before['kind'] == 'function':
            errors.extend(_diff_params(name, before['params'], after['params']))
        elif before['kind'] == 'class':
            errors.extend(_diff_class(name, before, after))
        elif before.get('type') != after.get('type'):
            errors.append(
                f'{name}: value type changed '
                f'{before.get("type")} -> {after.get("type")}'
            )
        else:
            errors.extend(
                _diff_members(name, before.get('members', {}), after.get('members', {}))
            )
    return errors


def check_module_sdk_snapshot(path: Path) -> list[str]:
    """Return ``::error`` annotations for breaking changes vs the snapshot."""
    if not path.exists():
        return [
            '::error title=Architecture: module SDK snapshot missing::'
            f'{path} not found. Generate it with '
            '`python manage.py arch lint --update-module-sdk-snapshot` '
            'and commit the result.'
        ]
    return [
        f'::error title=Architecture: module SDK breaking change::{change}. '
        'Additive-only policy: new names, methods and optional parameters '
        'are OK; a removal or a renamed parameter breaks every module that '
        'imports it. Regenerate the snapshot deliberately for an intended '
        'change (`--update-module-sdk-snapshot`) and say why in the commit '
        'message; after v0.11.0 it also gets a **Breaking** entry in '
        'CHANGELOG.md (AGENTS.md, Changelog).'
        for change in diff_snapshot(load_snapshot(path), build_snapshot())
    ]
