"""Pointing every row that names one record at another, whichever table holds it.

The foreign keys are read from the database's own catalogue, so a table of a
module Core does not know, or of one that is not installed, is not left behind
to be deleted with the record.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import (
    ColumnElement,
    TableClause,
    Uuid,
    and_,
    column,
    delete,
    exists,
    func,
    literal,
    literal_column,
    select,
    table,
    text,
    tuple_,
    update,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError

_REFERENCES = text(
    """
    SELECT cl.relname AS table_name,
           a.attname AS column_name,
           coalesce((
               SELECT jsonb_agg(jsonb_build_object(
                   'columns', (
                       SELECT jsonb_agg(k.attname)
                       FROM pg_attribute k
                       WHERE k.attrelid = i.indrelid
                         AND k.attnum = ANY (
                             (i.indkey::int2[])[0:i.indnkeyatts - 1])
                   ),
                   'where', pg_get_expr(i.indpred, i.indrelid)
               ))
               FROM pg_index i
               WHERE i.indrelid = c.conrelid
                 AND i.indisunique
                 AND i.indexprs IS NULL
                 AND a.attnum = ANY ((i.indkey::int2[])[0:i.indnkeyatts - 1])
           ), '[]'::jsonb) AS unique_keys
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f'
      AND c.confrelid = to_regclass(:target)
      AND cardinality(c.conkey) = 1
    ORDER BY cl.relname, a.attname
    """
)


@dataclass(frozen=True)
class UniqueKey:
    """A unique key the reference is part of: its other columns, and its condition."""

    others: tuple[str, ...]
    where: str | None


@dataclass(frozen=True)
class Reference:
    """One column that names the record, with the unique keys it is part of."""

    table_name: str
    column_name: str
    unique_keys: tuple[UniqueKey, ...]


async def references_to_async(db: AsyncSession, target: str) -> list[Reference]:
    """Every column of the database with a foreign key to the table *target*."""
    rows = await db.execute(_REFERENCES, {'target': target})
    return [
        Reference(
            table_name=row.table_name,
            column_name=row.column_name,
            unique_keys=tuple(
                UniqueKey(
                    others=tuple(c for c in key['columns'] if c != row.column_name),
                    where=key['where'],
                )
                for key in row.unique_keys
            ),
        )
        for row in rows
    ]


def _table_of(reference: Reference) -> TableClause:
    others = {c for key in reference.unique_keys for c in key.others}
    return table(
        reference.table_name,
        column('id', Uuid),
        column(reference.column_name, Uuid),
        *(column(name) for name in sorted(others)),
    )


def _twin_condition(
    target: TableClause, reference: Reference, key: UniqueKey, old: UUID, new: UUID
) -> ColumnElement[bool]:
    """The *old* record's rows that would repeat a row *new* has under *key*."""
    twin = target.alias('twin')
    mine: list[ColumnElement[Any]] = [target.c[name] for name in key.others] or [
        literal(1)
    ]
    theirs: list[ColumnElement[Any]] = [twin.c[name] for name in key.others] or [
        literal(1)
    ]
    within = [text(f'({key.where})')] if key.where else []
    held = select(*theirs).where(twin.c[reference.column_name] == new, *within)
    return and_(
        target.c[reference.column_name] == old, tuple_(*mine).in_(held), *within
    )


async def drop_repeated_rows_async(
    db: AsyncSession, reference: Reference, old: UUID, new: UUID
) -> list[dict[str, object]]:
    """Delete *old*'s rows where *new* has its own under the same unique key.

    Returns the rows deleted, for the journal. A row something else still refers
    to is not deleted: the merge is refused instead.
    """
    target = _table_of(reference)
    if not reference.unique_keys:
        return []
    users = await references_to_async(db, reference.table_name)
    dropped: list[dict[str, object]] = []
    for key in reference.unique_keys:
        condition = _twin_condition(target, reference, key, old, new)
        repeated = select(target.c.id).where(condition)
        for user in users:
            naming = table(user.table_name, column(user.column_name, Uuid))
            if await db.scalar(
                select(exists().where(naming.c[user.column_name].in_(repeated)))
            ):
                raise ServiceRejectionError(
                    'product_merge_unsettled', table=reference.table_name
                )
        rows = await db.scalars(
            delete(target)
            .where(condition)
            .returning(func.to_jsonb(literal_column(f'"{reference.table_name}"')))
        )
        dropped.extend({'table': reference.table_name, **row} for row in rows)
    return dropped


async def repoint_async(
    db: AsyncSession, reference: Reference, old: UUID, new: UUID
) -> None:
    """Make every row that names *old* in this column name *new*."""
    target = table(reference.table_name, column(reference.column_name, Uuid))
    await db.execute(
        update(target)
        .where(target.c[reference.column_name] == old)
        .values({reference.column_name: new})
    )
