# architecture: core_service_direct_db
"""Which rows of which tables are one organization's, and which columns are secret.

Read from the database catalogue, so a module's table is found without the
module declaring anything. A row is the organization's when

- its table has ``organization_id`` naming it, or
- every foreign key of the row that may not be NULL points at its own (or an
  unowned) row, and at least one at its own.

A table that neither rule reaches must be named in :data:`LEFT_OUT`.
"""

from __future__ import annotations

import itertools
import json
import re
from collections.abc import Iterator
from dataclasses import dataclass, field

from sqlalchemy import (
    ColumnElement,
    Connection,
    FromClause,
    Select,
    Uuid,
    and_,
    bindparam,
    func,
    literal_column,
    or_,
    select,
    text,
)
from sqlalchemy import (
    column as sql_column,
)
from sqlalchemy import (
    table as sql_table,
)

from app.core.module_registry import module_registry
from app.core.settings_diff import CIPHERTEXT_PREFIX

#: Tables never exported, with the README's reason key.
LEFT_OUT: dict[str, str] = {
    'alembic_version': 'schema',
    'announcements': 'installation',
    'module_installations': 'installation',
    'off_products_local': 'installation',
    'registration_requests': 'installation',
    'system_settings': 'installation',
    'email_jobs': 'mail_queue',
    'event_deliveries': 'event_queue',
    'event_outbox': 'event_queue',
    'idempotency_keys': 'replayed_answers',
    'item_export_jobs': 'downloads',
    'organization_export_jobs': 'downloads',
}

#: Tables whose rows without an organization ship with the installation and are
#: read by every organization, so the organization's records point at them.
SHARED: frozenset[str] = frozenset(
    {
        'categories',
        'ingredient_nutrition_defaults',
        'product_templates',
        'storage_types',
        'unit_conversions',
        'uom_categories',
        'uoms',
    }
)

#: A column or settings key of this name holds a secret.
SECRET_NAME = re.compile(
    r'(password|passwd|secret|token|api_?key|private_key|credential)s?'
    r'(_(enc|sealed|sha256|hash))?$|^hashed_|_(enc|sealed)$',
    re.IGNORECASE,
)
#: Secrets the name does not give away.
_ALSO_SECRET: dict[str, frozenset[str]] = {
    'api_keys': frozenset({'key_prefix'}),
    'organization_invitations': frozenset({'code'}),
}
#: Only these can hold one: ``max_tokens`` is a number.
_SECRET_TYPES = frozenset({'text', 'varchar', 'bpchar', 'bytea', 'json', 'jsonb'})

_COLUMNS = text(
    """
    SELECT c.relname, a.attname, t.typname, a.attnotnull
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid
        AND a.attnum > 0 AND NOT a.attisdropped
    JOIN pg_type t ON t.oid = a.atttypid
    WHERE n.nspname = current_schema()
        AND c.relkind IN ('r', 'p') AND NOT c.relispartition
    ORDER BY c.relname, a.attnum
    """
)
_FOREIGN_KEYS = text(
    """
    SELECT c.relname, p.relname,
        array_agg(ca.attname::text ORDER BY k.ord),
        array_agg(pa.attname::text ORDER BY k.ord),
        bool_and(ca.attnotnull)
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_class p ON p.oid = con.confrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.oid = p.relnamespace
    CROSS JOIN LATERAL unnest(con.conkey, con.confkey)
        WITH ORDINALITY AS k(col, pcol, ord)
    JOIN pg_attribute ca ON ca.attrelid = c.oid AND ca.attnum = k.col
    JOIN pg_attribute pa ON pa.attrelid = p.oid AND pa.attnum = k.pcol
    WHERE con.contype = 'f' AND n.nspname = current_schema()
    GROUP BY con.oid, c.relname, p.relname
    ORDER BY c.relname, con.oid
    """
)


@dataclass
class _ForeignKey:
    columns: list[str]
    parent: str
    parent_columns: list[str]


@dataclass
class _Table:
    #: name -> (type name, NOT NULL)
    columns: dict[str, tuple[str, bool]] = field(default_factory=dict)
    #: Only the keys that may not be NULL: a nullable one does not own the row.
    owners: list[_ForeignKey] = field(default_factory=list)
    #: Every key, for the README.
    references: list[_ForeignKey] = field(default_factory=list)


@dataclass(frozen=True)
class ExportedTable:
    name: str
    #: Columns written, and the secret ones that are not.
    columns: tuple[str, ...]
    omitted: tuple[str, ...]
    #: The table, and what is true for the organization's rows of it; the
    #: condition binds ``org``.
    relation: FromClause
    condition: ColumnElement[bool]
    #: (column, table it points at) for every foreign key.
    references: tuple[tuple[str, str], ...]

    def rows(self) -> Select[tuple[object, ...]]:
        return select(*(self.relation.c[name] for name in self.columns)).where(
            self.condition
        )

    def count(self) -> Select[tuple[int]]:
        return select(func.count()).select_from(self.relation).where(self.condition)


@dataclass(frozen=True)
class Plan:
    tables: tuple[ExportedTable, ...]
    #: table -> reason key, for every table that is not exported.
    left_out: dict[str, str]


def _read_catalogue(connection: Connection) -> dict[str, _Table]:
    tables: dict[str, _Table] = {}
    for table, column, type_name, not_null in connection.execute(_COLUMNS):
        tables.setdefault(table, _Table()).columns[column] = (type_name, not_null)
    for table, parent, columns, parent_columns, required in connection.execute(
        _FOREIGN_KEYS
    ):
        if table not in tables:
            continue
        key = _ForeignKey(columns, parent, parent_columns)
        if key in tables[table].references:  # the same key declared twice
            continue
        tables[table].references.append(key)
        if required and parent != table:
            tables[table].owners.append(key)
    return tables


def _relation(tables: dict[str, _Table], name: str, alias: str) -> FromClause:
    return sql_table(name, *map(sql_column, tables[name].columns)).alias(alias)


def _condition(
    tables: dict[str, _Table],
    name: str,
    relation: FromClause,
    *,
    or_unowned: bool,
    aliases: Iterator[int],
    seen: frozenset[str] = frozenset(),
) -> ColumnElement[bool] | None:
    """True for the rows of *name* that are the organization's (with
    *or_unowned*, or nobody's), or ``None`` when nothing ties them to one."""
    columns = tables[name].columns
    organization = bindparam('org', type_=Uuid)
    if name == 'organizations':
        return relation.c.id == organization
    if 'organization_id' in columns:
        own = relation.c.organization_id == organization
        if or_unowned and not columns['organization_id'][1]:
            return or_(own, relation.c.organization_id.is_(None))
        return own

    every: list[ColumnElement[bool]] = []
    some: list[ColumnElement[bool]] = []
    for key in tables[name].owners:
        if key.parent in seen:
            continue
        clauses: list[ColumnElement[bool]] = []
        for unowned in (True, False):
            parent = _relation(tables, key.parent, f'p{next(aliases)}')
            condition = _condition(
                tables,
                key.parent,
                parent,
                or_unowned=unowned,
                aliases=aliases,
                seen=seen | {name},
            )
            if condition is None:
                break
            joined = (
                parent.c[theirs] == relation.c[ours]
                for ours, theirs in zip(key.columns, key.parent_columns, strict=True)
            )
            clauses.append(
                select(literal_column('1'))
                .select_from(parent)
                .where(*joined, condition)
                .exists()
            )
        if clauses:
            every.append(clauses[0])
            some.append(clauses[1])
    if not every:
        return None
    # With one parent, "its own" says both things at once.
    return some[0] if len(some) == 1 else and_(*every, or_(*some))


def _declared_secret_columns() -> set[tuple[str, str]]:
    """The columns the modules declare as secrets."""
    return {
        (column.class_.__tablename__, column.property.columns[0].name)
        for module in module_registry.get_all()
        for column in module.get_secret_columns()
    }


def plan_export(connection: Connection) -> Plan:
    """Read the database and decide what an organization's copy holds."""
    tables = _read_catalogue(connection)
    declared = _declared_secret_columns()
    exported: list[ExportedTable] = []
    left_out: dict[str, str] = {}
    for name, table in sorted(tables.items()):
        reason = LEFT_OUT.get(
            'alembic_version' if name.startswith('alembic_version') else name
        )
        if reason:
            left_out[name] = reason
            continue
        relation = _relation(tables, name, 't')
        condition = _condition(
            tables,
            name,
            relation,
            or_unowned=name in SHARED,
            aliases=itertools.count(),
        )
        if condition is None:
            left_out[name] = 'unlinked'
            continue
        omitted = tuple(
            column
            for column, (type_name, _) in table.columns.items()
            if (name, column) in declared
            or column in _ALSO_SECRET.get(name, ())
            or (type_name in _SECRET_TYPES and SECRET_NAME.search(column))
        )
        exported.append(
            ExportedTable(
                name=name,
                columns=tuple(c for c in table.columns if c not in omitted),
                omitted=omitted,
                relation=relation,
                condition=condition,
                references=tuple(
                    (key.columns[-1], key.parent) for key in table.references
                ),
            )
        )
    return Plan(tables=tuple(exported), left_out=left_out)


#: A sealed value as stored: the prefix and a ciphertext, never a user's sentence.
_SEALED = re.compile(rf'{CIPHERTEXT_PREFIX}(mod1:)?[A-Za-z0-9_-]{{40,}}={{0,2}}')

_STRING = r'"(?:[^"\\]|\\.)*"'
#: A string of a JSON text, with the string it is the key of, if any. Read from
#: the start, one string after another, so a match never begins inside one.
_TOKENS = re.compile(rf'({_STRING})(\s*:\s*({_STRING})?)?')


def _without_secret(token: re.Match[str]) -> str:
    first, after, value = token.groups()
    if value is not None:
        secret = value != '""' and (
            SECRET_NAME.search(json.loads(first))
            or _SEALED.fullmatch(json.loads(value))
        )
        return f'{first}:null' if secret else token[0]
    if after is None and _SEALED.fullmatch(json.loads(first)):
        return 'null'
    return token[0]


def redact(document: str) -> str:
    """The JSON text *document* with every secret in it replaced by ``null``: a
    sealed value wherever it sits, and a text under a secret's name. The rest,
    the digits of every number included, stays as it was."""
    return _TOKENS.sub(_without_secret, document)
