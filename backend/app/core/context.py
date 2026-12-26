from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import TYPE_CHECKING, Any
from uuid import UUID

from app.core._event_bus import EventBus, handler_name
from app.core.async_utils import maybe_await
from app.core.contracts import UserContextDTO
from app.core.events import EventPayload, SystemEvent, TenantEventPayload
from app.core.scoped_session import AsyncModuleScopedSession


def build_module_context(
    db: Any,
    organization_id: UUID | str | None,
    user: Any = None,
) -> ModuleContext:
    """Build a ModuleContext on the application's event bus.

    ``organization_id`` becomes a ``str``, or stays None: ``str(None)`` would
    pass for an organization called ``"None"``.
    """
    from app.core.events import event_bus

    return ModuleContext(
        event_bus=event_bus,
        organization_id=str(organization_id) if organization_id is not None else None,
        user=user,
        db=db,
    )


if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession


class ModuleContext:
    """
    What a module is handed to interact with the core system.

    ``emit`` / ``subscribe`` are scoped to ``organization_id``. The session it
    carries (``_db``) is raw and not scoped: what keeps a module to its own
    tenant there is review and certification, not this object (ADR-019).
    """

    def __init__(
        self,
        event_bus: EventBus,
        organization_id: str | None = None,
        user: UserContextDTO | None = None,
        db: Any = None,
        enabled_modules: frozenset[str] | None = None,
    ) -> None:
        self.organization_id = organization_id
        self._event_bus = event_bus
        self.user = user
        self._db = db
        #: Filled in by the interceptor pipeline on first use and shared by
        #: every hook of this context, so one request asks the database once.
        self.enabled_modules = enabled_modules

    # ------------------------------------------------------------------
    # Async session factories (outside request lifecycle)
    # ------------------------------------------------------------------

    @asynccontextmanager
    async def tenant_session(
        self, organization_id: str | UUID
    ) -> AsyncIterator[AsyncModuleScopedSession]:
        """A new session scoped to an explicit organization.

        For global modules that handle events of many organizations::

            async with ctx.tenant_session(payload.organization_id) as db:
                await my_tenant_read(db)
        """
        from app.database import AsyncSessionLocal

        org_uuid = (
            UUID(organization_id)
            if isinstance(organization_id, str)
            else organization_id
        )
        async with AsyncSessionLocal() as raw:  # type: ignore[misc]
            yield AsyncModuleScopedSession(raw, org_uuid)

    @asynccontextmanager
    async def global_session(self) -> AsyncIterator[AsyncSession]:
        """A new unscoped session for GLOBAL startup seeders.

        Use ONLY for system-wide reference data (unit conversions, ingredient
        defaults), never for tenant data.
        """
        from app.database import AsyncSessionLocal

        async with AsyncSessionLocal() as raw:  # type: ignore[misc]
            yield raw

    # ------------------------------------------------------------------
    # Event bus
    # ------------------------------------------------------------------

    def subscribe(
        self,
        event_name: SystemEvent | str,
        handler: Callable[[EventPayload], Any],
    ) -> None:
        """Subscribe *handler* to the events of this context's organization, or to
        everyone's when it has none."""

        async def wrapper(payload: EventPayload) -> None:
            await maybe_await(handler, payload)

        # The bus filters by tenant at dispatch. The delivery log needs the
        # module's function name, not this closure's.
        self._event_bus.subscribe(
            event_name,
            wrapper,
            org_filter=self.organization_id,
            name=handler_name(handler),
        )

    async def migrate_settings(
        self, module_name: str, migrate: Callable[..., Any]
    ) -> int:
        """Rewrite every organization's settings blob for *module_name*.

        For a change of settings shape; call it from ``on_upgrade_async``, whose
        context carries the boot session this requires. Each blob older than the
        schema's declared ``version`` is offered to
        ``migrate(organization_id, from_version, settings)``; the callback's
        contract is on :meth:`CoreSettingsAPI.migrate_settings_async`.
        """
        from app.core.exceptions import ContractViolationError
        from app.core.public_api import core_api

        if self._db is None:
            raise ContractViolationError(
                'migrate_settings needs a database session: build the '
                'ModuleContext with db=... (the upgrade context does).'
            )
        return await core_api.settings.migrate_settings_async(
            self._db, module_name, migrate
        )

    async def emit(
        self, event_name: SystemEvent | str, payload: dict[str, Any]
    ) -> None:
        """Emit an event, scoped to the context's organization if it has one.

        Name a custom event ``"<module>.<event_name>"``, e.g.
        ``"rental.reservation_created"``.
        """
        if self.organization_id:
            tenant_payload = TenantEventPayload(
                organization_id=self.organization_id, **payload
            )
            await self._event_bus.emit(event_name, tenant_payload)
        else:
            await self._event_bus.emit(event_name, EventPayload(**payload))
