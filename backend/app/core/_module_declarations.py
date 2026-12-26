from typing import Any, Literal

from pydantic import BaseModel

from app.core.logging import get_logger
from app.core.module_manifest_schema import ModuleCategory, PermissionDef

logger = get_logger(__name__)

CORE_MODULES: frozenset[str] = frozenset(
    {
        'core',
        'items',
        'locations',
        'categories',
        'shopping_lists',
        'stock_takes',
        'stats',
        'warehouse',
    }
)

ALWAYS_ENABLED_MODULES: frozenset[str] = frozenset(
    {
        'core',
        'items',
        'locations',
        'categories',
    }
)


class CategoryDeclaration(BaseModel):
    """Category declaration in module metadata."""

    code: str
    name: str
    icon: str | None = None
    context_tag: str | None = (
        None  # Neutral context label (e.g. 'cold_storage', 'equipment', 'media')
    )
    field_definitions: list[dict[str, Any]] = []


class LocalizedText(BaseModel):
    """A declared row's name and description in one language."""

    name: str
    description: str | None = None


class StorageTypeDeclaration(BaseModel):
    """Storage type declaration in module metadata."""

    code: str
    name: str
    #: Name and description per language. A type's name is stored data that a
    #: later release may not rewrite, so it is seeded in the language of the
    #: enabling; a language that declares none gets ``name``.
    translations: dict[str, LocalizedText] = {}
    context_schema: list[str]
    behavior_mode: str = 'STOCK'
    icon: str | None = None


class StorageLocationDeclaration(BaseModel):
    """Default storage location declared in module metadata.

    ``BaseModule.system_on_enable`` seeds it per organization on every enable
    path (onboarding, profile switch, App Store toggle), before ``on_enable``.
    """

    name: str
    description: str | None = None
    behavior_mode: str = 'NONE'
    context_tag: str | None = None
    #: Stable handle for the seeded row, e.g. ``SERVER_ROOM``. ``settings['seed']``
    #: records the written name, which tells an untouched row from a renamed one.
    #: The name is stored data, not a translation key, its language chosen once at
    #: seeding.
    code: str | None = None
    #: Name and description per language; the seeder writes the enabling
    #: language's, else ``name``/``description`` above.
    translations: dict[str, LocalizedText] = {}


class ModuleMetadata(BaseModel):
    """Module metadata used for identification and UI display."""

    name: str
    version: str | None = None
    display_name: str
    description: str
    icon: str
    module_type: Literal['core', 'official', 'cloud', 'community'] = 'community'
    category: ModuleCategory = 'other'
    requires: list[str] = []
    #: Never gates enabling: the store hints at a disabled companion on the card.
    optional_requires: list[str] = []
    #: Declared resources (network, filesystem, process, database): information
    #: for the operator, not a security boundary.
    capabilities: list[str] = []
    #: None means unsigned: a community module must not pass for the core team's.
    #: Core modules are labelled by the registry, not by this default.
    author: str | None = None
    license: str | None = None
    homepage: str | None = None
    requires_api_key: bool = False
    is_trusted: bool = False
    is_premium: bool = False
    # Registered and usable, but never offered: see ModuleManifest.is_reference.
    is_reference: bool = False
    # Shipped but not released: see ModuleManifest.not_released.
    not_released: bool = False
    categories: list[CategoryDeclaration] = []
    storage_types: list[StorageTypeDeclaration] = []
    default_storage_locations: list[StorageLocationDeclaration] = []
    consumes_stock_quant: bool = False
    # Permissions the module owns, as the RBAC catalog lists them under it; core
    # keys it merely depends on are filtered out upstream.
    permissions: list[PermissionDef] = []
