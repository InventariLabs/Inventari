"""Reference data read once while a document posts, not once per line.

Per-line reads made a 200-line receipt slow, so inside :func:`reference_reads`
a ``SELECT`` over the tables below is answered once per distinct statement and
parameters.

Only tables a posting reads and does not write are listed. The cache is
dropped when the session writes one (a flush of its row, or a bulk ``UPDATE``
/ ``DELETE``), when the transaction ends, and when the block does.
``SELECT ... FOR UPDATE`` and refreshes always reach the database. The scope
serves one session, so it returns that session's own instances.
"""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from typing import Any

from sqlalchemy import event
from sqlalchemy.orm import ORMExecuteState, Session, SessionTransaction
from sqlalchemy.sql import ClauseElement, TableClause, visitors

#: Tables a posting reads repeatedly and never changes.
_REFERENCE_TABLES: frozenset[str] = frozenset(
    {
        'organizations',
        'uoms',
        'uom_categories',
        'storage_types',
        'storage_locations',
        'product_templates',
        'product_barcodes',
        'categories',
        'inventory_periods',
    }
)

_KEY = 'reference_reads'
_HELD = 'reference_reads_held'


@contextmanager
def reference_reads(db: Any) -> Iterator[None]:
    """Serve repeated reads of reference data from the first answer, in this block.

    *db* is the request's session (sync or async). Nesting joins the outer
    block.
    """
    info = (db.sync_session if hasattr(db, 'sync_session') else db).info
    if _KEY in info:
        yield
        return
    info[_KEY] = {}
    try:
        yield
    finally:
        info.pop(_KEY, None)
        info.pop(_HELD, None)


def keep_loaded(db: Any, rows: Iterable[Any]) -> None:
    """Keep *rows* alive until the block ends, so ``db.get`` needs no query.

    The identity map is weak, so a row nothing holds is loaded again. Outside a
    block this does nothing.
    """
    info = (db.sync_session if hasattr(db, 'sync_session') else db).info
    if _KEY in info:
        info.setdefault(_HELD, []).extend(rows)


_LAST_TABLES = 'tables_of_the_last_statement'


def tables_of(state: ORMExecuteState) -> set[str]:
    """The names of every table the statement touches, subqueries included.

    Two listeners ask in turn, so the last answer is kept on the session.
    """
    last: tuple[ORMExecuteState, set[str]] | None = state.session.info.get(_LAST_TABLES)
    if last is not None and last[0] is state:
        return last[1]
    names = {table.name for mapper in state.all_mappers for table in mapper.tables}
    statement = state.statement
    if isinstance(statement, ClauseElement):
        names.update(
            element.name
            for element in visitors.iterate(statement)
            if isinstance(element, TableClause) and element.name
        )
    state.session.info[_LAST_TABLES] = (state, names)
    return names


def _cache_key(state: ORMExecuteState) -> tuple[Any, ...]:
    statement: Any = state.statement
    cache_key = statement._generate_cache_key()
    if cache_key is None:
        return ()
    values = tuple(repr(bind.effective_value) for bind in cache_key.bindparams)
    return (cache_key.key, values, repr(state.parameters))


@event.listens_for(Session, 'do_orm_execute')
def _serve_repeated_reads(state: ORMExecuteState) -> Any:
    cache: dict[Any, Any] | None = state.session.info.get(_KEY)
    if cache is None:
        return None
    tables = tables_of(state)
    if not tables & _REFERENCE_TABLES:
        return None
    if not state.is_select:
        cache.clear()
        return None
    if (
        not tables <= _REFERENCE_TABLES
        or getattr(state.load_options, '_refresh_state', None) is not None
        or state.is_column_load
        or (
            state.execution_options.get('populate_existing')
            and not state.is_relationship_load
        )
        or getattr(state.statement, '_for_update_arg', None) is not None
    ):
        return None
    key = _cache_key(state)
    if not key:
        return None
    # A cache hit returns before autoflush, so a pending edit drops it here.
    if _holds_a_reference_edit(state.session):
        cache.clear()
    frozen = cache.get(key)
    if frozen is None:
        cache[key] = frozen = state.invoke_statement().freeze()
    return frozen()


def _holds_a_reference_edit(session: Session) -> bool:
    """Whether the session has a new, changed or deleted row of a listed table."""
    for obj in (*session.new, *session.dirty, *session.deleted):
        table = getattr(obj, '__table__', None)
        if table is not None and table.name in _REFERENCE_TABLES:
            return True
    return False


@event.listens_for(Session, 'before_flush')
def _drop_on_write(session: Session, _flush_context: Any, _instances: Any) -> None:
    cache = session.info.get(_KEY)
    if cache and _holds_a_reference_edit(session):
        cache.clear()


@event.listens_for(Session, 'after_transaction_end')
def _drop_at_transaction_end(session: Session, transaction: SessionTransaction) -> None:
    # Only the outermost transaction's end clears: a released savepoint keeps
    # its writes, and rollbacks go to ``_drop_on_rollback``.
    if transaction.parent is None:
        cache = session.info.get(_KEY)
        if cache:
            cache.clear()


@event.listens_for(Session, 'after_soft_rollback')
def _drop_on_rollback(
    session: Session, previous_transaction: SessionTransaction
) -> None:
    cache = session.info.get(_KEY)
    if cache:
        cache.clear()
