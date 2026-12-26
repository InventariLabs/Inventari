"""Shape checks on tenancy. They do not prove tenant isolation.

**No guard here sees a foreign key written from a request payload**: a handler
that stores a caller's id without asking whose row it is has the right shape.
Tests catch that, one per reference.

Three guards:

1. ``_check_public_api_optional_org`` — forbids
   ``organization_id: UUID | None = None`` in ``app/core/public_api/``, which
   silently disables the tenant filter. Global/system rows go through an explicit
   ``include_global: bool = False`` that the body actually reads.

2. ``_check_escape_hatch_org_filter`` — every ``allow_direct_db_access`` file
   must mention ``organization_id`` (a proxy for org-scoped queries). Alembic
   ``migrations/env.py`` files are exempt: they query no tenant data. Exceptions
   in ``app/core/escape_hatch_org_filter_baseline.txt`` emit ``::notice``, new
   violations ``::error``.

3. ``_check_public_api_missing_org`` — a cross-module API method addressed by a
   row identifier must carry the tenant: an ``organization_id``, an
   ``OrganizationDTO`` / ``UserContextDTO`` parameter, or a declared
   ``@without_org_scope('<reason>')``.
"""

from __future__ import annotations

import ast
from collections.abc import Iterator
from pathlib import Path

from ._constants import (
    ESCAPE_HATCH_MARKER,
    _is_alembic_env,
    _is_test_file,
    _rel,
    _rel_parts,
)

_ORG_PARAM_NAMES = frozenset({'organization_id', 'org_id'})
_OPT_OUT_PARAM_NAMES = frozenset({'include_global'})


def _iter_args_with_defaults(
    node: ast.FunctionDef | ast.AsyncFunctionDef,
) -> Iterator[tuple[ast.arg, ast.expr | None]]:
    """Every parameter of *node* paired with its default, ``posonlyargs``
    included (``defaults`` spans them and the ordinary positionals as one run).
    """
    positional = [*node.args.posonlyargs, *node.args.args]
    defaults = node.args.defaults
    offset = len(positional) - len(defaults)
    for index, arg in enumerate(positional):
        default = defaults[index - offset] if index >= offset else None
        yield arg, default
    yield from zip(node.args.kwonlyargs, node.args.kw_defaults, strict=False)


def _reads_parameter(node: ast.FunctionDef | ast.AsyncFunctionDef, name: str) -> bool:
    """True when the body of *node* actually reads the parameter *name*.

    Passing the value on counts, since what the callee does is not visible. A
    public callee that drops it is caught at its own signature; a ``_``-prefixed
    one is skipped, so there the opt-out reads as live and nothing looks further.
    """
    for statement in node.body:
        for sub in ast.walk(statement):
            if (
                isinstance(sub, ast.Name)
                and sub.id == name
                and isinstance(sub.ctx, ast.Load)
            ):
                return True
    return False


def _has_live_opt_out(node: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
    """True when the function declares an opt-out parameter *and* uses it."""
    return any(
        arg.arg in _OPT_OUT_PARAM_NAMES and _reads_parameter(node, arg.arg)
        for arg, _default in _iter_args_with_defaults(node)
    )


def _check_public_api_optional_org(public_api_dir: Path) -> list[str]:
    """Emit ``::error`` for optional ``organization_id=None`` in public_api."""
    errors: list[str] = []
    for py_file in sorted(public_api_dir.rglob('*.py')):
        if py_file.name == '__init__.py':
            continue
        try:
            tree = ast.parse(py_file.read_text(encoding='utf-8'))
        except (SyntaxError, OSError):
            continue
        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            for arg, default in _iter_args_with_defaults(node):
                if arg.arg != 'organization_id' or arg.annotation is None:
                    continue
                if 'None' not in ast.unparse(arg.annotation):
                    continue
                if not (isinstance(default, ast.Constant) and default.value is None):
                    continue
                rel = _rel(py_file)
                errors.append(
                    f'::error file={rel},line={arg.lineno},'
                    f'title=Architecture: optional organization_id in public_api::'
                    f'{node.name}() declares `organization_id: ... | None = None` — '
                    f'an omitted org disables the tenant filter (cross-org reads). '
                    f'Make the org required; use an explicit '
                    f'`include_global: bool = False` parameter for global/system rows.'
                )
    return errors


#: ``_for_user`` marks a method scoped to the caller's own user id. It sits
#: before ``_async`` (``list_for_user_async``), so match the segment, not the
#: tail.
_OPT_OUT_NAME_MARKER = '_for_user'


def _takes_identifier(node: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
    """True when the function is addressed by a row identifier: ``*_id``,
    ``*_ids`` or ``email``, which is easier to guess than a UUID.
    """
    for arg, _default in _iter_args_with_defaults(node):
        name = arg.arg
        if name in _ORG_PARAM_NAMES:
            continue
        if name == 'email' or name.endswith(('_id', '_ids')):
            return True
    return False


#: A parameter of one of these types carries the tenant itself.
_TENANT_CARRIER_TYPES = frozenset({'OrganizationDTO', 'UserContextDTO'})
#: The explicit opt-out, ``@without_org_scope('<reason>')``; see
#: ``app/core/public_api/_scope.py``.
_OPT_OUT_DECORATOR = 'without_org_scope'


def _annotation_type_name(annotation: ast.expr | None) -> str | None:
    """The bare type name of an annotation, or None for anything fancier.

    Dotted and quoted spellings count; ``UserContextDTO | None`` does not, since
    a caller may leave the carrier out.
    """
    if isinstance(annotation, ast.Constant) and isinstance(annotation.value, str):
        return annotation.value.rsplit('.', 1)[-1].strip()
    if isinstance(annotation, ast.Name):
        return annotation.id
    if isinstance(annotation, ast.Attribute):
        return annotation.attr
    return None


def _takes_tenant_carrier(node: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
    """True when a parameter is annotated as an organization or user context."""
    return any(
        _annotation_type_name(arg.annotation) in _TENANT_CARRIER_TYPES
        for arg, _default in _iter_args_with_defaults(node)
    )


def _has_declared_opt_out(node: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
    """True when the method wears ``@without_org_scope('<non-blank reason>')``.

    The reason must be a literal: a bare decorator, a blank or a computed one
    does not count.
    """
    for decorator in node.decorator_list:
        if not isinstance(decorator, ast.Call):
            continue
        func = decorator.func
        name = func.attr if isinstance(func, ast.Attribute) else getattr(func, 'id', '')
        if name != _OPT_OUT_DECORATOR:
            continue
        reason = decorator.args[0] if decorator.args else None
        for keyword in decorator.keywords:
            if keyword.arg == 'reason':
                reason = keyword.value
        if (
            isinstance(reason, ast.Constant)
            and isinstance(reason.value, str)
            and reason.value.strip()
        ):
            return True
    return False


def _iter_cross_module_api_files(
    public_api_dir: Path, modules_dir: Path | None
) -> Iterator[Path]:
    """Every file whose functions one module calls on another's behalf: Core's
    ``public_api`` and each module's ``<name>_api.py``.
    """
    for py_file in sorted(public_api_dir.rglob('*.py')):
        if py_file.name == '__init__.py':
            continue
        yield py_file

    if modules_dir is None:
        return

    for py_file in sorted(modules_dir.rglob('*_api.py')):
        if _is_test_file(py_file, modules_dir):
            continue
        yield py_file


def _check_public_api_missing_org(
    public_api_dir: Path, baseline: set[str], modules_dir: Path | None = None
) -> list[str]:
    """Flag cross-module API methods that take ``db`` and an id but no
    organization: isolation would rest on the caller passing its own org's id.

    Scans Core's ``public_api`` and, with *modules_dir*, the modules' ``*_api.py``.
    Not findings: an ``organization_id`` or ``org_id`` parameter; an
    ``OrganizationDTO`` or ``UserContextDTO`` one; a read ``include_global`` or a
    ``_for_user`` name; ``@without_org_scope('<reason>')`` (rows with no org
    column, addressed through the user, or a deliberate cross-org repair).
    ``_``-prefixed functions are skipped.

    Only the signature and decorator are read: a body that never scopes reads as
    clean, and that is for the method's tests.
    """
    entries: list[str] = []
    for py_file in _iter_cross_module_api_files(public_api_dir, modules_dir):
        try:
            tree = ast.parse(py_file.read_text(encoding='utf-8'))
        except (SyntaxError, OSError):
            continue
        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            if node.name.startswith('_'):
                continue
            if _OPT_OUT_NAME_MARKER in node.name:
                continue
            params = {arg.arg for arg, _ in _iter_args_with_defaults(node)}
            if 'db' not in params:
                continue
            if params & _ORG_PARAM_NAMES or _has_live_opt_out(node):
                continue
            if _takes_tenant_carrier(node) or _has_declared_opt_out(node):
                continue
            if not _takes_identifier(node):
                continue
            rel = _rel(py_file)
            key = f'{rel}::{node.name}'
            severity = 'notice' if key in baseline else 'error'
            entries.append(
                f'::{severity} file={rel},line={node.lineno},'
                f'title=Architecture: public_api method without organization::'
                f'{node.name}() takes a row identifier and `db` but no '
                f'`organization_id` — isolation then depends on the calling '
                f'module passing an id from its own organization (confused '
                f'deputy). Add the org parameter, take a UserContextDTO or '
                f'OrganizationDTO, or opt out explicitly with '
                f'`include_global: bool = False`, a `_for_user` suffix or '
                f"`@without_org_scope('<reason>')`."
            )
    return entries


def _collect_public_api_missing_org_keys(
    public_api_dir: Path, modules_dir: Path | None = None
) -> set[str]:
    """Baseline keys for every current hit of :func:`_check_public_api_missing_org`."""
    keys: set[str] = set()
    for entry in _check_public_api_missing_org(public_api_dir, set(), modules_dir):
        file_part = entry.split('file=', 1)[1].split(',', 1)[0]
        name = entry.split('::', 2)[2].split('(', 1)[0]
        keys.add(f'{file_part}::{name}')
    return keys


def _check_escape_hatch_org_filter(app_root: Path, baseline: set[str]) -> list[str]:
    """Emit entries for escape-hatch files that never reference organization_id."""
    entries: list[str] = []
    for py_file in sorted(app_root.rglob('*.py')):
        if _is_test_file(py_file, app_root):
            continue
        # The linter itself only holds the marker as a string constant.
        if 'architecture_lint' in _rel_parts(py_file, app_root):
            continue
        if _is_alembic_env(py_file, app_root):
            continue
        try:
            source = py_file.read_text(encoding='utf-8')
        except OSError:
            continue
        if ESCAPE_HATCH_MARKER not in source:
            continue
        if 'organization_id' in source:
            continue
        rel = str(_rel(py_file))
        severity = 'notice' if rel in baseline else 'error'
        entries.append(
            f'::{severity} file={rel},'
            f'title=Architecture: escape hatch without org filter::'
            f'This file declares {ESCAPE_HATCH_MARKER} but never references '
            f'organization_id. Direct DB queries must be org-scoped '
            f'(multi-tenancy guard) — or baseline the file with a justification.'
        )
    return entries


#: SQLAlchemy constructs that start a statement; ``text`` because raw SQL is
#: where a tenant filter is easiest to forget.
#:
#: Matched by bare name, so ``sa.select(...)``, ``db.get(Model, id)`` and
#: ``.query(...)`` are not read: matching attribute names would turn every dict
#: ``.get(`` into a statement. The escape-hatch files use none of the three.
_QUERY_STARTERS = frozenset({'select', 'update', 'delete', 'insert', 'text'})

#: Builder methods whose arguments carry the filters, the only place an org
#: scopes a query: result columns and ordering select no subset of rows.
#:
#: Join conditions are left out on purpose: an inner join's ``ON`` narrows the
#: pairing, not the rows of the selected entity, and an outer join nothing. The
#: same condition moved to ``where`` is accepted.
_FILTER_METHODS = frozenset({'where', 'filter', 'filter_by'})

#: Calls that take a collection: ids fetched for one organization and passed as
#: it (``Item.storage_id.in_(storage_ids)``) scope the query.
_ORG_SET_METHODS = frozenset({'in_', 'notin_', 'any', 'has'})


def _parent_map(tree: ast.AST) -> dict[ast.AST, ast.AST]:
    parents: dict[ast.AST, ast.AST] = {}
    for node in ast.walk(tree):
        for child in ast.iter_child_nodes(node):
            parents[child] = node
    return parents


def _statement_root(call: ast.Call, parents: dict[ast.AST, ast.AST]) -> ast.AST:
    """The outermost node of the builder chain *call* starts: the ``select`` call
    alone says nothing about the filters hung off it.
    """
    node: ast.AST = call
    while True:
        parent = parents.get(node)
        if isinstance(parent, ast.Attribute) and parent.value is node:
            node = parent
            continue
        if isinstance(parent, ast.Call) and parent.func is node:
            node = parent
            continue
        return node


def _names_read(node: ast.AST) -> set[str]:
    return {sub.id for sub in ast.walk(node) if isinstance(sub, ast.Name)}


def _without_conditionals(node: ast.AST) -> Iterator[ast.AST]:
    """Every node under *node*, conditional expressions skipped whole: a
    comparison in an ``X if flag else Y`` branch is not a filter.
    """
    stack = [node]
    while stack:
        current = stack.pop()
        yield current
        if not isinstance(current, ast.IfExp):
            stack.extend(ast.iter_child_nodes(current))


def _names_read_without_conditionals(node: ast.AST) -> set[str]:
    return {sub.id for sub in _without_conditionals(node) if isinstance(sub, ast.Name)}


def _is_org_reference(node: ast.AST) -> bool:
    """True for a name, attribute or keyword carrying an organization."""
    if isinstance(node, ast.Attribute):
        return node.attr in _ORG_PARAM_NAMES
    if isinstance(node, ast.Name):
        return node.id in _ORG_PARAM_NAMES
    if isinstance(node, ast.keyword):
        return node.arg in _ORG_PARAM_NAMES
    return False


def _mentions_org(node: ast.AST) -> bool:
    """True when *node* names an organization anywhere inside it."""
    return any(_is_org_reference(sub) for sub in ast.walk(node))


def _mentions_org_without_conditionals(node: ast.AST) -> bool:
    """True when *node* names an organization outside every conditional."""
    return any(_is_org_reference(sub) for sub in _without_conditionals(node))


def _enclosing_scope(
    node: ast.AST, parents: dict[ast.AST, ast.AST], tree: ast.AST
) -> ast.AST:
    current = node
    while current in parents:
        current = parents[current]
        if isinstance(current, (ast.FunctionDef, ast.AsyncFunctionDef)):
            return current
    return tree


def _org_derived_names(scope: ast.AST) -> set[str]:
    """Local names derived from the organization, transitively: a filter list
    built next door, or ids fetched for one organization.

    ``for`` targets and tuple unpacking are deliberately not followed, so those
    stay reported.
    """
    derived: set[str] = set(_ORG_PARAM_NAMES)
    assignments: list[tuple[str, ast.expr]] = []
    for sub in ast.walk(scope):
        if (
            isinstance(sub, ast.Assign)
            and len(sub.targets) == 1
            and isinstance(sub.targets[0], ast.Name)
        ):
            assignments.append((sub.targets[0].id, sub.value))
        elif (
            isinstance(sub, ast.AnnAssign)
            and isinstance(sub.target, ast.Name)
            and sub.value is not None
        ):
            assignments.append((sub.target.id, sub.value))

    changed = True
    while changed:
        changed = False
        for name, value in assignments:
            if name in derived:
                continue
            if _mentions_org(value) or (_names_read(value) & derived):
                derived.add(name)
                changed = True
    return derived


def _filter_arguments(root: ast.AST) -> Iterator[ast.AST]:
    """Every argument of the ``where``/``filter``/``filter_by`` calls in *root*.

    Keyword nodes are yielded whole: in ``filter_by(organization_id=...)`` the
    name is what :func:`_is_org_reference` reads.
    """
    for node in ast.walk(root):
        if not isinstance(node, ast.Call):
            continue
        if not (
            isinstance(node.func, ast.Attribute) and node.func.attr in _FILTER_METHODS
        ):
            continue
        yield from node.args
        yield from node.keywords


def _derived_value_restricts(node: ast.AST, derived: set[str]) -> bool:
    """True when *node* is an org-derived local in a position that filters rows:
    splatted (``.where(*conditions)``) or passed to a set comparison
    (``.in_(storage_ids)``).

    Elsewhere it does not count: ``label = str(organization_id)`` then
    ``Item.name == label`` compares names.
    """
    if isinstance(node, ast.Starred):
        return bool(_names_read_without_conditionals(node) & derived)
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
        return node.func.attr in _ORG_SET_METHODS and bool(
            _names_read_without_conditionals(node) & derived
        )
    return False


def _filter_argument_restricts(node: ast.AST, derived: set[str]) -> bool:
    """True when one ``where`` / ``filter`` / ``filter_by`` argument narrows
    rows to an org."""
    if _mentions_org_without_conditionals(node):
        return True
    return any(
        _derived_value_restricts(sub, derived) for sub in _without_conditionals(node)
    )


def _query_restricts_to_org(root: ast.AST, derived: set[str]) -> bool:
    """True when a filter clause of the statement *root* names the organization."""
    return any(
        _filter_argument_restricts(argument, derived)
        for argument in _filter_arguments(root)
    )


def _unscoped_queries(tree: ast.AST) -> Iterator[tuple[str, int, str]]:
    """Yield ``(function name, line, starter)`` per query with no org filter."""
    parents = _parent_map(tree)
    derived_by_scope: dict[ast.AST, set[str]] = {}
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        if not (isinstance(node.func, ast.Name) and node.func.id in _QUERY_STARTERS):
            continue
        root = _statement_root(node, parents)
        scope = _enclosing_scope(node, parents, tree)
        if scope not in derived_by_scope:
            derived_by_scope[scope] = _org_derived_names(scope)
        if _query_restricts_to_org(root, derived_by_scope[scope]):
            continue
        yield getattr(scope, 'name', '<module>'), node.lineno, node.func.id


def _check_escape_hatch_query_scoping(app_root: Path, baseline: set[str]) -> list[str]:
    """Emit entries for individual escape-hatch queries with no org filter.

    A clause handed to ``where()`` / ``filter()`` / ``filter_by()`` must name an
    organization, directly or through a local built from one. See
    ``_QUERY_STARTERS`` and ``_FILTER_METHODS`` for what is not read.
    """
    entries: list[str] = []
    for py_file in sorted(app_root.rglob('*.py')):
        if _is_test_file(py_file, app_root):
            continue
        if 'architecture_lint' in _rel_parts(py_file, app_root):
            continue
        if _is_alembic_env(py_file, app_root):
            continue
        try:
            source = py_file.read_text(encoding='utf-8')
        except OSError:
            continue
        if ESCAPE_HATCH_MARKER not in source:
            continue
        try:
            tree = ast.parse(source)
        except SyntaxError:
            continue
        rel = str(_rel(py_file))
        for func_name, lineno, starter in _unscoped_queries(tree):
            key = f'{rel}::{func_name}'
            severity = 'notice' if key in baseline else 'error'
            entries.append(
                f'::{severity} file={rel},line={lineno},'
                f'title=Architecture: escape-hatch query without org filter::'
                f'{func_name}() builds a {starter}() whose filter clauses '
                f'never name an organization — neither directly nor through a '
                f'local derived from one. Direct DB access must be org-scoped '
                f'(multi-tenancy guard). Scope the filter, or baseline '
                f'`{key}` with an owner, an expiry and a reason.'
            )
    return entries


def _declares_only(node: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
    """True for a body that only states a signature (``...``, ``pass``, a
    docstring, ``raise NotImplementedError``): protocols, abstract methods, stubs.
    """
    for statement in node.body:
        if isinstance(statement, ast.Pass):
            continue
        if isinstance(statement, ast.Expr) and isinstance(
            statement.value, ast.Constant
        ):
            continue
        if isinstance(statement, ast.Raise):
            exc = statement.exc
            target = exc.func if isinstance(exc, ast.Call) else exc
            if isinstance(target, ast.Name) and target.id == 'NotImplementedError':
                continue
        return False
    return True


def _functions_with_qualname(
    tree: ast.AST,
) -> Iterator[tuple[str, ast.FunctionDef | ast.AsyncFunctionDef]]:
    """Every function in *tree*, named ``Class.method`` inside a class."""

    def walk(
        node: ast.AST, prefix: str
    ) -> Iterator[tuple[str, ast.FunctionDef | ast.AsyncFunctionDef]]:
        for child in ast.iter_child_nodes(node):
            if isinstance(child, ast.ClassDef):
                yield from walk(child, f'{prefix}{child.name}.')
            elif isinstance(child, ast.FunctionDef | ast.AsyncFunctionDef):
                yield f'{prefix}{child.name}', child
                yield from walk(child, f'{prefix}{child.name}.')
            else:
                yield from walk(child, prefix)

    yield from walk(tree, '')


def _check_unread_org_parameter(app_root: Path, baseline: set[str]) -> list[str]:
    """Functions that take ``organization_id``/``org_id`` and never read it, the
    shape a forgotten filter leaves.

    Handing the value on counts as reading it (``_reads_parameter``): a helper
    that drops it is caught at its own signature, one receiving it inside another
    object is not caught.

    Keys are ``app/<path>.py::Qualname``; a baselined key is a notice.
    """

    entries: list[str] = []
    for py_file in sorted(app_root.rglob('*.py')):
        if _is_test_file(py_file, app_root):
            continue
        parts = _rel_parts(py_file, app_root)
        if 'migrations' in parts or 'architecture_lint' in parts:
            continue
        try:
            tree = ast.parse(py_file.read_text(encoding='utf-8'))
        except (OSError, SyntaxError):
            continue
        rel = '/'.join((app_root.name, *parts))
        for qualname, node in _functions_with_qualname(tree):
            if _declares_only(node):
                continue
            for arg, _default in _iter_args_with_defaults(node):
                if arg.arg not in _ORG_PARAM_NAMES:
                    continue
                if _reads_parameter(node, arg.arg):
                    continue
                key = f'{rel}::{qualname}'
                severity = 'notice' if key in baseline else 'error'
                entries.append(
                    f'::{severity} file={rel},line={node.lineno},'
                    f'title=Architecture: organization taken and not read::'
                    f'{key} takes `{arg.arg}` and never reads it — the shape a '
                    f'forgotten tenant filter leaves. Filter by it, hand it on, '
                    f'or drop the parameter; a deliberate exception goes in '
                    f'app/core/unread_org_parameter_baseline.txt with a reason.'
                )
    return entries
