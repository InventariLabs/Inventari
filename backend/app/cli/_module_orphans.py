"""What an uninstall leaves behind — counted before it runs.

Removing code leaves what the module wrote, mostly outside its own tables:
``enabled_modules``, audit entries, ``module_name`` on core items and categories,
webhook subscriptions, files under ``<org>/<module>/``. This only counts, never
deletes, and a probe of a table not installed here is silent.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.core.logging import get_logger

logger = get_logger(__name__)

#: How many names a group prints before it stops naming and just counts.
_DETAIL_LIMIT = 5

#: Calls whose first string argument names a table a migration makes (bare or as
#: an attribute).
_CREATE_TABLE_CALLS = frozenset({'create_table', 'create_table_if_absent'})

#: A CREATE TABLE in a literal passed to ``execute``; dynamic SQL stays invisible.
_CREATE_TABLE_SQL = re.compile(
    r'CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["\']?([A-Za-z_][A-Za-z0-9_]*)',
    re.IGNORECASE,
)

#: An identifier cannot be bound, so it is interpolated, and a name not matching
#: this is dropped. The names come from the module's own files (already run
#: in-process); this only keeps a typo or clever string out of the SQL.
_IDENTIFIER = re.compile(r'^[A-Za-z_][A-Za-z0-9_]{0,62}$')


@dataclass(frozen=True)
class OrphanGroup:
    """One kind of leftover: what it is, how many, and where to look."""

    label: str
    count: int
    where: str
    names: tuple[str, ...] = ()
    #: Whether ``--drop-data`` removes this; only the module's own tables are.
    goes_with_drop_data: bool = False
    #: Wording for a count of one.
    singular: str = ''
    #: Where-line under ``--drop-data`` for a group that flag removes, since
    #: ``where`` describes what survives.
    where_dropped: str = ''

    def reads_as(self) -> str:
        if self.count < 0:
            return f'not counted: {self.label}'
        noun = self.singular if self.count == 1 and self.singular else self.label
        return f'{self.count} {noun}'


@dataclass(frozen=True)
class OrphanReport:
    """What the probes found, and whether every probe could run.

    A non-empty ``failures`` marks the report incomplete: an empty ``groups``
    alone cannot tell "stored nothing" from "could not be read".
    """

    groups: tuple[OrphanGroup, ...]
    failures: tuple[str, ...] = ()


def _table_exists(db, table: str) -> bool:
    """True when *table* is present in this database.

    Probed module tables (approvals, webhooks) may not be installed, which is not
    a failure.
    """
    return bool(db.execute(text('SELECT to_regclass(:t)'), {'t': table}).scalar())


def _scalar_count(db, sql: str, params: dict[str, object]) -> int:
    return int(db.execute(text(sql), params).scalar() or 0)


def _names(db, sql: str, params: dict[str, object]) -> tuple[str, ...]:
    rows = db.execute(text(sql), params).scalars().all()
    return tuple(str(r) for r in rows[:_DETAIL_LIMIT])


def _tablenames_in(source: str) -> set[str]:
    """Every table a Python file names, by any of the three ways.

    ``__tablename__``, ``op.create_table`` / ``create_table_if_absent``, and a
    CREATE TABLE literal given to ``execute``. No single one is complete, and a
    missed table lets the uninstall summary claim a drop that never happened.

    Deliberately blind to the ``DeclarativeBase``: the architecture lint's walk
    skips non-Core bases, but every community model has one (``app.database`` is
    forbidden to it).
    """
    import ast

    tables: set[str] = set()
    tree = ast.parse(source)
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if (
                    isinstance(target, ast.Name)
                    and target.id == '__tablename__'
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


def _module_tables(name: str) -> tuple[set[str], tuple[str, ...]]:
    """Table names the installed module owns, read from its own files.

    Call before any file is removed. The second half names every file that could
    not be read: an empty set alone would read as "nothing to keep".
    """
    from app.cli._module_meta import BACKEND_MODULES_DIR

    module_dir: Path = BACKEND_MODULES_DIR / name
    if not module_dir.is_dir():
        return set(), ()
    tables: set[str] = set()
    unreadable: list[str] = []
    for py_file in sorted(module_dir.rglob('*.py')):
        try:
            tables |= {
                table
                for table in _tablenames_in(py_file.read_text(encoding='utf-8'))
                if _IDENTIFIER.match(table)
            }
        except (OSError, SyntaxError, UnicodeDecodeError, ValueError) as exc:
            logger.warning(
                '[module-uninstall] cannot read tables from %s: %s', py_file, exc
            )
            unreadable.append(f'cannot read tables from {py_file}: {exc}')
    return tables, tuple(unreadable)


def _own_tables_group(db, module_tables: set[str]) -> OrphanGroup | None:
    tables = sorted(t for t in module_tables if _table_exists(db, t))
    if not tables:
        return None
    total = 0
    populated: list[str] = []
    for table in tables:
        # S608: no bind parameter exists for an identifier; the name
        # matched _IDENTIFIER before it got here.
        rows = _scalar_count(db, f'SELECT count(*) FROM "{table}"', {})  # noqa: S608
        total += rows
        if rows:
            populated.append(f'{table} ({rows})')
    return OrphanGroup(
        label="rows in the module's own tables",
        singular="row in the module's own tables",
        goes_with_drop_data=True,
        count=total,
        where='kept as they are; ' + ', '.join(tables),
        where_dropped='dropped with the module; ' + ', '.join(tables),
        # A single table is already named on the line above.
        names=tuple(populated[:_DETAIL_LIMIT]) if len(tables) > 1 else (),
    )


def _enabled_group(db, name: str) -> OrphanGroup | None:
    sql = """
        SELECT name FROM organizations
        WHERE enabled_modules::jsonb @> to_jsonb(CAST(:n AS text))
        ORDER BY name
    """
    count_sql = """
        SELECT count(*) FROM organizations
        WHERE enabled_modules::jsonb @> to_jsonb(CAST(:n AS text))
    """
    count = _scalar_count(db, count_sql, {'n': name})
    if not count:
        return None
    return OrphanGroup(
        label='organizations still listing the module as enabled',
        singular='organization still listing the module as enabled',
        count=count,
        where='organizations.enabled_modules — the name outlives the code',
        names=_names(db, sql, {'n': name}),
    )


def _tagged_core_rows(db, name: str) -> list[OrphanGroup]:
    """Core records this module created and tagged with its name."""
    groups: list[OrphanGroup] = []
    for table, label in (
        ('items', 'inventory records'),
        ('categories', 'categories'),
    ):
        if not _table_exists(db, table):
            continue
        count = _scalar_count(
            db,
            f'SELECT count(*) FROM "{table}" WHERE module_name = :n',  # noqa: S608 — fixed table list
            {'n': name},
        )
        if count:
            groups.append(
                OrphanGroup(
                    label=f'{label} tagged with this module',
                    singular=f'{label} tagged with this module',
                    count=count,
                    where=f'{table}.module_name — a core table, never dropped',
                )
            )
    return groups


def _prefixed_group(
    db,
    name: str,
    table: str,
    column: str,
    label: str,
    singular: str,
    *,
    separator: str = '_',
) -> OrphanGroup | None:
    """Rows whose *column* names one of the module's own kinds.

    The name prefix (``maker_recipe``, ``recipe.cooked``) is a convention, not a
    foreign key, hence "naming" rather than "belonging to".
    """
    if not _table_exists(db, table):
        return None
    sql = f"""
        SELECT count(*) FROM "{table}"
        WHERE {column} = :n OR {column} LIKE :prefix
    """  # noqa: S608 — fixed table/column pairs, values bound
    count = _scalar_count(db, sql, {'n': name, 'prefix': f'{name}{separator}%'})
    if not count:
        return None
    return OrphanGroup(
        label=label,
        singular=singular,
        count=count,
        where=f'{table}.{column} starting with {name!r}',
    )


def _public_link_group(db, name: str) -> OrphanGroup | None:
    if not _table_exists(db, 'public_links'):
        return None
    count = _scalar_count(
        db, 'SELECT count(*) FROM public_links WHERE module = :n', {'n': name}
    )
    if not count:
        return None
    return OrphanGroup(
        label="public links to this module's records",
        singular="public link to this module's records",
        count=count,
        where='public_links — they open nothing while the module is gone',
    )


def _public_request_group(db, name: str) -> OrphanGroup | None:
    if not _table_exists(db, 'public_requests'):
        return None
    count = _scalar_count(
        db, 'SELECT count(*) FROM public_requests WHERE module = :n', {'n': name}
    )
    if not count:
        return None
    return OrphanGroup(
        label="requests from the public pages of this module's records",
        singular="request from a public page of this module's records",
        count=count,
        where='public_requests — each is deleted after the day the module set',
    )


def _webhook_group(db, name: str) -> OrphanGroup | None:
    if not _table_exists(db, 'webhook_endpoints'):
        return None
    sql = """
        SELECT count(*) FROM webhook_endpoints
        WHERE EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(event_types::jsonb) e
            WHERE e LIKE :prefix
        )
    """
    count = _scalar_count(db, sql, {'prefix': f'{name}.%'})
    if not count:
        return None
    return OrphanGroup(
        label="webhook endpoints subscribed to this module's events",
        singular="webhook endpoint subscribed to this module's events",
        count=count,
        where='webhook_endpoints.event_types — they will stop firing, silently',
    )


def _notification_group(db, name: str) -> OrphanGroup | None:
    if not _table_exists(db, 'notifications'):
        return None
    sql = """
        SELECT count(*) FROM notifications
        WHERE link LIKE :route OR type LIKE :prefix
    """
    count = _scalar_count(db, sql, {'route': f'/{name}/%', 'prefix': f'{name}%'})
    if not count:
        return None
    return OrphanGroup(
        label="notifications pointing at this module's screens",
        singular="notification pointing at this module's screens",
        count=count,
        where='notifications.link — the route is gone after the restart',
    )


def _file_group(name: str) -> OrphanGroup | None:
    """Files under ``<org>/<module>/`` in the local storage backend."""
    from app.config import settings

    if settings.FILE_STORAGE_BACKEND != 'local':
        return OrphanGroup(
            label='stored files',
            count=-1,
            where=f'not counted: the storage backend is '
            f'{settings.FILE_STORAGE_BACKEND!r} — look for keys under <org>/{name}/',
        )
    root = Path(settings.FILE_STORAGE_LOCAL_PATH)
    if not root.is_dir():
        return None
    count = 0
    for org_dir in root.iterdir():
        module_dir = org_dir / name
        if org_dir.is_dir() and module_dir.is_dir():
            count += sum(1 for p in module_dir.rglob('*') if p.is_file())
    if not count:
        return None
    return OrphanGroup(
        label='stored files',
        singular='stored file',
        count=count,
        where=f'{root}/<org>/{name}/ — kept on disk',
    )


def collect_orphans(name: str) -> OrphanReport:
    """Everything an uninstall of *name* would leave behind, counted.

    Never writes. A probe that cannot run is logged and recorded in ``failures``
    rather than aborting the uninstall, so the caller can say it was not checked.
    """
    from app.database import SessionLocal

    module_tables, unreadable = _module_tables(name)
    groups: list[OrphanGroup] = []
    failures: list[str] = list(unreadable)
    try:
        with SessionLocal() as db:
            probes = (
                lambda: _own_tables_group(db, module_tables),
                lambda: _enabled_group(db, name),
                lambda: _public_link_group(db, name),
                lambda: _public_request_group(db, name),
                lambda: _webhook_group(db, name),
                lambda: _notification_group(db, name),
                lambda: _prefixed_group(
                    db,
                    name,
                    'audit_log',
                    'target_type',
                    'audit journal entries naming this module',
                    'audit journal entry naming this module',
                ),
                lambda: _prefixed_group(
                    db,
                    name,
                    'approval_requests',
                    'target_type',
                    'approval requests naming this module',
                    'approval request naming this module',
                ),
                lambda: _prefixed_group(
                    db,
                    name,
                    'approval_workflows',
                    'target_type',
                    'approval workflows naming this module',
                    'approval workflow naming this module',
                ),
            )
            for probe in probes:
                try:
                    group = probe()
                except SQLAlchemyError as exc:
                    db.rollback()
                    logger.warning('[module-uninstall] orphan probe failed: %s', exc)
                    failures.append(str(exc))
                    continue
                if group is not None:
                    groups.append(group)
            groups.extend(_tagged_core_rows(db, name))
    except SQLAlchemyError as exc:
        logger.warning('[module-uninstall] orphan report unavailable: %s', exc)
        failures.append(str(exc))

    file_group = _file_group(name)
    if file_group is not None:
        groups.append(file_group)
    return OrphanReport(groups=tuple(groups), failures=tuple(failures))
