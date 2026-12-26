import importlib
from collections.abc import Collection
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from sqlalchemy import select

from app.core.logging import get_logger
from app.core.module_manifest_schema import PermissionDef
from app.core.module_safety import (
    REPO_SHIPPED_MODULES,
    TRUSTED_SHIPPED_MODULES,
    reserved_module_names,
    reserved_name_reason,
)
from app.core.module_validator import (
    RejectedModule,
    _find_safety_violations,
    _validate_manifest,
)
from app.core.modules import BaseModule

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

logger = get_logger(__name__)

#: Where the repository's own module directories live. A discovered directory
#: keeps a reserved name only when it is this path's own ``<name>``, never a
#: same-named directory somewhere else.
REPO_MODULES_ROOT = Path(__file__).parent.parent / 'modules'

#: The startup steps, in the order a module meets them. A module that fails one
#: is degraded, and the step names the part that did not start.
DegradedPart = Literal['routes', 'contributions', 'startup', 'ready']
DEGRADED_PARTS: tuple[DegradedPart, ...] = (
    'routes',
    'contributions',
    'startup',
    'ready',
)


class ModuleRegistry:
    """Central registry for all system modules."""

    def __init__(self) -> None:
        self._modules: dict[str, BaseModule] = {}
        self._rejected_modules: dict[str, RejectedModule] = {}
        self._safety_warnings: dict[str, list[str]] = {}
        self._custom_permissions: dict[str, list[PermissionDef]] = {}
        self._degraded_modules: set[str] = set()
        self._degraded_parts: dict[str, set[DegradedPart]] = {}

    def _reject(self, module_name: str, reason: str) -> None:
        self._rejected_modules[module_name] = RejectedModule(
            module_name=module_name,
            reason=reason,
        )
        # Permissions are registered before the scan and the import, so a later
        # refusal takes them back: the roles editor, the API key dialog and the
        # built-in role defaults read them from here.
        self._custom_permissions.pop(module_name, None)
        logger.error('Rejected module %s: %s', module_name, reason)

    def _reserved_name_refusal(
        self, module_dir: Path, reserved: Collection[str]
    ) -> str | None:
        """Why *module_dir* may not take its name, or ``None``.

        The only gate a hand-placed directory meets, since it bypasses the
        installer. A name the repository uses would attach the module to a
        shipped module's identity or to core routes, whose routers register
        first and hide the module's paths. Only the directory at the
        repository's own path keeps such a name.
        """
        if module_dir.name not in reserved:
            return None
        repo_dir = REPO_MODULES_ROOT / module_dir.name
        if repo_dir.exists() and repo_dir.resolve() == module_dir.resolve():
            return None
        reason = reserved_name_reason(module_dir.name) or (
            'the core mounts its own API routes under it'
        )
        return f'name {module_dir.name!r} is reserved: {reason}'

    @staticmethod
    def _strip_borrowed_author(module_dir: Path, instance: BaseModule) -> None:
        """Drop a community module's claim to the first-party author name.

        The author comes from the package's own module.yaml, so an unshipped
        module may claim the core team. Any other author name stays.
        """
        if module_dir.name in REPO_SHIPPED_MODULES:
            return
        if (instance.metadata.author or '').strip().lower() != 'core team':
            return
        logger.warning(
            'Module %s claims the core team as its author; the registry is '
            'the only issuer of that name, so the claim is stripped.',
            module_dir.name,
        )
        instance.metadata.author = None

    def discover_modules(  # noqa: C901 - existing complexity
        self,
        base_path: Path | None = None,
        extra_reserved_names: Collection[str] = (),
    ) -> None:
        if base_path is None:
            base_path = REPO_MODULES_ROOT

        if not base_path.exists():
            base_path.mkdir(parents=True, exist_ok=True)
            return

        logger.info('Discovering modules in %s...', base_path)
        reserved = reserved_module_names(extra_reserved_names)
        # sorted(): iterdir() order depends on the filesystem, and discovery
        # order decides router registration and so the order of OpenAPI `paths`:
        # unsorted, the generated API types would differ per machine.
        for module_dir in sorted(base_path.iterdir()):
            if not module_dir.is_dir() or module_dir.name.startswith('_'):
                continue

            refusal = self._reserved_name_refusal(module_dir, reserved)
            if refusal is not None:
                self._reject(module_dir.name, refusal)
                continue

            # The same refusals `module validate`, `install` and `upgrade` make
            # (module_validator.manifest_refusal).
            manifest = _validate_manifest(module_dir, self._reject)
            if manifest is None:
                continue

            # The manifest is the only declaration of these permissions: without
            # this the role UI cannot offer them, and require_permission() would
            # guard a key nobody can grant. Core keys are excluded; the system
            # section publishes those.
            if manifest.defined_permissions:
                self.register_permission_defs(
                    manifest.name, list(manifest.defined_permissions)
                )

            declared_caps = [str(c) for c in manifest.capabilities]
            violations = _find_safety_violations(module_dir, declared_caps)
            # First-party trust only for shipped directories: a dropped one may
            # wear a core feature name that has no directory
            # (module_safety.TRUSTED_SHIPPED_MODULES).
            is_core = module_dir.name in TRUSTED_SHIPPED_MODULES

            if violations:
                for violation in violations:
                    logger.error(
                        f'🚨 Module {module_dir.name} has safety AST violations: {violation}'
                    )
                self._safety_warnings.setdefault(module_dir.name, []).extend(violations)

                self._reject(module_dir.name, '; '.join(violations))
                continue

            try:
                module_path = f'app.modules.{module_dir.name}'
                logger.info('Attempting to import %s', module_path)
                module_pkg = importlib.import_module(module_path)

                found = False
                for attr_name in dir(module_pkg):
                    attr = getattr(module_pkg, attr_name)
                    instance = None

                    if (
                        isinstance(attr, type)
                        and issubclass(attr, BaseModule)
                        and attr is not BaseModule
                    ):
                        instance = attr()
                    elif isinstance(attr, BaseModule):
                        instance = attr

                    if instance is not None:
                        if is_core:
                            instance.metadata.is_trusted = True
                            # Trusted modules get the core team's signature. A
                            # community module without an author stays unsigned.
                            instance.metadata.author = (
                                instance.metadata.author or 'Core Team'
                            )
                        else:
                            self._strip_borrowed_author(module_dir, instance)

                        if instance.metadata.name != manifest.name:
                            self._reject(
                                module_dir.name,
                                'Module metadata.name mismatch with manifest name',
                            )
                            found = True
                            break

                        if instance.metadata.version is None:
                            instance.metadata.version = manifest.version
                        elif instance.metadata.version != manifest.version:
                            self._reject(
                                module_dir.name,
                                'Module metadata.version mismatch with manifest version',
                            )
                            found = True
                            break

                        # The manifest wins: metadata a BaseModule subclass
                        # builds in code does not carry its capabilities.
                        instance.metadata.capabilities = declared_caps

                        # The manifest wins here too. A code-built module carries
                        # the default 'community', indistinguishable from a
                        # choice, so a mismatch cannot be rejected as for version.
                        instance.metadata.module_type = manifest.module_type

                        self.register(instance)
                        found = True

                        from app.i18n.service import load_module_translations

                        i18n_path = module_dir / 'i18n'
                        if i18n_path.exists():
                            load_module_translations(instance.metadata.name, i18n_path)
                        break

                if not found:
                    self._reject(
                        module_dir.name, 'No BaseModule subclass or instance found'
                    )
            except Exception as e:  # noqa: BLE001 — module discovery must continue past broken modules
                self._reject(module_dir.name, f'Import failed: {e}')

        self._validate_dependencies()

    def _validate_dependencies(self) -> None:
        """Reject modules whose ``requires`` are not registered.

        Repeated until nothing changes, so a rejection cascades to the modules
        that depend on the rejected one.

        ``optional_requires`` is checked once afterwards: a name neither
        registered nor always-on is a typo and rejects the module, without
        cascading. A companion merely switched off for an organization passes;
        enablement is not checked here.
        """
        from app.core.module_safety import (
            ALWAYS_ON_MODULES,
            VIRTUAL_TOGGLEABLE_MODULES,
        )

        # The raw set, not ``is_always_on``: modules are still being discovered,
        # and a name here only skips the "must be registered" check, granting
        # nothing. A virtual module has no registration either, and is switched
        # on per organization.
        while True:
            changed = False
            registered = set(self._modules.keys())
            for name in list(self._modules.keys()):
                module = self._modules[name]
                for req in module.metadata.requires:
                    if req in ALWAYS_ON_MODULES | VIRTUAL_TOGGLEABLE_MODULES:
                        continue
                    if req not in registered:
                        reason = f'Missing required module or dependency failed: {req}'
                        self._reject(name, reason)
                        del self._modules[name]
                        changed = True
                        break
            if not changed:
                break

        registered = set(self._modules.keys())
        for name, module in list(self._modules.items()):
            for opt in module.metadata.optional_requires:
                if opt in ALWAYS_ON_MODULES:
                    continue
                if opt not in registered:
                    self._reject(name, f'Unknown optional dependency: {opt}')
                    del self._modules[name]
                    break

    def register(self, module: BaseModule) -> None:
        metadata = module.metadata
        if metadata.name in self._modules:
            return

        self._modules[metadata.name] = module
        logger.info(
            f'✅ Registered module: {metadata.display_name} v{metadata.version}'
        )

    def get(self, name: str) -> BaseModule | None:
        return self._modules.get(name)

    def get_all(self) -> list[BaseModule]:
        return list(self._modules.values())

    def get_rejected_modules(self) -> list[RejectedModule]:
        """Returns modules rejected by strict loader checks."""
        return list(self._rejected_modules.values())

    def get_safety_warnings(self, module_name: str) -> list[str]:
        """Returns safety warnings for a module found during discovery."""
        return self._safety_warnings.get(module_name, [])

    def mark_degraded(self, module_name: str, part: DegradedPart | None = None) -> None:
        """Mark a module as registered but partially failed during startup.

        Its routes, contributions or startup state may be missing; shown via
        ``GET /modules/available``. ``part`` names the step that failed; leave
        it out when unknown rather than guess.
        """
        self._degraded_modules.add(module_name)
        if part is not None:
            self._degraded_parts.setdefault(module_name, set()).add(part)

    def is_degraded(self, module_name: str) -> bool:
        return module_name in self._degraded_modules

    def get_degraded_parts(self, module_name: str) -> list[DegradedPart]:
        """The steps that failed for *module_name*, in the order it meets them."""
        failed = self._degraded_parts.get(module_name, set())
        return [part for part in DEGRADED_PARTS if part in failed]

    def register_permission_defs(
        self, module_name: str, permissions: list[PermissionDef]
    ) -> None:
        """Register a module's permission definitions (called at discovery)."""
        self._custom_permissions[module_name] = list(permissions)

    def get_default_permissions_for_role(self, role_name: str) -> list[str]:
        """Module permission keys a manifest hands to *role_name* by default.

        ``grant_default_permissions`` writes these onto a matching role row when
        a module is enabled. This serves a member with no role row, whose
        permissions come from the legacy ``User.role`` string: without it,
        enforcing a module permission would lock them out.
        """
        return [
            p.key
            for perms in self._custom_permissions.values()
            for p in perms
            if role_name in p.default_roles
        ]

    def get_all_permissions(self) -> list[str]:
        """Return all known permission keys: system-level + module-registered."""
        from app.core.contracts import SystemPermission

        system_perms = [p.value for p in SystemPermission]
        module_perms = [
            p.key for perms in self._custom_permissions.values() for p in perms
        ]
        return list(dict.fromkeys(system_perms + module_perms))

    def get_permissions_catalog(
        self, enabled_modules: Collection[str] | None = None
    ) -> dict[str, object]:
        """The permission catalog the roles admin UI renders.

        ``enabled_modules`` limits the module sections to those an organization
        has switched on, so the matrix offers nothing that cannot apply;
        ``None`` returns everything. System permissions are always listed.
        """
        from app.core.contracts import SystemPermission

        system: list[dict[str, object]] = [
            {
                'key': p.value,
                'label_key': f'permissions:system.{p.name.lower()}',
                # So the roles editor can say what every tick does.
                'description_key': f'permissions:system.{p.name.lower()}Desc',
                'default_roles': [],
            }
            for p in SystemPermission
        ]

        modules: list[dict[str, object]] = [
            {
                'module': name,
                # The manifest's name, for a screen without a translation of its
                # own for this module (a scaffold, a community module).
                'display_name': (
                    self._modules[name].metadata.display_name
                    if name in self._modules
                    else None
                ),
                # A role granting this module needs the reads of these too, as
                # its screens list their records; the editor says so before the
                # role is saved.
                'requires': (
                    list(self._modules[name].metadata.requires)
                    if name in self._modules
                    else []
                ),
                'permissions': [p.model_dump() for p in perms],
            }
            for name, perms in sorted(self._custom_permissions.items())
            if perms and (enabled_modules is None or name in enabled_modules)
        ]

        return {'system': system, 'modules': modules}

    async def check_module_version_async(
        self, module: BaseModule, db: 'AsyncSession'
    ) -> None:
        """Run a module's install or upgrade hooks when its version is new here.

        Flushes; the caller commits.
        """
        from sqlalchemy.exc import IntegrityError

        from app.core.context import ModuleContext
        from app.core.events import event_bus
        from app.core.module_identity import module_scope
        from app.models.module_installation import ModuleInstallation

        record = (
            await db.scalars(
                select(ModuleInstallation).where(
                    ModuleInstallation.module_name == module.metadata.name
                )
            )
        ).first()
        # db lets a hook run context.migrate_settings over the boot session.
        context = ModuleContext(event_bus=event_bus, db=db)

        if record is None:
            # Claim first, then run the hook: the unique index on module_name
            # lets one of the workers booting together through. Claim and hook
            # share a savepoint, so a failing hook drops the claim and the next
            # boot tries again.
            try:
                async with db.begin_nested():
                    db.add(
                        ModuleInstallation(
                            module_name=module.metadata.name,
                            installed_version=module.metadata.version,
                        )
                    )
                    await db.flush()
                    with module_scope(module.metadata.name):
                        await module.run_install_async(context)
            except IntegrityError:
                logger.info(
                    f'[ModuleRegistry] Module {module.metadata.name} already '
                    f'registered by another worker — skipping duplicate insert.'
                )
                return
            logger.info(
                f'[ModuleRegistry] Installed module: {module.metadata.name} '
                f'v{module.metadata.version}'
            )
        elif record.installed_version != module.metadata.version:
            # Every worker booting after an upgrade gets here. The row lock and
            # the re-read under it leave the hook to one of them; the others
            # find the new version written.
            locked = (
                await db.scalars(
                    select(ModuleInstallation)
                    .where(ModuleInstallation.id == record.id)
                    .with_for_update()
                    # Otherwise the identity map returns the version read
                    # before the lock, and every worker runs the hook.
                    .execution_options(populate_existing=True)
                )
            ).first()
            if locked is None or locked.installed_version == module.metadata.version:
                return
            old_version = locked.installed_version
            with module_scope(module.metadata.name):
                module.on_upgrade(old_version, context)
                await module.on_upgrade_async(old_version, context)
            locked.installed_version = module.metadata.version or ''
            await db.flush()
            logger.info(
                f'[ModuleRegistry] Upgraded module: {module.metadata.name} '
                f'{old_version} → {module.metadata.version}'
            )


module_registry = ModuleRegistry()
