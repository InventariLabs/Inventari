from __future__ import annotations

from typing import Any, Protocol, TypeVar
from uuid import UUID

from sqlalchemy import Executable, Table, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import Select
from sqlalchemy.sql.selectable import CTE, Subquery

from app.core.logging import get_logger

logger = get_logger(__name__)


class TenantIsolationError(RuntimeError):
    """A statement the scoped session refused because it would cross tenants.

    A defect in the calling code, so deliberately not a ``PermissionError``,
    which routes answer 403 with its message; this one names tables, rows and
    organizations. Nothing maps it: a 500, with the detail in the log.
    """


class _HasOrgId(Protocol):
    organization_id: UUID | None


T = TypeVar('T', bound=_HasOrgId)


def _inject_org_filter(
    statement: Select[tuple[Any]], organization_id: UUID
) -> Select[tuple[Any]]:
    """Inject organization_id WHERE clause into a SELECT statement.

    Filters every selected ORM entity (aliases too) that has
    ``organization_id``. A bare function such as
    ``select(func.count()).select_from(Item)`` carries no entity, so when
    nothing matched the FROM clause is used:

    * plain tables are filtered directly;
    * a subquery or CTE is filtered on its ``organization_id`` column, and
      **rejected** when it exposes none, never answered with every tenant's rows;
    * a join is left alone on purpose: which side to filter is ambiguous, and
      joins normally select an entity, handled above.
    """
    injected = False
    for description in statement.column_descriptions:
        entity = description.get('entity')
        if entity is not None and hasattr(entity, 'organization_id'):
            statement = statement.where(entity.organization_id == organization_id)
            injected = True
    if injected:
        return statement

    for from_clause in statement.get_final_froms():
        if isinstance(from_clause, Table) and 'organization_id' in from_clause.c:
            statement = statement.where(
                from_clause.c.organization_id == organization_id
            )
        elif isinstance(from_clause, Subquery | CTE):
            if 'organization_id' not in from_clause.c:
                raise TenantIsolationError(
                    'Cannot scope this statement to an organization: its '
                    'subquery/CTE does not expose an organization_id column. '
                    'Filter inside the subquery and run it through '
                    'raw_session, or select organization_id in it.'
                )
            statement = statement.where(
                from_clause.c.organization_id == organization_id
            )
    return statement


class AsyncModuleScopedSession:
    """A proxy around SQLAlchemy ``AsyncSession`` for use inside modules, which
    filters reads by ``organization_id`` to prevent cross-tenant leaks.

    For background workers or async seeders::

        async with AsyncSessionLocal() as raw:
            scoped = AsyncModuleScopedSession(raw, org_id)
            items = await scoped.scalars(scoped.query(Item))

    The filter's reach is described in :func:`_inject_org_filter`. In an
    explicit join only *selected* entities are filtered: write the org filter of
    a joined table that is not selected yourself.
    """

    def __init__(self, db: AsyncSession, organization_id: UUID) -> None:
        self._db = db
        self._organization_id = organization_id

    # ------------------------------------------------------------------
    # Secured query interface
    # ------------------------------------------------------------------

    def query(self, model: type, *entities: Any) -> Select[tuple[Any]]:
        """
        Return a SQLAlchemy ``select()`` for *model*.

        It carries no WHERE clause; :meth:`execute` applies the tenant filter.

        Raises ``TenantIsolationError`` for a model without ``organization_id``
        (a system-wide table modules should not access directly).
        """
        if not hasattr(model, 'organization_id'):
            table_name = getattr(model, '__tablename__', model.__name__)
            raise TenantIsolationError(
                f"Module cannot access table '{table_name}': "
                f'no organization_id column.  Use the public API instead.'
            )

        return select(model, *entities)

    async def get(self, model: type[T], pk: UUID | int | str) -> T | None:
        """
        Fetch a record by primary key within the current organization.

        ``None`` when not found; ``TenantIsolationError`` when it belongs to
        another organization.
        """
        if not hasattr(model, 'organization_id'):
            table_name = getattr(model, '__tablename__', model.__name__)
            raise TenantIsolationError(
                f"Module cannot access table '{table_name}': no organization_id column."
            )
        obj = await self._db.get(model, pk)
        if obj is None:
            return None
        if obj.organization_id != self._organization_id:
            logger.warning(
                'AsyncModuleScopedSession.get: org mismatch for %s pk=%s '
                '(requested org=%s, actual org=%s)',
                model.__name__,
                pk,
                self._organization_id,
                obj.organization_id,
            )
            raise TenantIsolationError(
                f"Access denied: record '{pk}' does not belong to "
                f'organization {self._organization_id}.'
            )
        return obj

    # ------------------------------------------------------------------
    # Passthrough write operations
    # ------------------------------------------------------------------

    def add(self, instance: object) -> None:
        """Add an ORM object to the session, validating tenant ownership.

        An ``organization_id``, if the object has one and it is set, must match the
        scope; module-local models without it are allowed.
        """
        if hasattr(instance, 'organization_id'):
            instance_org = instance.organization_id
            if instance_org is not None and instance_org != self._organization_id:
                model_name = type(instance).__name__
                raise TenantIsolationError(
                    f'Tenant isolation violation: {model_name} '
                    f'organization_id={instance_org} does not match '
                    f'session scope {self._organization_id}'
                )
        self._db.add(instance)

    async def delete(self, instance: object) -> None:
        """Mark an ORM object for deletion, validating tenant ownership.

        An ``organization_id``, if the object has one and it is set, must match the
        scope; module-local models without it are allowed.
        """
        if hasattr(instance, 'organization_id'):
            instance_org = instance.organization_id
            if instance_org is not None and instance_org != self._organization_id:
                model_name = type(instance).__name__
                raise TenantIsolationError(
                    f'Tenant isolation violation: cannot delete {model_name} '
                    f'organization_id={instance_org} — session scope is '
                    f'{self._organization_id}'
                )
        await self._db.delete(instance)

    async def flush(self, objects: list[Any] | None = None) -> None:
        """Flush pending changes to the DB (passthrough)."""
        await self._db.flush(objects)

    async def commit(self) -> None:
        """Commit the current transaction (passthrough)."""
        await self._db.commit()

    async def rollback(self) -> None:
        """Roll back the current transaction (passthrough)."""
        await self._db.rollback()

    async def refresh(self, instance: object) -> None:
        """Refresh an ORM instance from the DB (passthrough)."""
        await self._db.refresh(instance)

    # ------------------------------------------------------------------
    # SQLAlchemy 2.0-style query interface (with auto-filtering)
    # ------------------------------------------------------------------

    async def execute(
        self, statement: Executable, *multiparams: Any, **params: Any
    ) -> Any:
        """
        Execute a SQLAlchemy 2.0 statement with automatic tenant filtering.

        Only a ``SELECT`` is filtered (see :func:`_inject_org_filter`); other
        statements pass through unchanged.
        """
        if isinstance(statement, Select):
            statement = _inject_org_filter(statement, self._organization_id)
        return await self._db.execute(statement, *multiparams, **params)

    async def scalars(
        self, statement: Executable, *multiparams: Any, **params: Any
    ) -> Any:
        """
        ``(await self.execute(statement)).scalars()``, tenant filter included.
        """
        result = await self.execute(statement, *multiparams, **params)
        return result.scalars()

    async def scalar(
        self, statement: Executable, *multiparams: Any, **params: Any
    ) -> Any:
        """
        ``(await self.execute(statement)).scalar()``, tenant filter included.
        """
        result = await self.execute(statement, *multiparams, **params)
        return result.scalar()

    # ------------------------------------------------------------------
    # Convenience
    # ------------------------------------------------------------------

    @property
    def organization_id(self) -> UUID:
        """The organization this session is scoped to."""
        return self._organization_id

    @property
    def raw_session(self) -> AsyncSession:
        """The underlying AsyncSession (unscoped).

        Only for CoreAPI methods that require a raw ``AsyncSession``; prefer
        :meth:`query` and :meth:`execute`.
        """
        return self._db
