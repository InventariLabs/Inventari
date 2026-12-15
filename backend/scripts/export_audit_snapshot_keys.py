#!/usr/bin/env python
"""Export the field names the backend writes into audit snapshots.

The organisation journal reads every snapshot key through the frontend
catalogue (`settings.audit.fields.*`). Nothing compared the two sets, so a
new field entered the journal in English and nobody found out — the same
shape of gap `check:i18n:sync-backend` closes for the keys the module
manifests declare.

This script is the backend half: it reads the writers that *declare* their
keys and writes them to `frontend/scripts/audit-snapshot-keys.json`. The
frontend half (`frontend/scripts/check-audit-fields.mjs`) compares that file
with the six catalogues.

What it reads, and what it deliberately does not
------------------------------------------------
A snapshot key is a string the backend puts into `snapshot=`, `before=` or
`after=` — either as a dict literal at the call site or inside a builder
function (`item_to_snapshot`, `_recipe_shape`, …). Those shapes are read here,
plus the `_AUDITED`-style tuples that name a writer's fields outright.

A third shape writes no literal at all: a writer whose `before`/`after` are
built *from an update payload* (`for f in update_data if hasattr(row, f)`),
so its keys are the update schema's field names and appear nowhere as
literals. Such a writer declares the pair it draws from beside its own code,

    AUDIT_PAYLOAD_SCHEMA = ('ItemUpdate', 'Item')

and this script adds the intersection — the schema's fields the model
actually carries, which is exactly the set `hasattr` lets through: a field
the schema knows but the model does not is stripped by the writer, and a
field only the model knows never arrives in a payload. The declaration sits
in the writer, not in a list here, because the writer is where a reader of
that code asks "which fields can this journal show?". The names resolve the
way Python resolves them — through the declaring file's own imports — so a
name that means two classes in two modules (`Item` is both the model and
the read schema) lands on the one the writer meant.

The configuration funnel is read directly. Every module-owned
configuration write goes through `core.settings_diff.journal_config_change`,
which takes the writer's key universe as its `keys=` argument. When that
set is a literal it is read exactly like a snapshot dict; when it is cut
from a payload (`keys=set(data.model_fields_set)`), the file has to carry
the declaration above — and one whose names resolve to nothing covers
nothing. A funnel writer with dynamic keys and no effective declaration
lands in the artefact's `uncovered-writer-files`, which the frontend half
of the gate refuses: green must not mean "read everything that happened to
declare itself".

What this artefact still cannot see, it says so. A payload writer outside
the funnel (a service building `before`/`after` straight from a payload)
has no mechanical signature, and is covered only by the declaration
convention — whose count the artefact saves as `declarations-read`, so a
writer losing its declaration shows as a fall instead of as no writer.

Refresh: `make sync-audit-fields` (or, from the repo root,
`docker compose exec -T backend python scripts/export_audit_snapshot_keys.py`).
"""

from __future__ import annotations

import argparse
import ast
import json
import sys
from pathlib import Path
from typing import TypedDict

# The container mounts the repository at /app and the tree beside it nowhere,
# so the artefact goes to stdout by default and the caller decides where it
# lands: `make sync-audit-fields` redirects it into frontend/scripts/.
SCRIPT_DIR = Path(__file__).resolve().parent
BACKEND_ROOT = SCRIPT_DIR.parent
APP_ROOT = BACKEND_ROOT / 'app'

# A keyword whose value is written into the journal. `snapshot=` carries a
# create's or a delete's fields; `before=`/`after=` carry the two sides of an
# update; the funnel's `context=` names the record an entry is about.
SNAPSHOT_KEYWORDS = {'snapshot', 'before', 'after', 'context', 'act'}

# The enum whose values are the journal's target types.
TARGET_TYPE_ENUM = 'AuditTargetType'

# A function that *builds* one of those values.
BUILDER_NAME_PARTS = ('snapshot', '_shape')

# A module-level tuple that names a writer's own fields outright.
AUDITED_CONSTANT_PREFIXES = ('_AUDITED', 'AUDITED')

# A module-level constant naming the (update schema, model) pair a
# payload-driven writer draws its snapshot keys from.
PAYLOAD_SCHEMA_DECLARATION = 'AUDIT_PAYLOAD_SCHEMA'

# The table, in ``schemas/_common.py``, of request fields written under a
# column of another name.
COLUMN_TABLE = '_COLUMN_FOR_FIELD'

# The funnel every module-owned configuration write goes through. Its `keys=`
# argument is the writer's key universe, so the call site is where that
# universe is readable — as a literal, or as a declaration in the same file.
CONFIG_FUNNEL = 'journal_config_change'


def _call_name(node: ast.Call) -> str:
    func = node.func
    if isinstance(func, ast.Name):
        return func.id
    if isinstance(func, ast.Attribute):
        return func.attr
    return ''


def _literal_keys_argument(node: ast.Call) -> list[str] | None:
    """The `keys=` universe when it is written out, `None` when it is not.

    A set/tuple/list of string literals is the writer naming its fields
    outright — as readable as a snapshot dict. Anything else (a call like
    `set(data.model_fields_set)`, a bare name, a missing argument) is the
    universe arriving from a payload, which only the file's declaration
    can speak for.
    """
    for keyword in node.keywords:
        if keyword.arg == 'keys':
            strings = constant_strings(keyword.value)
            if strings and len(strings) == len(getattr(keyword.value, 'elts', [])):
                return _without_reference_labels(strings)
            return None
    return None


def string_keys(node: ast.AST) -> list[str]:
    """The literal string keys of a dict expression, in source order.

    A `X_name` (or `X_code`) written beside its own `X_id` is not a field of
    the record — it is how that id reads, which the reader prints on the id's
    own line (`isReferenceLabel` in `frontend/src/modules/settings/utils/
    auditChanges.ts` drops exactly this shape). Exporting it would ask the
    catalogs to translate a word the journal never shows.
    """
    if not isinstance(node, ast.Dict):
        return []
    return _without_reference_labels(
        [
            key.value
            for key in node.keys
            if isinstance(key, ast.Constant) and isinstance(key.value, str)
        ]
    )


def _without_reference_labels(present: list[str]) -> list[str]:
    return [
        key
        for key in present
        if not (
            key.endswith(('_name', '_code'))
            and f'{key.rsplit("_", 1)[0]}_id' in present
        )
    ]


def returned_dict_keys(func: ast.FunctionDef | ast.AsyncFunctionDef) -> list[str]:
    """Every literal key in a dict the function builds, at any depth.

    `item_to_snapshot` assigns its dict to a local and returns the name, so
    reading only `return {…}` would miss the twelve fields of the item
    snapshot — including three that matter most (`id`, `organization_id`,
    `is_deleted`).
    """
    return nested_dict_keys(func)


def nested_dict_keys(node: ast.AST) -> list[str]:
    """Literal keys of every dict inside *node*, one level of nesting included.

    A snapshot is a dict of dicts: `{'name': …, 'before': {'enabled': False}}`
    writes `enabled` into the journal, and reading only the top level is how
    the module toggle's row read `enabled: false → true` after this gate was
    already green. Recursing costs one line and closes that shape.
    """
    found: list[str] = []
    for child in ast.walk(node):
        if isinstance(child, ast.Dict):
            found.extend(string_keys(child))
    return found


def constant_strings(node: ast.AST) -> list[str]:
    """The string items of a tuple/list/set expression."""
    if not isinstance(node, ast.Tuple | ast.List | ast.Set):
        return []
    return [
        item.value
        for item in node.elts
        if isinstance(item, ast.Constant) and isinstance(item.value, str)
    ]


def _assign_targets(node: ast.Assign) -> list[str]:
    return [t.id for t in node.targets if isinstance(t, ast.Name)]


def _imports_of(tree: ast.AST, package: str) -> dict[str, str]:
    """The file's from-imports, as local name -> qualified name.

    Absolute imports qualify directly. Relative ones qualify the way Python
    does: one dot means the declaring file's own package, two its parent —
    and a router that imports its model with `from .models.profile import
    DocumentProfile` has to resolve through that, or its declaration names
    a class nothing in the tree defines and covers nothing.
    """
    imports: dict[str, str] = {}
    for node in ast.walk(tree):
        if not isinstance(node, ast.ImportFrom) or not node.module and node.level == 0:
            continue
        if node.level == 0:
            base = node.module or ''
        else:
            parts = package.split('.')
            anchor = parts[: len(parts) - (node.level - 1)]
            if not anchor:
                continue
            base = '.'.join([*anchor, node.module or ''])
        for alias in node.names:
            imports[alias.asname or alias.name] = f'{base}.{alias.name}'
    return imports


def _named_parameters(
    func: ast.FunctionDef | ast.AsyncFunctionDef,
) -> tuple[set[str], str | None]:
    """The named parameters and the ``**kwargs`` name of a function."""
    args = func.args
    named = {arg.arg for arg in (*args.posonlyargs, *args.args, *args.kwonlyargs)}
    return named, (args.kwarg.arg if args.kwarg is not None else None)


def _call_qualified(call: ast.Call, module: str, imports: dict[str, str]) -> str:
    """The qualified name of a plain-function call, through the file's imports."""
    func = call.func
    if isinstance(func, ast.Name):
        return imports.get(func.id, f'{module}.{func.id}')
    return ''


def _forwards_kwargs(
    func: ast.FunctionDef | ast.AsyncFunctionDef,
    module: str,
    imports: dict[str, str],
    wrappers: dict[str, tuple[set[str], str]],
    kwarg_name: str,
) -> bool:
    """Whether this function writes its own ``**kwargs`` into the journal.

    Two shapes in the tree do that: a helper that hands the keyword mapping
    straight to ``log_action_async(snapshot={...})`` (``_journal.journal``)
    and a helper that forwards ``**extra`` to another such helper
    (``_journal.journal_order``). Either one makes every keyword the caller
    passes a snapshot key, which no literal at the wrapper's own call site
    shows.
    """
    for node in ast.walk(func):
        if isinstance(node, ast.Call):
            if _call_name(node) in ('log_action_async', 'log_action'):
                return True
            callee = _call_qualified(node, module, imports)
            if callee in wrappers and any(
                keyword.arg is None
                and any(
                    isinstance(part, ast.Name) and part.id == kwarg_name
                    for part in ast.walk(keyword.value)
                )
                for keyword in node.keywords
            ):
                return True
        if (
            isinstance(node, ast.keyword)
            and node.arg == 'snapshot'
            and any(
                isinstance(part, ast.Name) and part.id == kwarg_name
                for part in ast.walk(node.value)
            )
        ):
            return True
    return False


def journal_wrappers(
    parsed: list[tuple[str, str, ast.AST, dict[str, str]]],
) -> dict[str, tuple[set[str], str]]:
    """The helpers that pass their own ``**kwargs`` into the audit journal.

    Keys reach the writer as keyword arguments at call sites such as
    ``journal(..., scope='base')`` or ``journal_order(..., payload`` —
    the wrapper signature never names them. Resolving the wrappers first
    (direct writers, then forwarders) lets the walk read those call sites.
    """
    wrappers: dict[str, tuple[set[str], str]] = {}
    functions = []
    for module, _package, tree, imports in parsed:
        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            named, kwarg = _named_parameters(node)
            if kwarg is not None:
                functions.append(
                    (f'{module}.{node.name}', node, named, kwarg, module, imports)
                )

    for qualified, node, named, kwarg, module, imports in functions:
        if _forwards_kwargs(node, module, imports, wrappers, kwarg):
            wrappers[qualified] = (named, kwarg)

    changed = True
    while changed:
        changed = False
        for qualified, node, named, kwarg, module, imports in functions:
            if qualified in wrappers:
                continue
            if _forwards_kwargs(node, module, imports, wrappers, kwarg):
                wrappers[qualified] = (named, kwarg)
                changed = True
    return wrappers


def _read_call(
    node: ast.Call,
    keys: set[str],
    module: str = '',
    imports: dict[str, str] | None = None,
    wrappers: dict[str, tuple[set[str], str]] | None = None,
) -> bool:
    """One call site's contribution to the artefact.

    Snapshot keywords are harvested into `keys`; a funnel call answers
    whether it cuts its `keys=` from something no literal names (the
    state that makes the declaring file uncovered). A call to a journal
    wrapper contributes the keyword names its caller hands the wrapper.
    """
    dynamic_funnel_keys = False
    for keyword in node.keywords:
        if keyword.arg in SNAPSHOT_KEYWORDS:
            keys.update(nested_dict_keys(keyword.value))
    if wrappers and module and imports is not None:
        wrapper = wrappers.get(_call_qualified(node, module, imports))
        if wrapper is not None:
            named, _kwarg = wrapper
            handed = [
                keyword.arg
                for keyword in node.keywords
                if keyword.arg is not None and keyword.arg not in named
            ]
            keys.update(_without_reference_labels(handed))
    if _call_name(node) == CONFIG_FUNNEL:
        funnel_keys = _literal_keys_argument(node)
        if funnel_keys is None:
            dynamic_funnel_keys = True
        else:
            keys.update(funnel_keys)
    return dynamic_funnel_keys


def collect(
    tree: ast.AST,
    module: str,
    package: str,
    wrappers: dict[str, tuple[set[str], str]] | None = None,
) -> tuple[set[str], list[tuple[str, str]], bool, dict[str, str]]:
    """The literal keys of one file, its payload declarations, its funnel,
    its imports.

    The boolean answers whether this file cuts a funnel writer's `keys=`
    from something no literal names — the state that makes the file
    uncovered unless one of its declarations resolves.
    """
    keys: set[str] = set()
    declarations: list[tuple[str, str]] = []
    dynamic_funnel_keys = False

    # A name the file defines itself resolves to its own module.
    imports = _imports_of(tree, package)

    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            dynamic_funnel_keys = (
                _read_call(node, keys, module, imports, wrappers) or dynamic_funnel_keys
            )
        elif isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef):
            if any(part in node.name for part in BUILDER_NAME_PARTS):
                keys.update(returned_dict_keys(node))
        elif isinstance(node, ast.Assign):
            for name in _assign_targets(node):
                if name.startswith(AUDITED_CONSTANT_PREFIXES):
                    keys.update(constant_strings(node.value))
                elif 'SNAPSHOT' in name.upper():
                    keys.update(nested_dict_keys(node.value))
                elif name == PAYLOAD_SCHEMA_DECLARATION:
                    pair = constant_strings(node.value)
                    if len(pair) == 2:
                        declarations.append((pair[0], pair[1]))

    def qualified(local: str) -> str:
        return imports.get(local, f'{module}.{local}')

    resolved = [(qualified(a), qualified(b)) for a, b in declarations]
    return keys, resolved, dynamic_funnel_keys, imports


def audit_target_types(tree: ast.AST) -> set[str]:
    """The values of ``AuditTargetType`` when this file defines it.

    Every ``target_type`` the journal can be filtered by is a member of that
    enum, so its string members are the set the frontend catalogue
    (``settings.audit.targetTypes``) has to name.
    """
    found: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef) and node.name == TARGET_TYPE_ENUM:
            for member in node.body:
                if isinstance(member, ast.Assign) and isinstance(
                    member.value, ast.Constant
                ):
                    if isinstance(member.value.value, str):
                        found.add(member.value.value)
    return found


def annotated_class_fields(tree: ast.AST, module: str) -> dict[str, set[str]]:
    """The annotated class-body fields of every class in one file.

    Pydantic schemas and SQLAlchemy models declare their fields the same way
    — a class-level ``name: Type = …`` — so one reader serves both sides of
    the intersection a payload writer's ``hasattr`` performs. Keys are
    qualified (``app.models.item.Item``), because one name can carry two
    classes in two modules.
    """
    fields: dict[str, set[str]] = {}
    for node in ast.walk(tree):
        if not isinstance(node, ast.ClassDef):
            continue
        found = fields.setdefault(f'{module}.{node.name}', set())
        for statement in node.body:
            if not isinstance(statement, ast.AnnAssign):
                continue
            if not isinstance(statement.target, ast.Name):
                continue
            if statement.target.id.startswith('_'):
                continue
            annotation = (
                ast.unparse(statement.annotation) if statement.annotation else ''
            )
            if 'ClassVar' in annotation:
                continue
            found.add(statement.target.id)
    return fields


def _strings(node: ast.AST | None) -> set[str] | None:
    """The string constants a collection, ``frozenset({…})`` or ``Literal[…]``
    holds, or None when the node is not such a collection of strings."""
    if isinstance(node, ast.Call) and node.args:
        return _strings(node.args[0])
    if isinstance(node, ast.Subscript) and ast.unparse(node.value).endswith('Literal'):
        node = node.slice
    if isinstance(node, ast.Tuple | ast.List | ast.Set):
        items = node.elts
    else:
        items = [node] if node is not None else []
    values = {
        item.value
        for item in items
        if isinstance(item, ast.Constant) and isinstance(item.value, str)
    }
    return values if values and len(values) == len(items) else None


def value_sets(tree: ast.AST, module: str) -> dict[str, set[str]]:
    """The named sets of string values one file defines, by qualified name.

    Three shapes name the values a field can hold: an enum class (its string
    members), a ``Literal`` alias (``StorageUsage = Literal['internal', …]``)
    and a module-level collection of strings (``ALLOWED_TYPES = frozenset({…})``
    a validator checks against).
    """
    found: dict[str, set[str]] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.ClassDef):
            if any(ast.unparse(base).endswith('Enum') for base in node.bases):
                found[f'{module}.{node.name}'] = {
                    member.value.value
                    for member in node.body
                    if isinstance(member, ast.Assign)
                    and isinstance(member.value, ast.Constant)
                    and isinstance(member.value.value, str)
                }
    for node in getattr(tree, 'body', []):
        target = value = None
        if isinstance(node, ast.Assign) and len(node.targets) == 1:
            target, value = node.targets[0], node.value
        elif isinstance(node, ast.AnnAssign):
            target, value = node.target, node.value
        elif isinstance(node, ast.TypeAlias):
            target, value = node.name, node.value
        if isinstance(target, ast.Name) and (strings := _strings(value)):
            found[f'{module}.{target.id}'] = strings
    for node in getattr(tree, 'body', []):
        if (
            isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and (keys := _dict_keys_of(node.value, tree))
        ):
            found[f'{module}.{node.targets[0].id}'] = keys
    return found


def _dict_keys_of(node: ast.AST, tree: ast.AST) -> set[str] | None:
    """The string keys of the module-level dict a ``set(D)``, ``set(D.keys())``
    or ``frozenset(D)`` names — the status set a transition table implies."""
    if not (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id in ('set', 'frozenset')
        and len(node.args) == 1
    ):
        return None
    arg = node.args[0]
    if (
        isinstance(arg, ast.Call)
        and isinstance(arg.func, ast.Attribute)
        and arg.func.attr == 'keys'
    ):
        arg = arg.func.value
    if not isinstance(arg, ast.Name):
        return None
    for statement in getattr(tree, 'body', []):
        target = value = None
        if isinstance(statement, ast.Assign) and len(statement.targets) == 1:
            target, value = statement.targets[0], statement.value
        elif isinstance(statement, ast.AnnAssign):
            target, value = statement.target, statement.value
        if isinstance(target, ast.Name) and target.id == arg.id:
            if isinstance(value, ast.Dict):
                keys = {
                    key.value
                    for key in value.keys
                    if isinstance(key, ast.Constant) and isinstance(key.value, str)
                }
                return keys or None
    return None


class FieldSource(TypedDict):
    names: set[str]
    literals: set[str]


def field_value_sources(tree: ast.AST) -> dict[str, dict[str, FieldSource]]:
    """What names the values of each class's fields, by class name.

    A field's values are named by its annotation (an enum or alias name, or an
    inline ``Literal[…]``) and by the names its ``field_validator`` reads (the
    allowed set it checks against). Names are returned as written; the caller
    resolves them in the class's own module.
    """
    found: dict[str, dict[str, FieldSource]] = {}
    for node in ast.walk(tree):
        if not isinstance(node, ast.ClassDef):
            continue
        fields = found.setdefault(node.name, {})

        def source(field: str, fields=fields) -> FieldSource:
            return fields.setdefault(field, {'names': set(), 'literals': set()})

        for statement in node.body:
            if isinstance(statement, ast.AnnAssign) and isinstance(
                statement.target, ast.Name
            ):
                annotation = statement.annotation
                if isinstance(annotation, ast.Constant) and isinstance(
                    annotation.value, str
                ):
                    annotation = ast.parse(annotation.value, mode='eval').body
                entry = source(statement.target.id)
                for part in ast.walk(annotation):
                    if isinstance(part, ast.Name):
                        entry['names'].add(part.id)
                    elif isinstance(part, ast.Subscript) and (
                        literal := _strings(part)
                    ):
                        entry['literals'].update(literal)
            elif isinstance(statement, ast.FunctionDef):
                for decorator in statement.decorator_list:
                    if isinstance(decorator, ast.Call) and ast.unparse(
                        decorator.func
                    ).endswith('field_validator'):
                        used = {
                            part.id
                            for part in ast.walk(statement)
                            if isinstance(part, ast.Name)
                        }
                        for arg in decorator.args:
                            if isinstance(arg, ast.Constant) and isinstance(
                                arg.value, str
                            ):
                                source(arg.value)['names'].update(used)
    return found


# The artefact's key names carry dashes (they are the JSON contract with the
# frontend half of the gate), so the functional TypedDict syntax it is.
CollectedKeys = TypedDict(
    'CollectedKeys',
    {
        'files-read': int,
        'declarations-read': int,
        'uncovered-writer-files': list[str],
        'keys': list[str],
        'target-types': list[str],
        'values': list[str],
    },
)


def column_for_field(root: Path) -> dict[str, str]:
    """The request fields a payload writer journals under another name.

    A payload is dumped keyed by column (``keyed_by_column`` in
    ``schemas/_common.py``): the API's ``location_id`` is written, and
    journalled, as the ``storage_location_id`` column. The table is read from
    source like everything else here.
    """
    source = root / 'schemas' / '_common.py'
    if not source.exists():
        return {}
    for node in ast.parse(source.read_text(encoding='utf-8')).body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == COLUMN_TABLE
            for target in node.targets
        ):
            return ast.literal_eval(node.value)
    return {}


def values_written(
    pair: tuple[str, str],
    journalled: set[str],
    sources: dict[str, dict[str, FieldSource]],
    sets: dict[str, set[str]],
    resolve,
) -> set[str]:
    """``field:value`` for each value a journalled field can hold.

    The schema side and the model side both name them: the update schema may
    type a field loosely (``type: str`` with an allowed-set validator) where
    the model's column carries the enum. Only fields the writer journals
    count, and only a writer that journals values (see ``writes_values``).
    """
    found: set[str] = set()
    for qualified in pair:
        module = qualified.rpartition('.')[0]
        for field, source in sources.get(qualified, {}).items():
            if field not in journalled:
                continue
            values = set(source['literals'])
            for local in source['names']:
                values.update(sets.get(resolve(f'{module}.{local}'), set()))
            found.update(f'{field}:{value}' for value in values)
    return found


def writes_values(tree: ast.AST) -> bool:
    """Whether this file hands the journal a ``before`` side.

    A payload writer journalling ``'fields': changed`` names what moved and
    shows no value; only one that writes ``before``/``after`` puts a stored
    value in front of the reader.
    """
    for node in ast.walk(tree):
        if isinstance(node, ast.Dict) and any(
            isinstance(key, ast.Constant) and key.value == 'before' for key in node.keys
        ):
            return True
        if isinstance(node, ast.keyword) and node.arg == 'before':
            return True
    return False


def transition_fields(tree: ast.AST) -> set[str]:
    """The fields a journal line shows as an ``old_<f>``/``new_<f>`` pair.

    A writer that puts both sides of a transition in one snapshot literal
    (``{'old_status': …, 'new_status': …}``) prints a stored value under each
    key; the field is the part after the prefix.
    """
    found: set[str] = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Dict):
            continue
        names = {
            key.value
            for key in node.keys
            if isinstance(key, ast.Constant) and isinstance(key.value, str)
        }
        found.update(
            name[4:]
            for name in names
            if name.startswith('old_') and f'new_{name[4:]}' in names
        )
    return found


Transitions = tuple[
    set[str], dict[str, str], set[str], str, set[str], dict[str, set[str]]
]


def transition_literals(tree: ast.AST) -> set[str]:
    """``old_<f>:code`` / ``new_<f>:code`` for each string literal a writer puts
    under one side of a transition.

    A status column typed as a plain string carries no declared set for
    ``transition_values`` to read, so the codes the writers themselves spell
    out are the only enumeration there is. A name or attribute on either side
    names no code and adds nothing.
    """
    found: set[str] = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Dict):
            continue
        sides = {
            key.value: value.value
            for key, value in zip(node.keys, node.values, strict=True)
            if isinstance(key, ast.Constant)
            and isinstance(key.value, str)
            and isinstance(value, ast.Constant)
            and isinstance(value.value, str)
        }
        names = {
            key.value
            for key in node.keys
            if isinstance(key, ast.Constant) and isinstance(key.value, str)
        }
        found.update(
            f'{name}:{code}'
            for name, code in sides.items()
            if name.startswith(('old_', 'new_'))
            and f'{"new_" if name.startswith("old_") else "old_"}{name[4:]}' in names
        )
    return found


def before_after_fields(tree: ast.AST) -> set[str]:
    """The fields a journal line shows as a ``before``/``after`` pair: the
    literal keys of the dict a writer hands under either name."""
    found: set[str] = set()
    for node in ast.walk(tree):
        pairs: list[tuple[object, ast.AST]] = []
        if isinstance(node, ast.keyword):
            pairs.append((node.arg, node.value))
        elif isinstance(node, ast.Dict):
            pairs.extend(
                (key.value if isinstance(key, ast.Constant) else None, value)
                for key, value in zip(node.keys, node.values, strict=True)
            )
        for name, value in pairs:
            if name in ('before', 'after') and isinstance(value, ast.Dict):
                found.update(
                    key.value
                    for key in value.keys
                    if isinstance(key, ast.Constant) and isinstance(key.value, str)
                )
    return found


def _string_constants(node: ast.AST) -> set[str]:
    """The string literals a node is, or a tuple/list/set of them holds."""
    parts = node.elts if isinstance(node, ast.Tuple | ast.List | ast.Set) else [node]
    return {
        part.value
        for part in parts
        if isinstance(part, ast.Constant) and isinstance(part.value, str)
    }


def codes_spelled(tree: ast.AST) -> dict[str, set[str]]:
    """The string codes a file spells for each field name: assigned to
    ``x.<f>``, compared with it, passed as ``<f>=…`` or put under a dict key
    ``<f>`` (``old_<f>``/``new_<f>`` count for ``<f>``)."""
    found: dict[str, set[str]] = {}

    def add(name: str | None, node: ast.AST) -> None:
        if name:
            field = name.removeprefix('old_').removeprefix('new_')
            found.setdefault(field, set()).update(_string_constants(node))

    def named(node: ast.AST) -> str | None:
        if isinstance(node, ast.Attribute):
            return node.attr
        return node.id if isinstance(node, ast.Name) else None

    for node in ast.walk(tree):
        if isinstance(node, ast.Assign):
            for target in node.targets:
                add(named(target), node.value)
        elif isinstance(node, ast.Compare):
            for comparator in node.comparators:
                add(named(node.left), comparator)
        elif isinstance(node, ast.keyword):
            add(node.arg, node.value)
        elif isinstance(node, ast.Dict):
            for key, value in zip(node.keys, node.values, strict=True):
                if isinstance(key, ast.Constant) and isinstance(key.value, str):
                    add(key.value, value)
    return found


def package_values(
    field: str,
    package: str,
    anchor: set[str],
    sources: dict[str, dict[str, FieldSource]],
    sets,
    resolve,
) -> set[str]:
    """The codes the classes beside a writer declare for ``field``.

    A status column typed as a plain string declares no set, and a writer that
    journals ``obj.status`` through a variable names no code; the set its own
    package declares for the field (a ``Literal`` alias or enum on its
    schemas) is the enumeration there is. A package may declare several sets
    for one field name, so only the one the writer's file spells the most codes
    of is the writer's own.
    """
    candidates: list[set[str]] = []
    for qualified, fields in sources.items():
        module = qualified.rpartition('.')[0]
        if module.rpartition('.')[0] != package or field not in fields:
            continue
        declared = [set(fields[field]['literals'])] + [
            sets.get(resolve(f'{module}.{local}'), set())
            for local in fields[field]['names']
        ]
        candidates.extend(values for values in declared if values & anchor)
    best = max((len(values & anchor) for values in candidates), default=0)
    return set().union(*(v for v in candidates if len(v & anchor) == best))


def module_values(
    field: str,
    package: str,
    imports: dict[str, str],
    sets: dict[str, set[str]],
    resolve,
) -> set[str]:
    """The codes of the status set a writer's own application module declares
    for the classes and names it imports.

    A writer journals ``doc.status`` through a variable; the set of the
    ``Document`` it imports is the enum named for it (``DocumentStatus``) in
    the module that declares the class. Failing that, a collection named for
    a status (``VALID_STATUSES``, ``OPEN_STATUSES``) in a module it imports
    from. Only a status field is read this way, only inside the writer's own
    application module, and a lone constant (a sentinel) is no set.
    """
    if field != 'status' and not field.endswith('_status'):
        return set()
    own = '.'.join(package.split('.')[:3])
    imported = {
        qualified
        for qualified in map(resolve, imports.values())
        if qualified.rpartition('.')[0] == own
        or qualified.rpartition('.')[0].startswith(f'{own}.')
    }
    named = {f'{qualified}Status' for qualified in imported}
    found = set().union(*(sets.get(name, set()) for name in named))
    if found:
        return found
    modules = {qualified.rpartition('.')[0] for qualified in imported}
    for qualified, values in sets.items():
        module, _, local = qualified.rpartition('.')
        if (
            module in modules
            and local.lower().endswith(('status', 'statuses'))
            and len(values) > 1
        ):
            found.update(values)
    return found


def declares_no_set(
    field: str,
    imports: dict[str, str],
    sources: dict[str, dict[str, FieldSource]],
    sets: dict[str, set[str]],
    resolve,
) -> bool:
    """Whether the writer imports a class with ``field`` and none of those
    classes names the values it can hold — the plain-string column."""
    owners = [
        qualified
        for qualified in map(resolve, imports.values())
        if field in sources.get(qualified, {})
    ]
    for qualified in owners:
        source = sources[qualified][field]
        module = qualified.rpartition('.')[0]
        if source['literals'] or any(
            sets.get(resolve(f'{module}.{local}')) for local in source['names']
        ):
            return False
    return bool(owners)


def declared_values(
    field: str,
    imports: dict[str, str],
    package: str,
    spelled: dict[str, set[str]],
    sources: dict[str, dict[str, FieldSource]],
    sets: dict[str, set[str]],
    resolve,
) -> set[str]:
    """The set a writer's journalled ``field`` can hold: the one declared in
    the modules it imports from; failing that, for a plain-string column, the
    one its own package's schemas declare."""
    if values := module_values(field, package, imports, sets, resolve):
        return values
    if declares_no_set(field, imports, sources, sets, resolve):
        return package_values(
            field, package, spelled.get(field, set()), sources, sets, resolve
        )
    return set()


def transition_values(
    transitions: list[Transitions],
    sources: dict[str, dict[str, FieldSource]],
    sets: dict[str, set[str]],
    resolve,
) -> set[str]:
    """``old_<f>:value``, ``new_<f>:value`` and ``<f>:value`` for the values of
    field ``f``: those of the classes the writer's file imports (the model
    whose column it moves), the set its own package declares for the field, and
    the literals the writer itself puts under either side."""
    found: set[str] = set()
    for fields, imports, literals, package, shown, spelled in transitions:
        found.update(literals)
        for field in shown:
            found.update(
                f'{field}:{value}'
                for value in declared_values(
                    field, imports, package, spelled, sources, sets, resolve
                )
            )
        for field in fields:
            for value in declared_values(
                field, imports, package, spelled, sources, sets, resolve
            ):
                found.update({f'old_{field}:{value}', f'new_{field}:{value}'})
        for qualified in map(resolve, imports.values()):
            module = qualified.rpartition('.')[0]
            for field in fields:
                source = sources.get(qualified, {}).get(field)
                if source is None:
                    continue
                values = set(source['literals'])
                for local in source['names']:
                    values.update(sets.get(resolve(f'{module}.{local}'), set()))
                for value in values:
                    found.update({f'old_{field}:{value}', f'new_{field}:{value}'})
    return found


def payload_fields(
    declarations: list[tuple[str, str]],
    value_declarations: list[tuple[str, str]],
    columns: dict[str, str],
    class_fields: dict[str, set[str]],
    value_sources: tuple[dict[str, dict[str, FieldSource]], dict[str, set[str]]],
    resolve,
) -> tuple[set[str], set[str]]:
    """The fields the payload writers journal, and the values of those a
    writer that journals before/after can show."""
    sources, sets = value_sources
    keys: set[str] = set()
    values: set[str] = set()
    for schema_name, model_name in declarations:
        schema_keys = {
            columns.get(field, field)
            for field in class_fields.get(resolve(schema_name), set())
        }
        journalled = schema_keys & class_fields.get(resolve(model_name), set())
        keys.update(journalled)
        if (schema_name, model_name) in value_declarations:
            values.update(
                values_written(
                    (resolve(schema_name), resolve(model_name)),
                    journalled,
                    sources,
                    sets,
                    resolve,
                )
            )
    return keys, values


def collect_keys(root: Path) -> CollectedKeys:
    """The artefact payload for one application tree."""
    keys: set[str] = set()
    target_types: set[str] = set()
    class_fields: dict[str, set[str]] = {}
    sets: dict[str, set[str]] = {}
    sources: dict[str, dict[str, FieldSource]] = {}
    value_declarations: list[tuple[str, str]] = []
    declarations: list[tuple[str, str]] = []
    funnel_files: list[str] = []
    transitions: list[Transitions] = []
    aliases: dict[str, str] = {}
    files = 0
    parsed: list[tuple[str, str, ast.AST, dict[str, str]]] = []
    for path in sorted(root.rglob('*.py')):
        if 'tests' in path.parts or '__pycache__' in path.parts:
            continue
        # architecture_lint writes gate artefacts, never journal records, and
        # its snapshot builders are named `build_snapshot` — which is exactly
        # what BUILDER_NAME_PARTS looks for. Their returned dicts describe the
        # shape of a JSON file (`namespaces`, `methods`, `params`, `class`),
        # so every key harvested from them arrives here demanding five
        # catalogue entries for a name no reader will ever see. Same reasoning
        # as the `before`/`after` subtraction below: structure, not record.
        if 'architecture_lint' in path.parts:
            continue
        relative = path.relative_to(root)
        parts = list(relative.with_suffix('').parts)
        if parts[-1] == '__init__':
            module = '.'.join(['app'] + parts[:-1])
            package = module
        else:
            module = '.'.join(['app'] + parts)
            package = module.rpartition('.')[0] or module
        tree = ast.parse(path.read_text(encoding='utf-8'))
        file_imports = _imports_of(tree, package)
        parsed.append((module, package, tree, file_imports))

    wrappers = journal_wrappers(parsed)
    for module, package, tree, file_imports in parsed:
        tree_keys, file_declarations, dynamic_funnel_keys, _ = collect(
            tree, module, package, wrappers
        )
        keys.update(tree_keys)
        target_types.update(audit_target_types(tree))
        for name, fields in annotated_class_fields(tree, module).items():
            class_fields.setdefault(name, set()).update(fields)
        sets.update(value_sets(tree, module))
        for name, fields in field_value_sources(tree).items():
            sources.setdefault(f'{module}.{name}', {}).update(fields)
        declarations.extend(file_declarations)
        value_declarations.extend(file_declarations if writes_values(tree) else [])
        transitions.append(
            (
                transition_fields(tree),
                file_imports,
                transition_literals(tree),
                package,
                before_after_fields(tree),
                codes_spelled(tree),
            )
        )
        if dynamic_funnel_keys:
            funnel_files.append((module, file_declarations))
        # Every from-import is also a public name of its own module pointing
        # at the imported one — the shape of a re-export (`schemas.py`
        # re-exporting a class from `_schemas_profile`). Chasing these is
        # how a writer importing from the public path resolves to the same
        # class a direct import would.
        for local, qualified in file_imports.items():
            aliases[f'{module}.{local}'] = qualified
        files += 1

    # A payload writer's keys are the fields its update schema and its model
    # share — the writer's `hasattr` drops the rest. Resolved after the walk,
    # because the declaration and the classes it names live in different
    # files. Resolution follows re-exports: a name that is not a class
    # itself may be a module's public alias for one.
    def resolve(name: str) -> str:
        seen: set[str] = set()
        while (
            name not in class_fields
            and name not in sets
            and name in aliases
            and name not in seen
        ):
            seen.add(name)
            name = aliases[name]
        return name

    # The schema's side is translated to the columns first: a field the API
    # names apart from its column reaches the model under the column's name
    # (the model's synonym for it is how a client's name gets there, not a
    # key the journal shows).
    journalled, values = payload_fields(
        declarations,
        value_declarations,
        column_for_field(root),
        class_fields,
        (sources, sets),
        resolve,
    )
    keys.update(journalled)
    values.update(transition_values(transitions, sources, sets, resolve))

    # A funnel writer with dynamic keys is covered only by a declaration
    # whose two names both resolve to classes the tree defines — a typo in
    # the pair would otherwise read as cover while the writer's universe
    # went unread.
    uncovered = sorted(
        module
        for module, pairs in funnel_files
        if not any(
            resolve(schema_name) in class_fields and resolve(model_name) in class_fields
            for schema_name, model_name in pairs
        )
    )

    # The two sides are the envelope's own names, not a field of the record.
    # They are excluded here because no catalogue entry could ever be right
    # for them: the reader is being shown the journal's structure, not the
    # record's.
    keys -= {'before', 'after'}

    return {
        'files-read': files,
        'declarations-read': len(declarations),
        'uncovered-writer-files': uncovered,
        'keys': sorted(keys),
        'target-types': sorted(target_types),
        'values': sorted(values),
    }


def artefact_payload(collected: dict) -> dict:
    """The saved artefact for what ``collect_keys`` read."""
    keys = collected['keys']
    return {
        'generated-by': 'backend/scripts/export_audit_snapshot_keys.py',
        'note': (
            'Field names the backend declares for audit snapshots — literal '
            'snapshot keys, the schema/model intersections its payload-driven '
            'writers declare via AUDIT_PAYLOAD_SCHEMA, and the literal key '
            'sets of the journal_config_change funnel; "target-types" is the '
            'value set of AuditTargetType; "values" are the field:value pairs '
            'a writer that journals before/after can show. Refresh with make '
            'sync-audit-fields; do not edit by hand.'
        ),
        # How many files were read is left out: it grows with every new file
        # in app/, which no gate compares, so the saved artefact would go
        # stale on its own. The --out message still prints it.
        # Saved, not only counted: a green gate has to say how many writers
        # it read declarations from, so a writer without a declaration is
        # visible as a fall in this number instead of indistinguishable from
        # no writer at all.
        'declarations-read': collected['declarations-read'],
        # The funnel writers the artefact could not read: the frontend half of
        # the gate refuses this list, so an undeclared payload writer is a red
        # gate rather than a silent gap.
        'uncovered-writer-files': collected['uncovered-writer-files'],
        'key-count': len(keys),
        'keys': keys,
        # The values of AuditTargetType: the frontend half checks each one has
        # a name in settings.audit.targetTypes, so a new target type cannot
        # reach the filter as a raw identifier.
        'target-types': collected['target-types'],
        # The string values an enum-typed audited field can hold: the journal
        # prints a stored value, so the frontend half checks each one has a
        # word in settings.audit.values and no code reaches the reader raw.
        'values': collected['values'],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        '--out',
        type=Path,
        default=None,
        help='write the artefact here instead of to stdout',
    )
    args = parser.parse_args()

    collected = collect_keys(APP_ROOT)
    keys = collected['keys']
    files = collected['files-read']

    payload = artefact_payload(collected)
    text = json.dumps(payload, indent=2, ensure_ascii=False) + '\n'
    if args.out:
        args.out.write_text(text, encoding='utf-8')
        print(f'audit snapshot keys: {len(keys)} from {files} file(s) -> {args.out}')
    else:
        sys.stdout.write(text)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
