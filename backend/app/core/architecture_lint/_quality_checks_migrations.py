"""Module-migrations check: a module with tables needs a non-empty
``migrations/versions/``, plus the AST table-name discovery it uses.
"""

from __future__ import annotations

import ast
import re
from collections.abc import Iterator
from pathlib import Path

from ._constants import _rel

_CORE_BASE_MODULES = {
    'app.database',
    'app.core.db_facade',
    'app.core.db',
}

#: Calls whose first string argument names a table the migration makes, bare or
#: off any object.
_CREATE_TABLE_CALLS = frozenset({'create_table', 'create_table_if_absent'})

#: A raw CREATE TABLE in a literal passed to ``execute``. SQL built at runtime
#: stays invisible.
_CREATE_TABLE_SQL = re.compile(
    r'CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["\']?([A-Za-z_][A-Za-z0-9_]*)',
    re.IGNORECASE,
)

#: The same for a table the history retires (``op.drop_table`` or a DROP TABLE
#: literal): it leaves the module's owned set.
_DROP_TABLE_SQL = re.compile(
    r'DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?["\']?([A-Za-z_][A-Za-z0-9_]*)',
    re.IGNORECASE,
)


def _extract_tablenames(file_path: Path) -> set[str]:
    """Every table name the file states: ``__tablename__``, ``op.create_table`` /
    ``create_table_if_absent``, or a CREATE TABLE literal given to ``execute``.

    Deliberately blind to the model's ``DeclarativeBase``: a community module may
    not import ``app.database``, so its models sit on a base of their own.
    Separate-database tables are excluded one level up
    (:func:`_separate_database_classes`).
    """
    try:
        source = file_path.read_text(encoding='utf-8')
    except OSError:
        return set()
    try:
        tree = ast.parse(source, filename=str(file_path))
    except SyntaxError:
        return set()

    tables: set[str] = set()
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and node.targets[0].id == '__tablename__'
            and isinstance(node.value, ast.Constant)
            and isinstance(node.value.value, str)
        ):
            tables.add(node.value.value)
        elif (
            isinstance(node, ast.Call)
            and node.args
            and isinstance(node.args[0], ast.Constant)
            and isinstance(node.args[0].value, str)
            and (
                (
                    isinstance(node.func, ast.Attribute)
                    and node.func.attr in _CREATE_TABLE_CALLS
                )
                or (
                    isinstance(node.func, ast.Name)
                    and node.func.id in _CREATE_TABLE_CALLS
                )
            )
        ):
            tables.add(node.args[0].value)
        elif (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == 'execute'
            and node.args
            and isinstance(node.args[0], ast.Constant)
            and isinstance(node.args[0].value, str)
        ):
            tables.update(
                match.group(1)
                for match in _CREATE_TABLE_SQL.finditer(node.args[0].value)
            )
    return tables


def _file_string_constants(tree: ast.Module) -> dict[str, str]:
    """Module-level ``NAME = 'literal'`` bindings of one file, for migrations
    that name a table once (``_TABLE = 'x'``).
    """
    constants: dict[str, str] = {}
    for node in tree.body:
        if (
            isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and isinstance(node.value, ast.Constant)
            and isinstance(node.value.value, str)
        ):
            constants[node.targets[0].id] = node.value.value
    return constants


def _dropped_tablenames(file_path: Path) -> set[str]:
    """Tables the file's ``upgrade()`` retires: ``op.drop_table`` (literal or
    module constant) or a DROP TABLE literal given to ``execute``.

    A drop inside ``downgrade()`` mirrors a create and retires nothing.
    """
    try:
        source = file_path.read_text(encoding='utf-8')
    except OSError:
        return set()
    try:
        tree = ast.parse(source, filename=str(file_path))
    except SyntaxError:
        return set()

    constants = _file_string_constants(tree)
    dropped: set[str] = set()
    for function in (n for n in tree.body if isinstance(n, ast.FunctionDef)):
        if function.name != 'upgrade':
            continue
        for node in ast.walk(function):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr == 'drop_table'
                and node.args
            ):
                first = node.args[0]
                if isinstance(first, ast.Constant) and isinstance(first.value, str):
                    dropped.add(first.value)
                elif isinstance(first, ast.Name) and first.id in constants:
                    dropped.add(constants[first.id])
            elif (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr == 'execute'
                and node.args
                and isinstance(node.args[0], ast.Constant)
                and isinstance(node.args[0].value, str)
            ):
                dropped.update(
                    match.group(1)
                    for match in _DROP_TABLE_SQL.finditer(node.args[0].value)
                )
    return dropped


#: The base of models whose tables the products engine manages at runtime.
#: Inheriting it, not any import, marks a module as on the other database.
_SEPARATE_DB_BASE_MODULE = 'app.modules.nutrition.models'
_SEPARATE_DB_BASE_NAME = 'OFFBase'

#: The defining file is known by directory structure, not dotted path: a module
#: can nest folders that produce any dotted name, but cannot sit where
#: ``nutrition`` sits.
_SEPARATE_DB_BASE_MODULE_DIR = 'nutrition'
_SEPARATE_DB_DEFINING_PATH = 'models.py'


def _separate_database_classes(module_dir: Path) -> Iterator[ast.ClassDef]:
    """Yield every class that inherits the separate-database base.

    The verdict reads inheritance, not imports: importing the products engine
    (``app.core.db_facade``) proves nothing about where a table lives. The
    defining file (``models.py`` directly in the ``nutrition`` module) counts
    through its local subclasses; any other must import the base from that path
    and inherit it, so a local class named ``OFFBase`` does not count.

    No manifest declares this: a second source could go stale and silence the
    gate.
    """
    for py_file in sorted(module_dir.rglob('*.py')):
        try:
            tree = ast.parse(py_file.read_text(encoding='utf-8'))
        except (OSError, SyntaxError, UnicodeDecodeError):
            continue
        class_defs: list[ast.ClassDef] = []
        defines_base = False
        imports_base = False
        for node in ast.walk(tree):
            if isinstance(node, ast.ClassDef):
                class_defs.append(node)
                if node.name == _SEPARATE_DB_BASE_NAME and any(
                    isinstance(base, ast.Name) and base.id == 'DeclarativeBase'
                    for base in node.bases
                ):
                    defines_base = True
            elif (
                isinstance(node, ast.ImportFrom)
                and node.module == _SEPARATE_DB_BASE_MODULE
                and any(alias.name == _SEPARATE_DB_BASE_NAME for alias in node.names)
            ):
                imports_base = True
        is_defining_file = (
            module_dir.name == _SEPARATE_DB_BASE_MODULE_DIR
            and py_file == module_dir / _SEPARATE_DB_DEFINING_PATH
        )
        if imports_base or (defines_base and is_defining_file):
            for cls in class_defs:
                if is_defining_file and cls.name == _SEPARATE_DB_BASE_NAME:
                    continue  # the base itself is not a table owner
                for base in cls.bases:
                    base_name = (
                        base.id
                        if isinstance(base, ast.Name)
                        else (base.attr if isinstance(base, ast.Attribute) else None)
                    )
                    if base_name == _SEPARATE_DB_BASE_NAME:
                        yield cls
                        break


def _separate_database_tablenames(module_dir: Path) -> set[str]:
    """Tables of the classes on the separate database; the exclusion is per
    table, so the module keeps every other one.
    """
    tables: set[str] = set()
    for cls in _separate_database_classes(module_dir):
        for child in ast.walk(cls):
            if (
                isinstance(child, ast.Assign)
                and len(child.targets) == 1
                and getattr(child.targets[0], 'id', None) == '__tablename__'
                and isinstance(child.value, ast.Constant)
                and isinstance(child.value.value, str)
            ):
                tables.add(child.value.value)
    return tables


def _collect_module_tablenames(module_dir: Path) -> set[str]:
    """Tables the module owns at head, named by its models or its migrations
    (a model can precede its migration; a migration can create an unmapped
    table).

    Those dropped by an ``upgrade()`` and separate-database ones are left out.
    """
    tables: set[str] = set()
    scan = [p for p in (module_dir / 'models.py',) if p.exists()]
    models_pkg = module_dir / 'models'
    if models_pkg.is_dir():
        scan.extend(
            py_file
            for py_file in sorted(models_pkg.rglob('*.py'))
            if py_file.name != '__init__.py'
        )
    for py_file in scan:
        tables |= _extract_tablenames(py_file)
    version_files = _list_version_files(module_dir / 'migrations' / 'versions')
    dropped: set[str] = set()
    for py_file in version_files:
        tables |= _extract_tablenames(py_file)
        dropped |= _dropped_tablenames(py_file)
    return tables - dropped - _separate_database_tablenames(module_dir)


def _list_version_files(versions_dir: Path) -> list[Path]:
    """List migration ``.py`` files in ``versions/``, excluding ``__init__.py``."""
    if not versions_dir.is_dir():
        return []
    return sorted(
        py_file
        for py_file in versions_dir.glob('*.py')
        if py_file.name != '__init__.py'
    )


def _check_module_migrations_exist(
    modules_root: Path,
    baseline_modules: set[str] | None = None,
) -> list[str]:
    """``::error`` for a module that defines tables (``models.py`` or ``models/``)
    but has no ``migrations/``, or no ``.py`` in ``versions/`` besides
    ``__init__.py``. Baselined modules emit ``::notice``.
    """
    baseline_modules = baseline_modules or set()
    errors: list[str] = []
    for module_dir in sorted(modules_root.iterdir()):
        if not module_dir.is_dir() or module_dir.name.startswith('_'):
            continue
        tables = _collect_module_tablenames(module_dir)
        if not tables:
            continue
        module_name = module_dir.name
        is_baselined = module_name in baseline_modules
        severity = 'notice' if is_baselined else 'error'
        migrations_dir = module_dir / 'migrations'
        if not migrations_dir.exists():
            # Point the annotation at models.py or the package.

            annotation_path = module_dir / 'models.py'
            if not annotation_path.exists():
                annotation_path = module_dir / 'models'
            rel = _rel(annotation_path)
            errors.append(
                f'::{severity} file={rel},title=Architecture: Module tables without migrations::'
                f"Module '{module_name}' defines {len(tables)} table(s) "
                f'({", ".join(sorted(tables))}) but has no migrations/ directory. '
                f'Run: module create {module_name} '
                f'or create app/modules/{module_name}/migrations/ manually.'
            )
            continue
        versions_dir = migrations_dir / 'versions'
        version_files = _list_version_files(versions_dir)
        if not version_files:
            rel = _rel(versions_dir)
            errors.append(
                f'::{severity} file={rel},title=Architecture: Empty module migrations::'
                f"Module '{module_name}' has migrations/ but versions/ is empty "
                f'({len(tables)} table(s) unmanaged: {", ".join(sorted(tables))}). '
                f'Add versions/001_initial.py — see api_keys/migrations/versions/001_initial.py '
                f'for the reference pattern.'
            )
    return errors
