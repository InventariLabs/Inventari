from typing import TYPE_CHECKING, Any, cast
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core._module_declarations import LocalizedText
from app.core.logging import get_logger
from app.i18n.service import get_current_lang
from app.models.storage_location import LocationUsage, StorageLocation
from app.models.storage_type import STORAGE_TYPE_ORDER, StorageType
from app.services.storage._names import (
    check_name_unique_async,
    flush_under_the_name_rule,
    free_to_take_async,
)

if TYPE_CHECKING:
    from app.core.product_profiles import ProfileStorageLocation

logger = get_logger(__name__)


async def get_virtual_location_async(
    db: AsyncSession, organization_id: str, usage: LocationUsage
) -> StorageLocation | None:
    return cast(
        StorageLocation | None,
        await db.scalar(
            select(StorageLocation).where(
                StorageLocation.organization_id == organization_id,
                StorageLocation.usage == usage,
            )
        ),
    )


async def ensure_virtual_locations_async(
    db: AsyncSession,
    organization_id: str,
    user_id: str,
    *,
    align_names: bool = True,
) -> None:
    """Make the organization's virtual places that are missing.

    *align_names* also renames untouched places into this request's language,
    for seeding and onboarding; a door that only needs a place to exist passes
    False, as the next reader may use another language.
    """
    system_type = await db.scalar(
        select(StorageType)
        .where(
            StorageType.type_code == 'SYSTEM',
            StorageType.organization_id == organization_id,
        )
        .order_by(*STORAGE_TYPE_ORDER)
        .limit(1)
    )
    if not system_type:
        # Without virtual locations consumption, loss and production have
        # nowhere to be booked.
        message = (
            'Storage type SYSTEM is missing — the base seed did not run. '
            'Virtual locations cannot be created for organization '
            f'{organization_id}.'
        )
        logger.error(message)
        raise RuntimeError(message)

    # A name is written once, in the reader's language; settings['seed'] lets a
    # later pass align an untouched row and never a renamed one.
    virtuals: list[dict[str, Any]] = [
        {
            'name': 'Consumed (Virtual)',
            'code': 'CONSUMED_VIRTUAL',
            'usage': LocationUsage.CUSTOMER,
            'translations': {
                'en': LocalizedText(name='Consumed (Virtual)'),
                'pl': LocalizedText(name='Zużyte (wirtualna)'),
                'de': LocalizedText(name='Verbraucht (virtuell)'),
                'fr': LocalizedText(name='Consommé (virtuel)'),
                'es': LocalizedText(name='Consumido (virtual)'),
                'pt': LocalizedText(name='Consumido (virtual)'),
            },
        },
        {
            'name': 'Inventory Loss (Virtual)',
            'code': 'LOSS_VIRTUAL',
            'usage': LocationUsage.INVENTORY,
            'translations': {
                'en': LocalizedText(name='Inventory Loss (Virtual)'),
                'pl': LocalizedText(name='Straty (wirtualna)'),
                'de': LocalizedText(name='Inventarverlust (virtuell)'),
                'fr': LocalizedText(name='Perte (virtuel)'),
                'es': LocalizedText(name='Pérdida (virtual)'),
                'pt': LocalizedText(name='Perda (virtual)'),
            },
        },
        {
            'name': 'Production (Virtual)',
            'code': 'PRODUCTION_VIRTUAL',
            'usage': LocationUsage.PRODUCTION,
            'translations': {
                'en': LocalizedText(name='Production (Virtual)'),
                'pl': LocalizedText(name='Produkcja (wirtualna)'),
                'de': LocalizedText(name='Produktion (virtuell)'),
                'fr': LocalizedText(name='Production (virtuel)'),
                'es': LocalizedText(name='Producción (virtual)'),
                'pt': LocalizedText(name='Produção (virtual)'),
            },
        },
    ]
    lang = get_current_lang()

    for v in virtuals:
        v_usage: LocationUsage = v['usage']
        v_code: str = v['code']
        localized = v['translations'].get(lang)
        target = localized.name if localized else v['name']
        existing = await get_virtual_location_async(db, organization_id, v_usage)
        if existing:
            if not align_names:
                continue
            # An untouched row carries the name its seed handle records.
            seed = (existing.settings or {}).get('seed') or {}
            untouched = (
                seed.get('code') == v_code and seed.get('name') == existing.name
            ) or existing.name == v['name']
            if (
                untouched
                and existing.name != target
                and await free_to_take_async(db, existing, target)
            ):
                existing.name = target
                existing.settings = {
                    **(existing.settings or {}),
                    'seed': {'code': v_code, 'name': target},
                }
                await flush_under_the_name_rule(db, target)
            continue
        await check_name_unique_async(db, UUID(str(organization_id)), target)
        loc = StorageLocation(
            organization_id=organization_id,
            storage_type_id=system_type.id,
            name=target,
            usage=v['usage'],
            created_by=user_id,
            location_details='System location',
            settings={'seed': {'code': v_code, 'name': target}},
        )
        db.add(loc)
        # The savepoint settles two requests that raced past the read above.
        await flush_under_the_name_rule(db, target)

    await db.flush()


async def create_default_storage_locations_async(
    db: AsyncSession,
    organization_id: str,
    user_id: str,
) -> list[StorageLocation]:
    """Seed the starting locations the organization's product profile declares.

    The names come from the profile (``ProductProfile.default_storage_locations``);
    an organization without one is treated as neutral.

    An archived place stays archived: nothing is written in its stead, the
    main-storage fallback included, even if no ordinary place remains.
    """
    from app.core.product_profiles import (
        DEFAULT_PROFILE_ID,
        MAIN_STORAGE_LOCATION,
        get_profile,
    )
    from app.models.organization import Organization

    profile_id = (
        await db.scalar(
            select(Organization.active_profile_id).where(
                Organization.id == organization_id
            )
        )
        or DEFAULT_PROFILE_ID
    )
    profile = get_profile(profile_id)
    if profile is None:
        logger.error(
            'Organization %s is on unknown profile %r — no default locations seeded.',
            organization_id,
            profile_id,
        )
        await ensure_virtual_locations_async(db, organization_id, user_id)
        return []

    result = await db.execute(
        select(StorageType)
        .where(StorageType.organization_id == organization_id)
        .order_by(*STORAGE_TYPE_ORDER)
    )
    storage_type_map: dict[str, StorageType] = {}
    for st in result.scalars().all():
        # The first row in the shared order owns a code a legacy pair shares.
        storage_type_map.setdefault(st.type_code, st)

    await ensure_virtual_locations_async(db, organization_id, user_id)

    created_locations: list[StorageLocation] = []

    for default in profile.default_locations:
        created = await _seed_location_async(
            db, organization_id, user_id, default, storage_type_map, profile.id
        )
        if created is not None:
            created_locations.append(created)

    # The first product needs an ordinary place: without equipment tracking the
    # quarantine shelf could otherwise be the only one.
    if not await _has_an_ordinary_location_async(db, organization_id):
        created = await _seed_location_async(
            db,
            organization_id,
            user_id,
            MAIN_STORAGE_LOCATION,
            storage_type_map,
            profile.id,
        )
        if created is not None:
            created_locations.append(created)

    await db.flush()
    return created_locations


async def _seed_location_async(
    db: AsyncSession,
    organization_id: str,
    user_id: str,
    default: 'ProfileStorageLocation',
    storage_type_map: dict[str, StorageType],
    profile_id: str,
) -> StorageLocation | None:
    """Create one declared starting location, or align the row already there.

    Returns the row it created; None when one was there already, or its storage
    type is missing.
    """
    # A row is recognized by its seed handle first, then by any declared name,
    # which catches rows older than the handles.
    lang = get_current_lang()
    st_type = storage_type_map.get(default.type_code)
    if st_type is None:
        # The profile's seed bundle should have brought this type; never skip
        # silently.
        logger.error(
            'Profile %s declares default location %r on storage type %s, '
            'which organization %s does not have — location not created.',
            profile_id,
            default.name,
            default.type_code,
            organization_id,
        )
        return None

    localized = default.translations.get(lang)
    target = localized.name if localized else default.name
    declared_names = {
        default.name,
        *default.former_names,
        *(t.name for t in default.translations.values()),
    }

    rows = await db.scalars(
        select(StorageLocation)
        .where(StorageLocation.organization_id == organization_id)
        .order_by(
            func.lower(StorageLocation.name),
            StorageLocation.name,
            StorageLocation.id,
        )
    )
    existing = None
    for row in rows:
        seed = (row.settings or {}).get('seed') or {}
        if default.code and seed.get('code') == default.code:
            existing = row
            break
        # The first by name, unless a later row carries the handle.
        if existing is None and row.name in declared_names:
            existing = row
    if existing:
        seed = (existing.settings or {}).get('seed') or {}
        untouched = (
            default.code is not None
            and seed.get('code') == default.code
            and seed.get('name') == existing.name
        ) or existing.name in (default.name, *default.former_names)
        if (
            untouched
            and existing.name != target
            and await free_to_take_async(db, existing, target)
        ):
            existing.name = target
            existing.settings = {
                **(existing.settings or {}),
                'seed': {
                    'code': default.code or existing.name,
                    'name': target,
                },
            }
            await flush_under_the_name_rule(db, target)
        return None

    await check_name_unique_async(db, UUID(str(organization_id)), target)
    loc = StorageLocation(
        organization_id=organization_id,
        storage_type_id=st_type.id,
        name=target,
        created_by=user_id,
        settings=(
            {'seed': {'code': default.code, 'name': target}} if default.code else None
        ),
    )
    db.add(loc)
    await flush_under_the_name_rule(db, target)
    return loc


async def list_ordinary_locations_async(
    db: AsyncSession, organization_id: str | UUID
) -> list[StorageLocation]:
    """The places a product form offers, ordered so a pick is repeatable.

    A real (not virtual) location, not archived, owned by no module and not the
    quarantine shelf.
    """
    from app.core.product_profiles import QUARANTINE_LOCATION_CODE
    from app.services.storage._queries import not_archived_condition

    rows = (
        await db.scalars(
            select(StorageLocation)
            .where(
                StorageLocation.organization_id == organization_id,
                StorageLocation.usage == LocationUsage.INTERNAL,
                StorageLocation.context_tag.is_(None),
                not_archived_condition(),
            )
            .order_by(StorageLocation.name, StorageLocation.id)
        )
    ).all()
    ordinary: list[StorageLocation] = []
    for row in rows:
        seed = (row.settings or {}).get('seed') or {}
        if seed.get('code') != QUARANTINE_LOCATION_CODE:
            ordinary.append(row)
    return ordinary


async def _has_an_ordinary_location_async(
    db: AsyncSession, organization_id: str
) -> bool:
    """Whether the organization has somewhere ordinary to put a product.

    Ordinary as :func:`list_ordinary_locations_async` defines it.
    """
    return bool(await list_ordinary_locations_async(db, organization_id))
