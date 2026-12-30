"""Shared database utilities: pagination, org-scoped 404 lookups, after-commit work.

Use these instead of repeating the count/limit/offset or id+org query. The
404 lookup is for routers and modules.
"""

from collections.abc import Awaitable, Callable, Iterable
from typing import Any, TypeVar, cast
from uuid import UUID

from sqlalchemy import (
    ColumnElement,
    Select,
    any_,
    func,
    literal,
    or_,
    select,
    text,
)
from sqlalchemy import event as sa_event
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute, Session, SessionTransaction

from app.core.barcode import fold_hyphens
from app.core.exceptions import NotFoundException
from app.core.logging import get_logger
from app.i18n import Language

logger = get_logger(__name__)

T = TypeVar('T')
M = TypeVar('M', bound=Any)

# Plurals that ``rstrip('s')`` gets wrong; an explicit ``resource`` still wins.
_IRREGULAR_RESOURCES: dict[str, str] = {
    'categories': 'category',
}


def _resource_name_from_table(table_name: str) -> str:
    """Derive the i18n ``<resource>_not_found`` key from a table name."""
    return _IRREGULAR_RESOURCES.get(table_name, table_name.rstrip('s'))


def escape_ilike(value: str) -> str:
    return value.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')


#: Shorter fragments are matched at the start of a value only: one or two
#: letters appear in a third of any catalogue, and no trigram index can answer
#: them anywhere else.
SUBSTRING_MIN_LENGTH = 3


def typed_fragment_pattern(text: str) -> str:
    """The ``ILIKE`` pattern for what someone typed into a search.

    Anywhere in the value, or at its start when the fragment is shorter than
    ``SUBSTRING_MIN_LENGTH``.
    """
    escaped = escape_ilike(text)
    return f'{escaped}%' if len(text) < SUBSTRING_MIN_LENGTH else f'%{escaped}%'


def code_ilike(
    column: InstrumentedAttribute[str] | InstrumentedAttribute[str | None],
    pattern: str,
) -> ColumnElement[bool]:
    """``column.ilike(pattern)`` for a column holding product codes.

    A hyphenated ISBN typed into the search also matches the code as it is
    saved, without the hyphens. *pattern* is the typed text between ``%``.
    """
    typed = pattern.strip('%')
    saved = fold_hyphens(typed)
    if saved == typed:
        return column.ilike(pattern)
    return or_(column.ilike(pattern), column.ilike(pattern.replace(typed, saved)))


def constraint_name_of(exc: IntegrityError) -> str | None:
    """The constraint an ``IntegrityError`` names, as the driver reports it.

    psycopg has it in ``diag``; SQLAlchemy's asyncpg adapter only on the chained
    original. ``None`` when neither does.
    """
    orig = exc.orig
    named = getattr(getattr(orig, 'diag', None), 'constraint_name', None)
    return named or getattr(getattr(orig, '__cause__', None), 'constraint_name', None)


def hit_constraint(exc: IntegrityError, *names: str) -> bool:
    """Whether an ``IntegrityError`` is one of the named constraints.

    The driver's constraint name decides; the message is read only when it names
    none. Anything else stays unmapped: a refusal must not claim a name clash for
    a missing foreign key.
    """
    constraint = constraint_name_of(exc)
    if constraint is not None:
        # The message also quotes the row's values, which may spell another
        # constraint's name, so it is not consulted.
        return constraint in names
    message = str(exc.orig)
    return any(name in message for name in names)


def in_ids(column: Any, ids: Iterable[Any]) -> ColumnElement[bool]:
    """``column IN ids``, sent as one array parameter rather than one per id.

    ``column.in_(ids)`` binds each element, and the driver refuses more than
    32 767 parameters. Use this where the list grows with the organization.
    """
    return cast(
        ColumnElement[bool], column == any_(literal(list(ids), ARRAY(column.type)))
    )


#: How far a list that grows with the organization counts its rows before it
#: says "more than this": counting every row on every page costs most of the
#: page's time, and past 200 pages of fifty a reader searches or filters.
#: ``PaginatedResponse`` carries the cap as ``total_capped``.
LIST_COUNT_CAP = 10_000


def count_window(offset: int, limit: int, cap: int) -> int:
    """How many rows a capped count covers: the cap, or as far as the page reaches,
    since a page past the cap must still know whether another follows.
    """
    return max(cap, offset + limit)


def _count_stmt(stmt: Select[Any], window: int | None = None) -> Select[tuple[int]]:
    """Build a total-count statement from a row query.

    The query is wrapped as a subquery without ORDER BY / LIMIT / OFFSET. With a
    *window* the count stops one row past it, meaning "more than the window".
    """
    rows = stmt.order_by(None).limit(None).offset(None)
    if window is not None:
        rows = rows.limit(window + 1)
    return select(func.count()).select_from(rows.subquery())


async def acquire_advisory_lock(db: AsyncSession, key: str) -> None:
    """Take a transaction-scoped PostgreSQL advisory lock keyed by *key*.

    Released at COMMIT or ROLLBACK. Serialises a read-then-write that a unique
    index cannot guard (``toctou_risk_baseline.txt`` lists where it is skipped on
    purpose). The key is hashed in SQL: Python's ``hash()`` differs between
    processes.

    Async only: a sync twin would fail the architecture lint.
    """
    await db.execute(text('SELECT pg_advisory_xact_lock(hashtext(:k))'), {'k': key})


#: Where ``after_commit`` keeps the work it defers, in the session's ``info``.
_AFTER_COMMIT = '_after_commit_callbacks'


def after_commit(db: AsyncSession, callback: Callable[[], Awaitable[None]]) -> None:
    """Run *callback* once the caller's transaction has committed.

    For an effect no rollback can call back (a mail, a browser push) raised by a
    service that only flushes. The request-scoped session runs it right after its
    commit; a rollback drops it, a savepoint's rollback only what was deferred
    inside the savepoint.

    Best-effort: a callback that raises is logged and the commit stands.
    """
    db.info.setdefault(_AFTER_COMMIT, []).append(callback)


async def run_after_commit(db: AsyncSession) -> bool:
    """Run the work ``after_commit`` deferred; True when there was any."""
    callbacks: list[Callable[[], Awaitable[None]]] = db.info.pop(_AFTER_COMMIT, [])
    for callback in callbacks:
        try:
            await callback()
        except Exception:  # the commit already stands; a notice cannot undo it
            logger.exception('[db] after-commit callback %r failed', callback)
    return bool(callbacks)


#: ``session.info`` lists that live and die with the transaction: ``after_commit``
#: work and the event bus's TESTING buffer.
_TRANSACTION_SCOPED_INFO = [_AFTER_COMMIT]

#: Where each open savepoint keeps the lengths those lists had when it began.
_SAVEPOINT_MARKS = '_savepoint_marks'


def transaction_scoped_info(key: str) -> None:
    """Make the list in ``session.info[key]`` follow the transaction.

    A rollback empties it; a savepoint's rollback cuts it back to its length
    when the savepoint began.
    """
    _TRANSACTION_SCOPED_INFO.append(key)


def _mark_savepoint(session: Session, transaction: SessionTransaction) -> None:
    if transaction.nested:
        session.info.setdefault(_SAVEPOINT_MARKS, {})[transaction] = {
            key: len(session.info.get(key, ())) for key in _TRANSACTION_SCOPED_INFO
        }


def _forget_savepoint(session: Session, transaction: SessionTransaction) -> None:
    if transaction.nested:
        session.info.get(_SAVEPOINT_MARKS, {}).pop(transaction, None)


def _forget_rolled_back(session: Session) -> None:
    # During the event the rolled-back savepoint is still the innermost one;
    # with none, the whole transaction went.
    savepoint = session.get_nested_transaction()
    marks = session.info.get(_SAVEPOINT_MARKS, {}).get(savepoint)
    for key in _TRANSACTION_SCOPED_INFO:
        if marks is None:
            session.info.pop(key, None)
        else:
            del session.info.get(key, [])[marks[key] :]


sa_event.listen(Session, 'after_transaction_create', _mark_savepoint)
sa_event.listen(Session, 'after_transaction_end', _forget_savepoint)
sa_event.listen(Session, 'after_rollback', _forget_rolled_back)


async def paginate_async(  # noqa: UP047
    db: AsyncSession,
    stmt: Select[tuple[T]],
    *,
    limit: int = 100,
    offset: int = 0,
    count_cap: int | None = None,
) -> tuple[list[T], int]:
    """Execute a paginated query: returns (items, total_count).

    ``stmt`` must be a ``select()`` of a single entity or column;
    ``total_count`` ignores ``limit``/``offset``.

    With ``count_cap`` the count stops past ``count_window``: a total above it
    means the list holds more, as ``PaginatedResponse.from_slice`` given the same
    cap reports.

    A hand-written ``.offset()`` elsewhere is a keyset page (``after``), a literal
    offset the planner must see as a constant, a rows-only list, or a
    multi-column select.
    """
    window = count_window(offset, limit, count_cap) if count_cap else None
    total = (await db.scalar(_count_stmt(stmt, window))) or 0
    result = await db.execute(stmt.offset(offset).limit(limit))
    return list(result.scalars().all()), total


def paginate(  # noqa: UP047
    db: Session,
    stmt: Select[tuple[T]],
    *,
    limit: int = 100,
    offset: int = 0,
    count_cap: int | None = None,
) -> tuple[list[T], int]:
    """Sync variant of ``paginate_async``."""
    window = count_window(offset, limit, count_cap) if count_cap else None
    total = db.scalar(_count_stmt(stmt, window)) or 0
    result = db.execute(stmt.offset(offset).limit(limit))
    return list(result.scalars().all()), total


def _require_org_id(org_id: UUID | None) -> UUID:
    """Reject a missing organization: ``organization_id == None`` renders as
    ``IS NULL`` and would read system/global rows.

    Unlike ``require_org()``, which answers 403 for a request with no tenant.
    """
    if org_id is None:
        raise RuntimeError(
            'get_org_owned_or_404_async requires an organization id; None would '
            'query for rows with organization_id IS NULL. Resolve the tenant '
            'first (require_org), or query global rows explicitly.'
        )
    return org_id


async def get_org_owned_or_404_async(  # noqa: UP047
    db: AsyncSession,
    model_cls: type[M],
    item_id: UUID,
    org_id: UUID,
    *,
    resource: str | None = None,
    lang: Language | None = None,
) -> M:
    """Fetch a row by ``(id, organization_id)`` or raise ``NotFoundException``.

    ``resource`` names the ``<resource>_not_found`` message, by default derived
    from the table name (``'partners'`` -> ``'partner'``, ``'categories'`` ->
    ``'category'``). Without ``lang`` the request's language is used.

    Raises ``RuntimeError`` when ``org_id`` is ``None``.
    """
    org_id = _require_org_id(org_id)
    result = await db.execute(
        select(model_cls).where(
            model_cls.id == item_id,
            model_cls.organization_id == org_id,
        )
    )
    obj = result.scalar_one_or_none()
    if obj is None:
        raise NotFoundException(
            resource or _resource_name_from_table(model_cls.__tablename__), lang
        )
    return cast(M, obj)


async def ensure_org_visible_ids_async(
    db: AsyncSession,
    organization_id: UUID,
    ids: Iterable[UUID],
    *,
    id_column: Any,
    owner_column: Any,
    joins: Iterable[Any] = (),
    not_found: Callable[[UUID], Exception],
) -> None:
    """Refuse the ids among *ids* whose row this organization may not use.

    The scoped session does not cover an id sent in a request body: a foreign key
    checks existence, not the tenant. **A row is visible when its owner is this
    organization or nobody** (``owner_column IS NULL``: built-in units, the
    shared catalogue).

    ``owner_column`` holds the tenant: the row's ``organization_id``, or that of
    its parent (an order line's order), with *joins* bringing the parent in.

    A foreign id raises the same *not_found* as an unknown one, so it does not
    confirm the row exists elsewhere.
    """
    named = tuple(dict.fromkeys(ids))
    if not named:
        return

    statement = select(id_column)
    for join in joins:
        statement = statement.join(join)
    statement = statement.where(
        in_ids(id_column, named),
        or_(owner_column == organization_id, owner_column.is_(None)),
    )
    found = set((await db.scalars(statement)).all())
    for item_id in named:
        if item_id not in found:
            raise not_found(item_id)
