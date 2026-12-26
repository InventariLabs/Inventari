"""The safety policy for modules: trust lists, reserved names, import rules.

Shared by the runtime loader and the CLI.
"""

from collections.abc import Collection
from typing import TYPE_CHECKING, Any

from app.config import settings

if TYPE_CHECKING:
    from app.core.modules import BaseModule

TRUSTED_CORE_MODULES = {
    'core',
    'items',
    'locations',
    'categories',
    'shopping_lists',
    'stock_takes',
    'announcements',
    'printing',
    'webhooks',
    'api_keys',
    'recipes',
    'warehouse',
    'purchase_orders',
    'stats',
}

#: Every module directory this repository ships, pinned to the tree in both
#: directions by ``tests/unit/test_module_shipped_lists.py``. The module store
#: keeps a manifest's ``module_type`` only for these names, so a forgotten one
#: reads as community. A name WITHOUT a directory is dangerous: a directory
#: somebody drops under ``app/modules/`` with it would pass for the
#: repository's own work.
REPO_SHIPPED_MODULES = {
    'api_keys',
    'approvals',
    'mcp_server',
    'order_link',
    'rentals',
    'sales',
    'warehouse',
    'equipment',
    'example_widgets',
    'maker',
    'nutrition',
    'printing',
    'purchase_orders',
    'recipes',
    'shopping_lists',
    'stats',
    'stock_takes',
    'vision',
    'webhooks',
}

#: The names the registry gives first-party trust when it discovers them, and
#: the set the AST gate reads. TRUSTED_CORE_MODULES also holds feature names
#: without directories, reserved for module creation; a directory with such a
#: name is somebody's drop and must get neither the core team's signature nor
#: access to core imports.
TRUSTED_SHIPPED_MODULES = frozenset(TRUSTED_CORE_MODULES & REPO_SHIPPED_MODULES)

ALWAYS_ON_MODULES = {
    'core',
    'items',
    'locations',
    'categories',
    'stats',
    # Printed stickers point at ``/labels/scan/:code``, a route the frontend
    # registers only for enabled modules: a product profile without printing
    # would ship labels that resolve to a 404. Single-module focus mode keeps
    # that route mounted too.
    'printing',
    # The notification bell and the announcement banner. The frontend gates both
    # on this name, which no backend module registers; it is therefore not in
    # the store, which lists registered backend modules only.
    'announcements',
}

#: The always-on names a DISCOVERED module can wear; see ``is_always_on``.
ALWAYS_ON_SHIPPED_MODULES = frozenset(ALWAYS_ON_MODULES & REPO_SHIPPED_MODULES)


def _registered_module(module_name: str) -> 'BaseModule | None':
    """The registry's entry, read at call time: the registry imports this file."""
    from app.core.module_registry import module_registry

    return module_registry.get(module_name)


def is_withheld(module_name: str) -> bool:
    """Whether *module_name* is a module this instance keeps off.

    That is one whose manifest says ``not_released``, or that requires such a
    module through any chain, unless ``ALLOW_UNRELEASED_MODULES`` is set. It is
    hidden from the module list, refused by every path that switches a module
    on, and read as off whatever an organization stored. Its data stays.
    """
    if settings.ALLOW_UNRELEASED_MODULES:
        return False
    seen: set[str] = set()
    pending = [module_name]
    while pending:
        name = pending.pop()
        if name in seen:
            continue
        seen.add(name)
        registered = _registered_module(name)
        if registered is None:
            continue
        if registered.metadata.not_released:
            return True
        pending.extend(registered.metadata.requires)
    return False


def is_always_on(module_name: str) -> bool:
    """Whether *module_name* is effectively always-on.

    A name in ``ALWAYS_ON_MODULES`` that no loaded module answers to is a
    virtual feature (the inventory core, the banner, the bell) and is on. A
    loaded module is on only when the repository ships a directory of that name:
    a dropped one must not arrive switched on and impossible to turn off.
    A withheld module is never on.
    """
    if module_name not in ALWAYS_ON_MODULES or is_withheld(module_name):
        return False
    if module_name in ALWAYS_ON_SHIPPED_MODULES:
        return True
    return _registered_module(module_name) is None


# Core features exposed in Settings → Modules and in product profiles without a
# manifest or registration. Their data lives in core tables; enabling one only
# adds its name to ``Organization.enabled_modules``.
VIRTUAL_TOGGLEABLE_MODULES = frozenset({'partners'})

#: The namespaces of the core's own translations: the file names under
#: ``frontend/src/i18n/locales/<language>/``. A module's namespace is its name
#: (``frontend/src/i18n/config.ts``), so a module called ``common`` would
#: overwrite the core's. Pinned to the locale tree by
#: ``tests/unit/test_a_module_may_not_take_a_name_the_frontend_owns.py``.
CORE_I18N_NAMESPACES = frozenset(
    {
        'auth',
        'categories',
        'common',
        'items',
        'labels',
        'locations',
        'modules',
        'onboarding',
        'permissions',
        'scan',
    }
)

#: Directories the core keeps where a module's frontend could land (``module
#: install`` copies it to ``frontend/src/modules/<name>/``): every directory
#: directly under ``frontend/src``, and those under ``frontend/src/modules``
#: that are the core's. A module of such a name would write into the core's own
#: directory and replace its screens.
#:
#: Shipped modules and modules installed on this machine are not listed; their
#: names come from ``REPO_SHIPPED_MODULES`` and a tracking entry. Pinned to the
#: tree by ``tests/unit/test_a_module_may_not_take_a_name_the_frontend_owns.py``.
CORE_FRONTEND_DIRECTORIES = frozenset(
    {
        # Every top-level directory under frontend/src.
        '__mocks__',
        'components',
        'config',
        'contexts',
        'hooks',
        'i18n',
        'lib',
        'modules',
        'pages',
        'store',
        'test',
        'types',
        'utils',
        # The directories under frontend/src/modules the core keeps.
        'announcements',
        'inventory',
        'launcher',
        'onboarding',
        'partners',
        'settings',
        'shared',
        'spaces',
    }
)


def _path_segments(path: Any) -> list[str]:
    return [segment for segment in str(path or '').split('/') if segment]


def _collect_url_names(
    routes: Any, own_prefix: list[str], names: set[str], inherited: list[str]
) -> None:
    """Walk a router tree, collecting the first path segment of every route.

    FastAPI may keep an included router as a lazy wrapper (``include_context``
    carries its prefix), while plain routes carry finished ``path`` strings.
    Both are walked, and an absent attribute reads as "nothing here".
    """
    for route in routes:
        context = getattr(route, 'include_context', None)
        if context is not None:
            prefix = _path_segments(getattr(context, 'prefix', ''))
            child = getattr(context, 'included_router', None)
            _collect_url_names(
                getattr(child, 'routes', ()), own_prefix, names, inherited + prefix
            )
            continue
        combined = inherited + _path_segments(getattr(route, 'path', ''))
        if own_prefix and combined[: len(own_prefix)] == own_prefix:
            combined = combined[len(own_prefix) :]
        elif own_prefix and inherited:
            # A nested route whose accumulated prefix does not sit under this
            # router's own: not part of its v1 surface.
            continue
        if combined and '{' not in combined[0]:
            names.add(combined[0].replace('-', '_'))


def core_api_url_names(router: Any) -> frozenset[str]:
    """Module names the core's own v1 routes already occupy.

    Read from the built router, so a new core route reserves its first path
    segment at once. A module mounts at ``/api/v1/<name with underscores as
    dashes>``, so segments are turned back into module names
    (``/location-types`` → ``location_types``); a path parameter is not a name.
    """
    names: set[str] = set()
    own_prefix = _path_segments(getattr(router, 'prefix', ''))
    _collect_url_names(getattr(router, 'routes', ()), own_prefix, names, [])
    return frozenset(names)


def reserved_module_names(
    extra_reserved_names: Collection[str] = (),
) -> frozenset[str]:
    """Names a dropped module directory may not take.

    Every name the repository already answers to with code or files, plus the
    caller's *extra_reserved_names* (``core_api_url_names`` for the mounted
    routes).
    """
    return frozenset(
        TRUSTED_CORE_MODULES
        | VIRTUAL_TOGGLEABLE_MODULES
        | REPO_SHIPPED_MODULES
        | CORE_I18N_NAMESPACES
        | CORE_FRONTEND_DIRECTORIES
        | set(extra_reserved_names)
    )


def reserved_name_reason(name: str) -> str | None:
    """Why *name* is taken, or ``None`` when no list here holds it.

    ``None`` also for a name reserved only by the caller's extras, such as a
    core API route: the caller added it and knows why.
    """
    if name in TRUSTED_CORE_MODULES or name in VIRTUAL_TOGGLEABLE_MODULES:
        return 'the core answers to it with a feature of its own'
    if name in REPO_SHIPPED_MODULES:
        return 'this repository ships a module of that name'
    if name in CORE_I18N_NAMESPACES:
        return 'the core keeps its own translations under that namespace'
    if name in CORE_FRONTEND_DIRECTORIES:
        return 'the core keeps a directory by that name under frontend/src'
    return None


#: The only ``app.`` paths a module outside this repository may import, besides
#: its own package and the declared doors of modules it requires. The first two
#: are pinned by ``contracts_snapshot.json`` and ``core_api_snapshot.json``;
#: ``module_sdk`` covers everything else a module needs to *be* one:
#: registration, lifecycle hooks, interceptors, contributions, exceptions,
#: dependencies, logging, the model base and the pagination envelopes.
#:
#: An allow-list, because under a denylist every core helper that loads would
#: become a contract nobody promised. What the shipped modules reach beyond it
#: is frozen in ``module_import_surface_baseline.txt`` and cannot grow.
MODULE_IMPORT_SURFACE = (
    'app.core.contracts',
    'app.core.public_api',
    'app.core.module_sdk',
)

FORBIDDEN_IMPORT_PREFIXES = (
    'app.models',
    'app.database',
    'app.core.events.event_bus',
    # events.py re-exports the bus from here.
    'app.core._event_bus',
    'subprocess',
    'builtins.eval',
    'builtins.exec',
    'socket',
    'urllib.request',
)

#: Objects an untrusted module may not hold, however it reaches them. Every app
#: module that imports one hands it out through its namespace, the public
#: events facade included, so a path ban is not enough: the scan resolves each
#: ``app.`` name and compares it with these by identity
#: (``module_safety_analysis``).
FORBIDDEN_OBJECTS = (
    # The raw bus; ``core_api.events`` is the module-safe way to it.
    'app.core._event_bus.event_bus',
    # The class: a fresh instance is a second bus without the facade's checks.
    'app.core._event_bus.EventBus',
)

#: Objects only a module this repository ships may hold, compared the same way.
#: The module SDK re-exports Core's declarative base as ``CoreModelBase`` for
#: shipped modules whose tables were once Core's. An outside module declaring
#: tables there would have them proposed as a core migration; it uses
#: ``ModuleModelBase``.
SHIPPED_ONLY_OBJECTS = ('app.database.Base',)

CORE_EXEMPTIONS: dict[str, list[str]] = {
    # Each entry grants an import the scan would refuse without it, never one a
    # module might make later (tests/unit/test_the_scan_names_what_it_bans.py).
    'equipment': [
        'app.models.item',
        # Type-only, under `if TYPE_CHECKING:` in models.py, for the holder and
        # checkout-location relationships; the import surface check refuses
        # either one outside that block. Owner: equipment module maintainers.
        'app.models.partner',
        'app.models.storage_location',
    ],
    'approvals': ['app.models.user'],
    # Batched read of the records' view for the recipe catalog (escape hatch in
    # stock_consumption.py): CoreAPI stock.list_quants_async is per-template.
    'maker': [
        'app.models.stock_quants_from_records',
        # Type-only, under `if TYPE_CHECKING:` in models.py, for the
        # recipe-to-template relationship. Owner: maker module maintainers.
        'app.models.product_template',
    ],
}

FORBIDDEN_CALLS = (
    'eval',
    'exec',
    '__import__',
    'import_module',
)

CAPABILITY_MAP: dict[str, list[str]] = {
    'network': ['requests', 'httpx', 'urllib', 'socket'],
    'filesystem': ['os', 'shutil', 'builtins.open', 'open'],
    'process': ['subprocess', 'sys'],
    'database': ['sqlalchemy', 'sqlmodel'],
}
