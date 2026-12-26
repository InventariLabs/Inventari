"""
Product profiles: the modules, seed bundle and look a new organization starts
with. Static definitions, no database table.
"""

from __future__ import annotations

from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core._module_declarations import LocalizedText

# The Launcher groups module cards by these.
LauncherCategory = Literal[
    'core',
    'business',
    'analytics',
    'integrations',
    'system',
]


#: Seed handle of a profile's default quarantine shelf, where a receipt line
#: coded DAMAGE or QUALITY_HOLD that carries no batch of its own is booked.
#:
#: Onboarding names a location seeded under this code as the document profile's
#: ``quarantine_location_id``. With none named, such a receipt is refused only at
#: completion, in front of a member who may not open the document settings.
QUARANTINE_LOCATION_CODE = 'QUARANTINE'


class ProfileStorageLocation(BaseModel):
    """A starting location a product profile seeds for a new organization.

    Modules declare theirs in ``StorageLocationDeclaration``.
    """

    #: Must be a type the profile's seed bundle brings, or the seed logs and
    #: skips the location.
    type_code: str
    #: English name written to the database.
    name: str
    #: Earlier English names of this location. A row with no seed handle that
    #: bears one is this location, so a rename here seeds no second one.
    former_names: list[str] = []
    #: Stable handle recorded in the row's ``settings['seed']``; it tells an
    #: untouched row from one the user renamed.
    code: str | None = None
    #: The name per language code. A location's name is editable data, so it is
    #: written once, in the language the seed runs in, else ``name``.
    translations: dict[str, LocalizedText] = {}


#: Where a first product goes when nothing else is there. ``clean_core`` declares
#: it, and the seed adds it for any organization left without an ordinary
#: location (internal, owned by no module, not the quarantine shelf). Stands on
#: ``SHELF``, which the base seed brings to every profile.
MAIN_STORAGE_LOCATION = ProfileStorageLocation(
    name='Main Storage',
    type_code='SHELF',
    code='MAIN_STORAGE',
    translations={
        'en': LocalizedText(name='Main Storage'),
        'pl': LocalizedText(name='Magazyn główny'),
        'de': LocalizedText(name='Hauptlager'),
        'fr': LocalizedText(name='Stockage principal'),
        'es': LocalizedText(name='Almacén principal'),
        'pt': LocalizedText(name='Armazém principal'),
    },
)


class ProductProfile(BaseModel):
    """What an organization that picks this profile starts with."""

    id: str  # stable identifier, e.g. 'food_home'
    name: str  # display name, e.g. 'Food & Home'
    description: str
    default_modules: list[str]  # modules enabled by default for new orgs
    seed_profile: str  # maps to app.seed_profiles.* function name
    theme_id: str | None = None  # optional theme override (future use)
    icon: str | None = None
    # Per-module settings applied during onboarding, {module: {key: value}}. An
    # entry that fails the module's settings schema is skipped, and the module
    # is enabled with its defaults.
    module_config: dict[str, dict[str, Any]] = Field(default_factory=dict)
    # Document profile preset (``app.modules.warehouse.document_profile_service.
    # PRESETS``) applied after the warehouse module is enabled. It sets
    # ``value_tracking_enabled`` and the like, which live on the document profile
    # and are out of ``module_config``'s reach. None keeps the 'Simple' profile.
    document_preset: str | None = None
    # Launcher section per module. An override: a module absent from the map
    # keeps its own ``launcher.category``, else 'business' (frontend
    # ``resolveProfileCategory``), so an empty map does not mean a flat list.
    launcher_categories: dict[str, LauncherCategory] = Field(default_factory=dict)
    # `theme` maps CSS variable names to RGB triplets (`--color-accent-500` ->
    # "16 185 129") and is applied after module themes, so the profile wins.
    # `branding` carries the i18n key of the subtitle beside the wordmark
    # ({"subtitle_key": "profiles.food_home.subtitle"}).
    theme: dict[str, str] | None = None
    branding: dict[str, str] | None = None
    # Empty means the profile seeds none; its modules may seed their own through
    # ``system_on_enable``.
    default_locations: list[ProfileStorageLocation] = Field(default_factory=list)
    # What the second onboarding step offers on top of `default_modules`: a
    # shortlist, not an index of the store. Empty means the profile has no
    # second step.
    #
    # Whatever an offered module requires must be in one of these two lists or
    # always on: ticking it ticks the rest, and setup refuses a name outside
    # the offer.
    suggested_modules: list[str] = Field(default_factory=list)
    # How a location's code is made when its warehouse names no template
    # (``services/storage/_codes.py``): along the location tree (``A-02-01``),
    # or random (``LOC-7KQ2``) for a home with no aisles to number. Kept off the
    # profile list the API serves: the screens read the result, not the rule.
    location_codes: Literal['tree', 'random'] = Field('tree', exclude=True)


# An organization that has not picked a profile is read as this one.
DEFAULT_PROFILE_ID = 'clean_core'


PRODUCT_PROFILES: dict[str, ProductProfile] = {
    'food_home': ProductProfile(
        id='food_home',
        name='Food & Home',
        description='Track food inventory, cold storage, and shelves. Includes recipes and shopping lists.',
        default_modules=[
            'core',
            'items',
            'locations',
            'categories',
            'shopping_lists',
            'recipes',
            'stock_takes',
            'nutrition',
            'vision',
            'stats',
        ],
        seed_profile='food_home',
        icon='ShoppingBasket',
        location_codes='random',
        # Empty on purpose: someone who came to know what is in the fridge gets
        # a working application without being asked about modules. The rest is
        # in the module store.
        suggested_modules=[],
        # The cost of each recipe helps plan a weekly budget.
        module_config={
            'recipes': {
                'enable_cost_calculation': True,
            },
            # Rotation, forecasts and purchase patterns need months of history a
            # pantry does not have, and it keeps no cost ledger to value stock
            # from. The overview tab stays: it answers "what expires soon".
            'stats': {
                'enable_analytics': False,
                'show_inventory_value': False,
            },
        },
        launcher_categories={
            'core': 'system',
            'items': 'business',
            'locations': 'business',
            'categories': 'business',
            'shopping_lists': 'business',
            'recipes': 'business',
            'stock_takes': 'business',
            'nutrition': 'business',
            'vision': 'integrations',
            'stats': 'analytics',
        },
        # Emerald, equal to the default accent but declared so the two can
        # differ. The primary ramp mirrors accent because `primary-*` is the
        # dominant action colour. Ramps are tuned for light mode; `--primary`
        # and `--ring` in index.css follow, being aliases of these variables.
        theme={
            '--color-accent-50': '236 253 245',
            '--color-accent-100': '209 250 229',
            '--color-accent-200': '167 243 208',
            '--color-accent-300': '110 231 183',
            '--color-accent-400': '52 211 153',
            '--color-accent-500': '16 185 129',
            '--color-accent-600': '5 150 105',
            '--color-accent-700': '4 120 87',
            '--color-accent-800': '6 95 70',
            '--color-accent-900': '6 78 59',
            '--color-primary-50': '236 253 245',
            '--color-primary-100': '209 250 229',
            '--color-primary-200': '167 243 208',
            '--color-primary-300': '110 231 183',
            '--color-primary-400': '52 211 153',
            '--color-primary-500': '16 185 129',
            '--color-primary-600': '5 150 105',
            '--color-primary-700': '4 120 87',
            '--color-primary-800': '6 95 70',
            '--color-primary-900': '6 78 59',
            '--color-primary-950': '2 44 34',
        },
        branding={'subtitle_key': 'profiles.food_home.subtitle'},
        # This profile's seed brings the storage types these stand on.
        default_locations=[
            ProfileStorageLocation(
                name='Fridge',
                former_names=['Cold Storage'],
                type_code='FRIDGE',
                code='COLD_STORAGE',
                translations={
                    'en': LocalizedText(name='Fridge'),
                    'pl': LocalizedText(name='Lodówka'),
                    'de': LocalizedText(name='Kühlschrank'),
                    'fr': LocalizedText(name='Réfrigérateur'),
                    'es': LocalizedText(name='Nevera'),
                    'pt': LocalizedText(name='Geladeira'),
                },
            ),
            ProfileStorageLocation(
                name='Shelf A',
                type_code='PANTRY',
                code='SHELF_A',
                translations={
                    'en': LocalizedText(name='Shelf A'),
                    'pl': LocalizedText(name='Półka A'),
                    'de': LocalizedText(name='Regal A'),
                    'fr': LocalizedText(name='Étagère A'),
                    'es': LocalizedText(name='Estantería A'),
                    'pt': LocalizedText(name='Prateleira A'),
                },
            ),
            ProfileStorageLocation(
                name='Freezer',
                former_names=['Cold Room'],
                type_code='FREEZER',
                code='COLD_ROOM',
                translations={
                    'en': LocalizedText(name='Freezer'),
                    'pl': LocalizedText(name='Zamrażalnia'),
                    'de': LocalizedText(name='Tiefkühllager'),
                    'fr': LocalizedText(name='Chambre froide'),
                    'es': LocalizedText(name='Cámara fría'),
                    'pt': LocalizedText(name='Câmara fria'),
                },
            ),
        ],
    ),
    'equipment_wms': ProductProfile(
        id='equipment_wms',
        name='Equipment & Warehouse',
        description='Track IT assets and equipment with warehouse procurement — purchase orders, receiving, check-out/in, maintenance logs, and warranty alerts.',
        default_modules=[
            'core',
            'items',
            'locations',
            'categories',
            'stock_takes',
            'equipment',
            'warehouse',
            'partners',
            'purchase_orders',
            'approvals',
            'stats',
        ],
        seed_profile='equipment_wms',
        icon='Monitor',
        # Selling first: goods received and issued are mostly goods somebody
        # orders. Maker is for a warehouse that assembles anything.
        suggested_modules=[
            'sales',
            'order_link',
            'maker',
            'vision',
            'api_keys',
            'webhooks',
        ],
        document_preset='Full Value',
        # IT procurement is slow, so warn earlier than the module defaults.
        module_config={
            'equipment': {
                'warranty_warning_days': 60,
                'maintenance_warning_days': 14,
            },
            # Named rather than inherited: a warehouse with procurement history
            # is who the analytics tab and the inventory value are for.
            'stats': {
                'enable_analytics': True,
                'show_inventory_value': True,
            },
        },
        launcher_categories={
            'core': 'system',
            'items': 'business',
            'locations': 'business',
            'categories': 'business',
            'stock_takes': 'business',
            'equipment': 'business',
            # Beside Inventory in the first section, which leads the launcher.
            'warehouse': 'core',
            'partners': 'business',
            'purchase_orders': 'business',
            'approvals': 'business',
            'stats': 'analytics',
        },
        # Teal, the application's own primary ramp, with accent mirroring it;
        # see the food_home palette above.
        theme={
            '--color-accent-50': '240 253 250',
            '--color-accent-100': '204 251 241',
            '--color-accent-200': '153 246 228',
            '--color-accent-300': '94 234 212',
            '--color-accent-400': '45 212 191',
            '--color-accent-500': '20 184 166',
            '--color-accent-600': '13 148 136',
            '--color-accent-700': '15 118 110',
            '--color-accent-800': '17 94 89',
            '--color-accent-900': '19 78 74',
            '--color-primary-50': '240 253 250',
            '--color-primary-100': '204 251 241',
            '--color-primary-200': '153 246 228',
            '--color-primary-300': '94 234 212',
            '--color-primary-400': '45 212 191',
            '--color-primary-500': '20 184 166',
            '--color-primary-600': '13 148 136',
            '--color-primary-700': '15 118 110',
            '--color-primary-800': '17 94 89',
            '--color-primary-900': '19 78 74',
            '--color-primary-950': '4 47 46',
        },
        branding={'subtitle_key': 'profiles.equipment_wms.subtitle'},
        # Only the quarantine shelf (see ``QUARANTINE_LOCATION_CODE``): the
        # equipment module seeds Main Warehouse through ``system_on_enable``.
        default_locations=[
            ProfileStorageLocation(
                name='Quarantine',
                type_code='STORAGE_ROOM',
                code=QUARANTINE_LOCATION_CODE,
                translations={
                    'en': LocalizedText(name='Quarantine'),
                    'pl': LocalizedText(name='Kwarantanna'),
                    'de': LocalizedText(name='Quarantäne'),
                    'fr': LocalizedText(name='Quarantaine'),
                    'es': LocalizedText(name='Cuarentena'),
                    'pt': LocalizedText(name='Quarentena'),
                },
            ),
        ],
    ),
    'clean_core': ProductProfile(
        id='clean_core',
        # Shown as 'Custom' because "Core" is our architecture word; the id is a
        # database value and a seeder name (docs/MODULE_NAMES.md, "Workspace
        # mode names"). Name and description are only a fallback: the visible
        # label is `profiles.clean_core.*` in the frontend common namespace.
        name='Custom',
        # Must not promise a start from scratch: switching to this mode keeps
        # every manually enabled module and removes no data
        # (`profile_switch_planner`).
        description='No industry preset — a neutral base you shape yourself.',
        default_modules=[
            'core',
            'items',
            'locations',
            'categories',
            'stock_takes',
        ],
        seed_profile='clean_core',
        icon='Box',
        # The capabilities no preset enables; a shortcut to the store.
        suggested_modules=['warehouse', 'maker', 'api_keys', 'webhooks'],
        # Empty on purpose, like the absent `module_config`: this mode has no
        # opinion about a domain, so modules keep their own section and defaults.
        launcher_categories={},
        # Tailwind's amber ramp, so the mode does not look like `food_home`. The
        # filled Button paints `primary-700`, and amber-700 measures 5.0:1
        # against white; the lighter step falls short. Amber also means a
        # warning elsewhere, but those use literal `amber-*` utilities, which a
        # profile theme does not repaint. See docs/MODULE_NAMES.md.
        theme={
            '--color-accent-50': '255 251 235',
            '--color-accent-100': '254 243 199',
            '--color-accent-200': '253 230 138',
            '--color-accent-300': '252 211 77',
            '--color-accent-400': '251 191 36',
            '--color-accent-500': '245 158 11',
            '--color-accent-600': '217 119 6',
            '--color-accent-700': '180 83 9',
            '--color-accent-800': '146 64 14',
            '--color-accent-900': '120 53 15',
            '--color-primary-50': '255 251 235',
            '--color-primary-100': '254 243 199',
            '--color-primary-200': '253 230 138',
            '--color-primary-300': '252 211 77',
            '--color-primary-400': '251 191 36',
            '--color-primary-500': '245 158 11',
            '--color-primary-600': '217 119 6',
            '--color-primary-700': '180 83 9',
            '--color-primary-800': '146 64 14',
            '--color-primary-900': '120 53 15',
            '--color-primary-950': '69 26 3',
        },
        # `branding` stays None on purpose: a mode with no domain has no
        # subtitle to append to the wordmark.
        # One neutral location, enough to put the first item somewhere.
        default_locations=[MAIN_STORAGE_LOCATION],
    ),
}


def get_profile(profile_id: str) -> ProductProfile | None:
    """Return a profile by ID, or None if not found."""
    return PRODUCT_PROFILES.get(profile_id)


def get_all_profiles() -> list[ProductProfile]:
    """Return all profiles in display order."""
    return list(PRODUCT_PROFILES.values())


def apply_profile_seed(
    profile_or_id: ProductProfile | str,
    db: Session,
    *,
    organization_id: UUID,
    insert_only: bool = False,
    commit: bool = True,
) -> None:
    """Apply the seed bundle of a profile, given as an object or an ID.

    Args:
        organization_id: Owner of the seeded rows. Required: a row with
            ``organization_id IS NULL`` is read by every organization on the
            installation (AGENTS.md §4).
        insert_only: Leave existing rows untouched (profile switching uses it
            to keep the user's changes).
        commit: Commit at the end. False keeps the seed in the caller's
            transaction.
    """
    import importlib

    if isinstance(profile_or_id, ProductProfile):
        profile: ProductProfile = profile_or_id
    else:
        fetched = get_profile(profile_or_id)
        if fetched is None:
            raise RuntimeError(f"Unknown profile: '{profile_or_id}'")
        profile = fetched

    module = importlib.import_module(f'app.seed_profiles.{profile.seed_profile}')
    seed_fn_name = f'seed_{profile.seed_profile}'
    seed_fn = getattr(module, seed_fn_name)
    seed_fn(
        db,
        organization_id=organization_id,
        insert_only=insert_only,
        commit=commit,
    )
