"""Declarative module registration, instead of subclassing ``BaseModule``.

Usage, in ``module.py``::

    from datetime import timedelta
    from app.core.define_module import define_module, ModuleScheduledTask
    from .router import router

    module = define_module(
        router=router,  # enough on its own for most modules
        interceptors=[MyInterceptor()],
        seed=seed_defaults,
        schedules=[ModuleScheduledTask('cleanup', timedelta(hours=1), my_cleanup)],
    )

Name, version and the other metadata come from ``manifest.json``. A module that
needs full lifecycle control can still subclass ``BaseModule``.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Any
from uuid import UUID

from app.core._base_module import BaseModule
from app.core._module_declarations import ModuleMetadata
from app.core.context import ModuleContext
from app.core.logging import get_logger
from app.core.module_manifest_schema import ModuleManifest
from app.core.operator_error import OperatorError

if TYPE_CHECKING:
    from fastapi import APIRouter

    from app.core.container import ServiceContainer

logger = get_logger(__name__)


@dataclass(frozen=True)
class ModuleScheduledTask:
    """Scheduled task declarable via define_module(schedules=[...])."""

    name: str
    interval: timedelta
    handler: Callable[..., Any]
    is_persistent: bool = False


def _read_manifest(module_dir: Path) -> ModuleManifest:
    return ModuleManifest.load(module_dir)


def _manifest_to_metadata(manifest: ModuleManifest) -> ModuleMetadata:
    return ModuleMetadata(
        name=manifest.name,
        version=manifest.version or '0.0.1',
        display_name=manifest.display_name or manifest.name.title(),
        description=manifest.description or '',
        icon=manifest.icon or 'box',
        module_type=manifest.module_type,
        category=manifest.category,
        is_reference=manifest.is_reference,
        not_released=manifest.not_released,
        requires=list(manifest.requires),
        optional_requires=list(manifest.optional_requires),
        capabilities=[str(capability) for capability in manifest.capabilities],
        author=manifest.author,
        license=manifest.license,
        homepage=manifest.homepage,
        requires_api_key=manifest.requires_api_key,
        # Declared in manifest.json only, so define_module takes no
        # `permissions` argument.
        permissions=list(manifest.defined_permissions),
    )


@dataclass(frozen=True)
class _ModuleSpec:
    """Everything ``define_module`` was told, in one object.

    As closure variables of a class inside the factory, the hooks would count
    for ruff as one 28-branch function.
    """

    metadata: ModuleMetadata
    router: APIRouter | None = None
    router_factory: Callable[[], APIRouter] | None = None
    public_router: APIRouter | None = None
    interceptors: tuple[Any, ...] = ()
    schedules: tuple[ModuleScheduledTask, ...] = ()
    seed: Callable[[UUID, ModuleContext], None] | None = None
    register_services_hook: Callable[[ServiceContainer], None] | None = None
    register_contributions_hook: Callable[[], None] | None = None
    on_startup_hook: Callable[[ModuleContext], None] | None = None
    on_startup_async_hook: Callable[[ModuleContext], Awaitable[None]] | None = None
    on_shutdown_async_hook: Callable[[ModuleContext], Awaitable[None]] | None = None
    on_install_hook: Callable[[ModuleContext], None] | None = None
    on_install_async_hook: Callable[[ModuleContext], Awaitable[None]] | None = None
    on_uninstall_hook: Callable[[ModuleContext], None] | None = None
    on_upgrade_hook: Callable[[str, ModuleContext], None] | None = None
    on_upgrade_async_hook: Callable[[str, ModuleContext], Awaitable[None]] | None = None
    settings_schema: dict[str, Any] | None = None
    settings_check: Callable[[dict[str, Any]], None] | None = None
    secret_columns: tuple[object, ...] = ()
    default_settings: dict[str, Any] | None = None


def _register_interceptors(interceptors: tuple[Any, ...]) -> None:
    """File each interceptor under the contribution slot matching its base class."""
    from app.core._interceptor_base import (
        CategoryInterceptor,
        ItemInterceptor,
        StorageInterceptor,
    )
    from app.core.contributions import contribution_registry

    slots = (
        (ItemInterceptor, 'item_interceptors'),
        (StorageInterceptor, 'storage_interceptors'),
        (CategoryInterceptor, 'category_interceptors'),
    )
    for interceptor in interceptors:
        for base, slot in slots:
            if isinstance(interceptor, base):
                contribution_registry.register(slot, interceptor)  # type: ignore[arg-type]
                break


def _register_schedules(
    schedules: tuple[ModuleScheduledTask, ...], module_name: str
) -> None:
    from app.core.scheduler import task_scheduler

    for task in schedules:
        task_scheduler.register(
            name=task.name,
            interval=task.interval,
            handler=task.handler,
            module_name=module_name,
            is_persistent=task.is_persistent,
        )


class _DeclarativeModule(BaseModule):
    """A ``BaseModule`` whose behaviour is the spec it was built from."""

    def __init__(self, spec: _ModuleSpec) -> None:
        self._spec = spec

    @property
    def metadata(self) -> ModuleMetadata:
        return self._spec.metadata

    def register_routes(self) -> Any:
        if self._spec.router is not None:
            return self._spec.router
        return self._spec.router_factory()  # type: ignore[misc]

    def on_enable(self, organization_id: UUID, context: ModuleContext) -> None:
        if self._spec.seed is not None:
            self._spec.seed(organization_id, context)

    def on_startup(self, context: ModuleContext) -> None:
        if self._spec.schedules:
            _register_schedules(self._spec.schedules, self._spec.metadata.name)
        if self._spec.on_startup_hook is not None:
            self._spec.on_startup_hook(context)

    async def on_startup_async(self, context: ModuleContext) -> None:
        if self._spec.on_startup_async_hook is not None:
            await self._spec.on_startup_async_hook(context)

    async def on_shutdown_async(self, context: ModuleContext) -> None:
        if self._spec.on_shutdown_async_hook is not None:
            await self._spec.on_shutdown_async_hook(context)

    def register_services(self, container: ServiceContainer) -> None:
        if self._spec.register_services_hook is not None:
            self._spec.register_services_hook(container)

    def register_contributions(self) -> None:
        _register_interceptors(self._spec.interceptors)
        if self._spec.register_contributions_hook is not None:
            self._spec.register_contributions_hook()

    def register_public_routes(self) -> APIRouter | None:
        return self._spec.public_router

    def on_install(self, context: ModuleContext) -> None:
        if self._spec.on_install_hook is not None:
            self._spec.on_install_hook(context)

    async def on_install_async(self, context: ModuleContext) -> None:
        if self._spec.on_install_async_hook is not None:
            # The async hook replaces the sync one; the migrations have run.
            await self._spec.on_install_async_hook(context)
        else:
            self.on_install(context)

    def on_uninstall(self, context: ModuleContext) -> None:
        super().on_uninstall(context)
        if self._spec.on_uninstall_hook is not None:
            self._spec.on_uninstall_hook(context)

    def on_upgrade(self, old_version: str, context: ModuleContext) -> None:
        if self._spec.on_upgrade_hook is not None:
            self._spec.on_upgrade_hook(old_version, context)

    async def on_upgrade_async(self, old_version: str, context: ModuleContext) -> None:
        if self._spec.on_upgrade_async_hook is not None:
            await self._spec.on_upgrade_async_hook(old_version, context)

    def get_settings_schema(self) -> dict[str, object] | None:
        return self._spec.settings_schema

    def check_settings(self, settings: dict[str, Any]) -> None:
        if self._spec.settings_check is not None:
            self._spec.settings_check(settings)

    def get_default_settings(self) -> dict[str, object]:
        return dict(self._spec.default_settings or {})

    def get_secret_columns(self) -> list[object]:
        return list(self._spec.secret_columns)


def define_module(
    *,
    router: APIRouter | None = None,
    router_factory: Callable[[], APIRouter] | None = None,
    interceptors: list[Any] | None = None,
    seed: Callable[[UUID, ModuleContext], None] | None = None,
    schedules: list[ModuleScheduledTask] | None = None,
    register_services_hook: Callable[[ServiceContainer], None] | None = None,
    register_contributions_hook: Callable[[], None] | None = None,
    on_startup_hook: Callable[[ModuleContext], None] | None = None,
    on_startup_async_hook: Callable[[ModuleContext], Awaitable[None]] | None = None,
    on_shutdown_async_hook: Callable[[ModuleContext], Awaitable[None]] | None = None,
    on_install_hook: Callable[[ModuleContext], None] | None = None,
    on_install_async_hook: Callable[[ModuleContext], Awaitable[None]] | None = None,
    on_uninstall_hook: Callable[[ModuleContext], None] | None = None,
    on_upgrade_hook: Callable[[str, ModuleContext], None] | None = None,
    on_upgrade_async_hook: Callable[[str, ModuleContext], Awaitable[None]]
    | None = None,
    consumes_stock_quant: bool = False,
    settings_schema: dict[str, Any] | None = None,
    default_settings: dict[str, Any] | None = None,
    settings_check: Callable[[dict[str, Any]], None] | None = None,
    public_router: APIRouter | None = None,
    secret_columns: list[object] | None = None,
) -> BaseModule:
    """Create a ``BaseModule`` instance declaratively.

    A ``*_hook`` implements the ``BaseModule`` method of its name; only what
    that does not say is noted here.

    Parameters
    ----------
    router:
        The FastAPI router with module endpoints. Provide this **or** ``router_factory``.
    router_factory:
        Builds the router at route registration, for a router whose circular
        imports prevent loading it with the module.
    interceptors:
        Interceptor instances to register.
    seed:
        ``on_enable(org_id: UUID, context)`` callback for seeding defaults; it
        runs whenever the module is enabled for an organization, onboarding
        included.
    schedules:
        ``ModuleScheduledTask`` instances to register on startup.
    on_startup_hook:
        Called *after* the default wiring.
    on_shutdown_async_hook:
        Called when the application stops, to close what the startup hook opened.
    on_install_hook:
        Called on install, *after* the module's migrations.
    on_install_async_hook:
        For an install that awaits, such as async DB access. When given, it runs
        instead of ``on_install_hook``; the migrations still run first.
    on_uninstall_hook:
        Called on uninstall, *after* the migrations are downgraded.
    on_upgrade_hook:
        Called with ``old_version`` on the first boot after the installed
        version changes. For what a migration cannot express, such as rewriting
        stored settings; schema changes belong in the module's migrations, which
        ``module upgrade`` runs.
    on_upgrade_async_hook:
        The twin of ``on_upgrade_hook`` for work that needs the database: its
        context carries the boot session, which ``context.migrate_settings``
        uses.
    settings_schema:
        JSON Schema for module-level settings (``get_settings_schema``). Set
        ``has_settings_schema: true`` in ``manifest.json`` with it;
        tests/unit/test_manifest_settings_schema.py pins the two together.
    default_settings:
        Values applied where the org has not overridden them.
    settings_check:
        ``check_settings(settings)``: judges what the schema, which checks one
        value at a time, cannot, and may clean a value in place. Called on
        every write with the settings as they would stand, defaults filled; it
        raises ``ServiceRejectionError``.
    public_router:
        Login-free endpoints, mounted under ``/public/<module>/``. See
        ``BaseModule.register_public_routes``.
    secret_columns:
        Columns of the module's own tables sealed with
        ``core_api.secrets.encrypt_for_module``, so that a key rotation rewrites
        them. See ``BaseModule.get_secret_columns``.
    """
    if router is None and router_factory is None:
        raise OperatorError('Either router or router_factory must be provided')
    import inspect

    caller_frame = inspect.stack()[1]
    caller_path = Path(caller_frame.filename).resolve()
    module_dir = caller_path.parent

    manifest = _read_manifest(module_dir)
    metadata = _manifest_to_metadata(manifest)
    metadata = metadata.model_copy(
        update={'consumes_stock_quant': consumes_stock_quant}
    )

    return _DeclarativeModule(
        _ModuleSpec(
            metadata=metadata,
            router=router,
            router_factory=router_factory,
            public_router=public_router,
            interceptors=tuple(interceptors or ()),
            schedules=tuple(schedules or ()),
            seed=seed,
            register_services_hook=register_services_hook,
            register_contributions_hook=register_contributions_hook,
            on_startup_hook=on_startup_hook,
            on_startup_async_hook=on_startup_async_hook,
            on_shutdown_async_hook=on_shutdown_async_hook,
            on_install_hook=on_install_hook,
            on_install_async_hook=on_install_async_hook,
            on_uninstall_hook=on_uninstall_hook,
            on_upgrade_hook=on_upgrade_hook,
            on_upgrade_async_hook=on_upgrade_async_hook,
            settings_schema=settings_schema,
            settings_check=settings_check,
            secret_columns=tuple(secret_columns or ()),
            default_settings=default_settings,
        )
    )
