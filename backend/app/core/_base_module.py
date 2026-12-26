from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Awaitable
from typing import TYPE_CHECKING, Any
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core._module_declarations import ModuleMetadata
from app.core.context import ModuleContext
from app.core.logging import get_logger

if TYPE_CHECKING:
    from app.core.container import ServiceContainer

logger = get_logger(__name__)


def _merge_declared_field_definitions(
    current: list[dict[str, Any]] | None, declared: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Merge a module's declared field definitions into the stored ones by ``key``.

    A declared field replaces its stored counterpart, label included, and is
    marked ``is_system``; fields the organization added stay. A category
    *update* merges by other rules: ``_merge_field_definitions`` in
    ``app/services/_category_reads.py``.
    """
    merged = list(current or [])
    for decl_field in declared:
        decl_field['is_system'] = True
        for i, cur_field in enumerate(merged):
            if cur_field.get('key') == decl_field.get('key'):
                merged[i] = decl_field
                break
        else:
            merged.append(decl_field)
    return merged


class BaseModule(ABC):
    """Base class for all application modules."""

    # Extra modules needed only while this one is the focus choice; the profile
    # planner adds their dependencies.
    focus_background_modules: tuple[str, ...] = ()

    @property
    @abstractmethod
    def metadata(self) -> ModuleMetadata:
        pass

    @abstractmethod
    def register_routes(self) -> APIRouter:
        """Returns a FastAPI router with module endpoints."""
        pass

    def register_public_routes(self) -> APIRouter | None:
        """The router of the module's login-free endpoints, or ``None``.

        Mounted under ``/public/<module>/`` with no session in front of it:
        each endpoint takes a token, reads the organization from what the token
        names, and answers "not found" where the module is off for it.
        """
        return None

    def register_services(self, container: ServiceContainer) -> None:
        pass

    def on_install(self, context: ModuleContext) -> None:
        """Called on the first install, after the module's own migrations.

        :meth:`run_install_async` runs those, so an override need not call
        ``super()``.
        """

    async def on_install_async(self, context: ModuleContext) -> None:
        """The install hook the framework awaits; override it for async work.

        The default calls the sync ``on_install``.
        """
        self.on_install(context)

    async def run_install_async(self, context: ModuleContext) -> None:
        """Install the module: its migrations, then its own install hooks.

        The framework's entry point, not a hook: the migrations run here so
        that a hook overridden without ``super()`` still gets its tables.
        """
        self._run_module_migrations('upgrade')
        await self.on_install_async(context)

    def on_uninstall(self, context: ModuleContext) -> None:
        """Called when the module is uninstalled.

        The default runs the module's Alembic downgrade, if it has
        ``migrations/``; an override without ``super()`` skips it.
        """
        self._run_module_migrations('downgrade')

    def _run_module_migrations(self, action: str) -> None:
        """Run the module's own migrations; does nothing without ``migrations/``."""
        from app.core.module_migrations import (
            module_migrations_dir,
            run_module_migrations,
        )

        module_name = self.metadata.name
        try:
            module_migrations_dir(module_name)
        except FileNotFoundError:
            logger.debug(
                'Module %s has no migrations/ — skipping migration %s',
                module_name,
                action,
            )
            return

        try:
            run_module_migrations(module_name, action)  # type: ignore[arg-type]
            logger.info('Module %s: migration %s completed', module_name, action)
        except Exception as exc:  # a duplicate table is reconciled, else re-raised
            from psycopg2.errors import DuplicateTable  # type: ignore[import-untyped]

            orig = getattr(exc, 'orig', exc.__cause__)
            reconciled = (
                isinstance(orig, DuplicateTable)
                and action == 'upgrade'
                and self._reconcile_existing_schema(module_name)
            )
            if reconciled:
                return
            logger.exception('Module %s: migration %s failed', module_name, action)
            raise

    def _reconcile_existing_schema(self, module_name: str) -> bool:
        """Stamp the revisions whose tables already exist, then upgrade the rest.

        Stamping ``head`` would mark later revisions applied too, leaving their
        columns missing with no error. ``suggest_stamp_revision`` advances only
        over revisions whose DDL the database contains.

        Returns False when the database gives no evidence to stamp on; the
        caller then re-raises the original error.
        """
        import os

        from sqlalchemy import create_engine

        from app.core.migration_doctor import (
            read_schema_state,
            suggest_stamp_revision,
        )
        from app.core.module_migrations import run_module_migrations

        db_url = os.getenv('DATABASE_URL')
        engine = create_engine(
            (db_url or '').replace('postgresql+asyncpg', 'postgresql')
        )
        try:
            with engine.connect() as conn:
                target = suggest_stamp_revision(module_name, read_schema_state(conn))
        finally:
            engine.dispose()

        if target is None:
            logger.error(
                'Module %s: migration collided with existing tables, but none of '
                'the migration DDL is present — refusing to guess a revision. '
                'Run "manage.py db doctor" to see the state.',
                module_name,
            )
            return False

        logger.info(
            'Module %s: tables already exist — stamping %s and continuing',
            module_name,
            target,
        )
        run_module_migrations(module_name, 'stamp', revision=target)
        run_module_migrations(module_name, 'upgrade')
        return True

    def on_upgrade(self, old_version: str, context: ModuleContext) -> None:
        """Called on the first boot after the installed version changes."""
        pass

    async def on_upgrade_async(self, old_version: str, context: ModuleContext) -> None:
        """Async variant of :meth:`on_upgrade`, for work that must be awaited.

        Both hooks run, on the same boot, under the same module identity and
        row lock.
        """

    def on_startup(self, context: ModuleContext) -> None:
        """Called on server startup, with the module's services, contributions
        and interceptors already wired (:meth:`run_startup`).

        An override need not call ``super()``.
        """

    def run_startup(self, context: ModuleContext) -> None:
        """Start the module: the framework's wiring, then its ``on_startup``.

        The framework's entry point, not a hook: the wiring lives here so that
        an ``on_startup`` overridden without ``super()`` does not lose it.
        """
        from app.core.container import service_container

        self.register_services(service_container)
        self.register_contributions()
        self._wire_interceptors()
        self.on_startup(context)

    async def on_startup_async(self, context: ModuleContext) -> None:
        """Called on server startup, for work that must be awaited."""
        pass

    async def on_shutdown_async(self, context: ModuleContext) -> None:
        """Called when the server stops, in reverse module order.

        For closing an async resource the module opened (a task group, a
        connection). TESTING mode skips the startup hooks but not this one, so
        start such a resource lazily on first use as well.
        """
        pass

    def on_modules_ready(self, context: ModuleContext) -> None:
        """Called after every module's startup hooks have run.

        ``on_startup`` runs in alphabetical order of module directories, so it
        may see a shared catalogue that later modules have not filled yet. Read
        such a catalogue here.
        """
        pass

    def _wire_interceptors(self) -> None:
        """Copy interceptor contributions from the registry to the pipeline."""
        from app.core.contributions import contribution_registry
        from app.core.interceptors import (
            CategoryInterceptor,
            ItemInterceptor,
            StorageInterceptor,
            interceptor_pipeline,
        )

        for i in contribution_registry.get('item_interceptors'):
            if isinstance(i, ItemInterceptor):
                interceptor_pipeline.register_item_interceptor(i)

        for i in contribution_registry.get('storage_interceptors'):
            if isinstance(i, StorageInterceptor):
                interceptor_pipeline.register_storage_interceptor(i)

        for i in contribution_registry.get('category_interceptors'):
            if isinstance(i, CategoryInterceptor):
                interceptor_pipeline.register_category_interceptor(i)

    def register_contributions(self) -> None:
        """Hook for modules to register their contributions (ScanProviders, etc)."""
        pass

    async def _seed_declared_storage_types(
        self, organization_id: Any, db: AsyncSession
    ) -> None:
        """Give *organization_id* the storage types this module declares.

        Copied per organization: rows with ``organization_id IS NULL`` would
        show every tenant the types of modules it does not have.

        The name is data, shown in pickers and written to exports, so it is
        stored in the language of this enable. An existing row is renamed only
        while its name is still the declaration's literal; any other name is the
        organization's.
        """
        from sqlalchemy import select

        from app.i18n.service import get_current_lang
        from app.models.storage_type import STORAGE_TYPE_ORDER, StorageType

        lang = get_current_lang()

        for st_decl in self.metadata.storage_types:
            localized = st_decl.translations.get(lang)
            name = localized.name if localized else st_decl.name
            stmt = (
                select(StorageType)
                .where(
                    StorageType.type_code == st_decl.code,
                    StorageType.organization_id == organization_id,
                )
                .order_by(*STORAGE_TYPE_ORDER)
            )
            existing = (await db.execute(stmt)).scalars().first()

            if existing:
                if existing.context_schema != st_decl.context_schema:
                    existing.context_schema = st_decl.context_schema
                    db.add(existing)
                # Not gated on ``is_system``: a type forked from a global one is
                # not flagged, and its name may be just as untouched.
                if existing.name == st_decl.name != name:
                    existing.name = name
                    db.add(existing)
                continue

            db.add(
                StorageType(
                    name=name,
                    type_code=st_decl.code,
                    behavior_mode=st_decl.behavior_mode,
                    context_schema=st_decl.context_schema,
                    icon=st_decl.icon,
                    is_system=True,
                    organization_id=organization_id,
                )
            )

    async def system_on_enable(
        self, organization_id: UUID, db: AsyncSession, *, user: Any | None = None
    ) -> None:
        """Seed what ``metadata`` declares per organization: storage types,
        categories, default locations.

        Every enable path (onboarding, profile switch, App Store toggle, demo
        seed) runs it before the module's own ``on_enable``.
        """
        from sqlalchemy import select

        from app.models.category import Category

        hh_id = organization_id

        if self.metadata.storage_types:
            await self._seed_declared_storage_types(hh_id, db)

        cat_decls = self.metadata.categories
        for cat_decl in cat_decls:
            stmt = select(Category).where(
                Category.code == cat_decl.code, Category.organization_id == hh_id
            )
            existing = (await db.execute(stmt)).scalars().first()

            if existing:
                existing.is_active = True
                existing.name = cat_decl.name
                existing.icon = cat_decl.icon or existing.icon
                if cat_decl.context_tag:
                    existing.context_tag = cat_decl.context_tag
                existing.field_definitions = _merge_declared_field_definitions(
                    existing.field_definitions, cat_decl.field_definitions
                )
                db.add(existing)
            else:
                new_cat = Category(
                    name=cat_decl.name,
                    code=cat_decl.code,
                    context_tag=cat_decl.context_tag,
                    icon=cat_decl.icon,
                    field_definitions=_merge_declared_field_definitions(
                        [], cat_decl.field_definitions
                    ),
                    organization_id=hh_id,
                    module_name=self.metadata.name,
                    is_active=True,
                )
                db.add(new_cat)

        if self.metadata.default_storage_locations:
            if user is None:
                logger.warning(
                    'Module %s declares default_storage_locations but no user '
                    'context was provided — skipping the seed for org %s',
                    self.metadata.name,
                    hh_id,
                )
            else:
                await self._seed_default_storage_locations(hh_id, db, user)

        await db.flush()

    async def _seed_default_storage_locations(
        self, organization_id: Any, db: AsyncSession, user: Any
    ) -> None:
        """Seed ``metadata.default_storage_locations`` for *organization_id*.

        A declaration with a ``context_tag`` is skipped when the organization
        already has a location with that tag. An untagged one is skipped when it
        has any location the document picker offers: internal, unarchived and
        without a tag. Virtual and archived rows do not count, or the picker
        could stay empty. Re-enabling therefore adds no duplicates.

        Existing tags are read before any insert: autoflush would show a
        per-declaration check the rows this run added.
        """
        from sqlalchemy import select

        from app.i18n.service import get_current_lang
        from app.models.storage_location import LocationUsage, StorageLocation
        from app.services.storage._queries import not_archived_condition

        tags = {
            decl.context_tag
            for decl in self.metadata.default_storage_locations
            if decl.context_tag
        }
        existing_tags: set[str] = set()
        for tag in tags:
            row = (
                await db.execute(
                    select(StorageLocation.id).where(
                        StorageLocation.organization_id == organization_id,
                        StorageLocation.context_tag == tag,
                    )
                )
            ).first()
            if row is not None:
                existing_tags.add(tag)

        has_untagged = False
        if any(
            not decl.context_tag for decl in self.metadata.default_storage_locations
        ):
            untagged_row = (
                await db.execute(
                    select(StorageLocation.id).where(
                        StorageLocation.organization_id == organization_id,
                        StorageLocation.context_tag.is_(None),
                        StorageLocation.usage == LocationUsage.INTERNAL,
                        not_archived_condition(),
                    )
                )
            ).first()
            has_untagged = untagged_row is not None

        # A location's name is data, printed on labels and written to exports,
        # so it is stored in the language of this enable.
        lang = get_current_lang()

        from app.services.storage._names import (
            check_name_unique_async,
            flush_under_the_name_rule,
        )

        for decl in self.metadata.default_storage_locations:
            if decl.context_tag and decl.context_tag in existing_tags:
                logger.info(
                    'Module %s: org %s already has a location with '
                    'context_tag %r — skipping default location seed',
                    self.metadata.name,
                    organization_id,
                    decl.context_tag,
                )
                await self._align_seeded_name(organization_id, decl, lang, db)
                continue
            if not decl.context_tag and has_untagged:
                logger.info(
                    'Module %s: org %s already has an unclaimed location '
                    '— skipping the neutral seed %r',
                    self.metadata.name,
                    organization_id,
                    decl.code or decl.name,
                )
                await self._align_seeded_name(organization_id, decl, lang, db)
                continue
            localized = decl.translations.get(lang)
            name = localized.name if localized else decl.name
            description = (
                localized.description
                if localized and localized.description
                else decl.description
            )
            # A name is unique among top-level locations, and a hand-made one
            # may hold this name: refuse clearly instead of failing on the index.
            await check_name_unique_async(db, organization_id, name)
            db.add(
                StorageLocation(
                    name=name,
                    description=description,
                    behavior_mode=decl.behavior_mode,
                    context_tag=decl.context_tag,
                    usage='internal',
                    organization_id=organization_id,
                    created_by=user.id,
                    # The name as written, not the declaration's English, which
                    # would make every translated row look renamed by the user.
                    settings=(
                        {'seed': {'code': decl.code, 'name': name}}
                        if decl.code
                        else None
                    ),
                )
            )
            # Two enables may still race past the check above; the savepoint
            # settles them.
            await flush_under_the_name_rule(db, name)

    async def _align_seeded_name(
        self, organization_id: Any, decl: Any, lang: str, db: AsyncSession
    ) -> None:
        """Bring a seeded row nobody has renamed into *lang*.

        A name that differs from the seed handle is the user's and stays, as
        does one whose new name a place beside it holds. The handle then
        records the new name.
        """
        from sqlalchemy import select

        from app.models.storage_location import StorageLocation

        localized = decl.translations.get(lang)
        if not decl.code or localized is None or localized.name == decl.name:
            return

        rows = (
            (
                await db.execute(
                    select(StorageLocation).where(
                        StorageLocation.organization_id == organization_id,
                        StorageLocation.context_tag == decl.context_tag,
                    )
                )
            )
            .scalars()
            .all()
        )
        from app.services.storage._names import (
            flush_under_the_name_rule,
            free_to_take_async,
        )

        for row in rows:
            seed = (row.settings or {}).get('seed') or {}
            if seed.get('code') != decl.code or seed.get('name') != row.name:
                continue
            if not await free_to_take_async(db, row, localized.name):
                continue
            row.name = localized.name
            if localized.description and row.description == decl.description:
                row.description = localized.description
            # A new dict: SQLAlchemy does not see a JSON column mutated in place.
            row.settings = {
                **(row.settings or {}),
                'seed': {**seed, 'name': localized.name},
            }
            db.add(row)
            await flush_under_the_name_rule(db, localized.name)

    def on_enable(
        self, organization_id: UUID, context: ModuleContext
    ) -> Awaitable[None] | None:
        """Hook called when the module is enabled for an organization.

        Every enable path (onboarding, profile switch, App Store toggle, demo
        seed) runs it after ``system_on_enable``. It may return an awaitable.
        """

    def on_disable(
        self, organization_id: UUID, context: ModuleContext
    ) -> Awaitable[None] | None:
        """Hook called when the module is disabled for an organization.

        It may return an awaitable.
        """

    async def enable_preview(
        self, organization_id: UUID, db: AsyncSession
    ) -> int | None:
        """How many saved things start acting the moment this is switched on.

        Switching a module off keeps its data, so switching it on can restart
        endpoints or keys nobody remembers; the store says the number and asks
        first. ``None`` or zero asks nothing.
        """

    def get_settings_schema(self) -> dict[str, object] | None:
        """Return a JSON Schema describing module-level configurable settings.

        A field may carry ``title_key``/``description_key`` (full i18n keys, e.g.
        ``'recipes:settings.jinaApiKey'``), preferred in user-visible modules;
        the frontend falls back to the ``title``/``description`` literals.
        """
        return None

    def check_settings(self, settings: dict[str, Any]) -> None:
        """Check, and clean in place, the settings as they would stand after a
        write, defaults filled.

        For rules between two values, which the schema cannot check; a refusal
        raises ``ServiceRejectionError``. It may also reduce a value to the form
        its reader matches, such as a pasted address to its host.
        """

    def get_default_settings(self) -> dict[str, object]:
        return {}

    def get_secret_columns(self) -> list[Any]:
        """Columns of this module's own tables that hold secrets it sealed.

        List every mapped attribute (``[MyModel.token]``) written through
        ``core_api.secrets.encrypt_for_module``. ``manage.py secrets reencrypt``
        rewrites them under the current key; one left out stops opening once
        the previous key is dropped. ``format: secret`` fields of
        :meth:`get_settings_schema` need no entry.
        """
        return []

    async def system_on_disable(self, organization_id: UUID, db: AsyncSession) -> None:
        """Archive the organization's categories that came from this module."""
        from app.models.category import Category

        await db.execute(
            update(Category)
            .where(
                Category.organization_id == organization_id,
                Category.module_name == self.metadata.name,
            )
            .values({'is_active': False})
        )
        await db.flush()
