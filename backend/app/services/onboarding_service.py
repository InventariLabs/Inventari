"""Applies a product profile to an organization; called from app/api/onboarding.py,
which stays read-only."""

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, UserContextDTO
from app.core.exceptions import (
    ServiceRejectionError,
)
from app.core.logging import get_logger
from app.core.module_registry import module_registry
from app.core.module_safety import (
    ALWAYS_ON_MODULES,
    VIRTUAL_TOGGLEABLE_MODULES,
    is_always_on,
    is_withheld,
)
from app.core.product_profiles import (
    QUARANTINE_LOCATION_CODE,
    ProductProfile,
    apply_profile_seed,
    get_profile,
)
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.services.audit_service import log_action_async
from app.services.module_lifecycle_service import (
    ModuleLifecycleError,
    enable_modules_async,
)
from app.services.profile_module_config_service import (
    apply_profile_module_config_async,
)
from app.services.profile_switch_planner import (
    dependency_closure,
    module_requires_map,
    topological_order,
)

logger = get_logger(__name__)


def country_document_preset(country: str | None) -> str | None:
    """The document preset onboarding offers for *country*, if it has one."""
    from app.modules.warehouse.country_tax_rules import get_country_rule

    rule = get_country_rule(country)
    return rule.document_preset if rule else None


async def _rename_async(
    db: AsyncSession,
    org: Organization,
    name: str,
    user: UserContextDTO | None,
) -> None:
    """Give the organization the founder's name and journal the change, so the
    journal does not show only the first name."""
    previous_name = org.name
    org.name = name
    await log_action_async(
        db,
        organization_id=org.id,
        user_id=user.id if user is not None else None,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.ORGANIZATION,
        target_id=org.id,
        snapshot={
            'name': name,
            'before': {'name': previous_name},
            'after': {'name': name},
        },
    )


async def apply_onboarding_profile_async(
    db: AsyncSession,
    org: Organization,
    profile_id: str,
    profile: ProductProfile | None = None,
    user: UserContextDTO | None = None,
    currency: str | None = None,
    modules: list[str] | None = None,
    timezone: str | None = None,
    organization_name: str | None = None,
    country: str | None = None,
    use_country_preset: bool = False,
) -> Organization:
    """Apply a product profile to an organization; flushes, the caller commits.

    Seeds the profile, enables its modules with their enable hooks, applies its
    ``module_config`` (invalid config is logged and skipped) and presets, creates
    starting locations and marks onboarding complete.

    Args:
        db: Active ``AsyncSession``.
        org: Organization model instance.
        profile_id: Product profile ID.
        profile: Optional pre-fetched profile (bypasses registry lookup).
        user: Creator of the default storage locations.
        modules: The second step's ticks; ``None`` (skipped, or an old client)
            keeps the profile's list. A module the profile neither enables nor
            offers is refused.
        timezone: Already validated zone from the browser; ``None`` leaves UTC.
        organization_name: ``None`` keeps the registration-derived name.
        country: ISO code; ``None`` leaves the column. Applied before the
            document preset, for the country's rate and tax-id rule.
        use_country_preset: Apply the country's document preset after the
            profile's, keeping the latter's value-tracking choice; ignored
            without such a preset or the warehouse module.

    Modules toggled on by hand through POST /modules/toggle before onboarding
    are kept (``pre_onboarding_manual_modules``, consumed here).

    Raises ValueError for unknown profiles, RuntimeError if seed or module
    initialisation fails.
    """
    if profile is None:
        profile = get_profile(profile_id)
    if not profile:
        raise ServiceRejectionError('onboarding_profile_unknown', profile=profile_id)

    try:
        # Seeded inside the caller's transaction, so a later failure takes the
        # rows back.
        await db.run_sync(
            lambda s: apply_profile_seed(
                profile, s, organization_id=org.id, commit=False
            )
        )
    except SQLAlchemyError as exc:
        logger.exception('Seed failed for profile %s', profile_id)
        raise RuntimeError(f'Seed failed: {exc}') from exc

    current_modules = list(org.enabled_modules or [])
    kept = await _settle_the_module_set_async(db, org, profile_id, profile, modules)
    new_modules = []
    # Virtual toggleable modules have no hooks: only their name is stored.
    virtual_to_enable = []
    # Requirements first: an enable hook may lean on them.
    for name in topological_order(
        set(kept) - set(current_modules),
        module_requires_map(module_registry.get_all()),
    ):
        module = module_registry.get(name)
        if module is not None:
            new_modules.append(module)
        elif name in VIRTUAL_TOGGLEABLE_MODULES:
            virtual_to_enable.append(name)
    if new_modules:
        try:
            await enable_modules_async(
                new_modules,
                org.id,
                db=db,
                user=user,
            )
        except ModuleLifecycleError as exc:
            logger.exception(
                'An enable hook failed for one of %s',
                [m.metadata.name for m in new_modules],
            )
            raise RuntimeError(str(exc)) from exc

    await apply_profile_module_config_async(
        db,
        org,
        profile.module_config,
        default_modules=profile.default_modules,
        profile_id=profile_id,
        user_id=user.id if user is not None else None,
    )
    await _apply_document_preset_async(db, org, profile, kept)
    await _apply_country_preset_async(
        db, org, country or org.country, kept, use_country_preset
    )

    org.enabled_modules = kept
    org.pre_onboarding_manual_modules = None
    org.active_profile_id = profile_id
    org.onboarding_completed = True
    # Fleet valuation sums in the organization's currency, not the USD default.
    if currency:
        org.currency = currency
    # Expiry dates, periods and reports follow the organization's clock; the name
    # was validated at the door.
    if timezone:
        org.timezone = timezone
    if organization_name and organization_name != org.name:
        await _rename_async(db, org, organization_name, user)
    if country:
        org.country = country
    db.add(org)

    # Declared starting locations; run for every profile, since the seeder also
    # leaves one ordinary location where nothing else did. It reads
    # active_profile_id, set above (autoflushed).
    if user is not None:
        from app.services.storage._defaults import (
            create_default_storage_locations_async,
        )

        await create_default_storage_locations_async(db, str(org.id), str(user.id))
    else:
        # A location needs a creator; only off-product paths lack a user, but say so.
        logger.warning(
            'Onboarding profile %s: no user context reached onboarding — '
            'no starting locations seeded on '
            'organization %s.',
            profile_id,
            org.id,
        )
    # Name the quarantine shelf in the document profile, or a receipt with a
    # damaged unit is refused at completion.
    await _name_the_quarantine_shelf_the_profile_seeded_async(db, org, kept)

    await db.flush()
    # The caller commits and only then clears the module caches, or a read in
    # between would re-cache the old set.
    return org


async def _settle_the_module_set_async(
    db: AsyncSession,
    org: Organization,
    profile_id: str,
    profile: ProductProfile,
    modules: list[str] | None,
) -> list[str]:
    """The module set onboarding writes: the chosen modules, the hand-toggled ones
    and what they require.

    Not a union with what the organization already had, which would hand a fresh
    one unlisted modules. The manual record (POST /modules/toggle) is kept as an
    explicit decision and consumed here. Any other enabled module is dropped
    without its disable hook and logged.
    """
    chosen = _chosen_modules(profile, modules)
    manual = await _manual_toggle_record_async(db, org)
    kept = _with_requirements(chosen + [name for name in manual if name not in chosen])
    org.pre_onboarding_manual_modules = None

    current_modules = list(org.enabled_modules or [])
    dropped = [name for name in current_modules if name not in kept]
    if dropped:
        logger.warning(
            'Onboarding profile %s does not cover already-enabled module(s) %s '
            'on organization %s; they are being switched off without their '
            'disable hook.',
            profile_id,
            dropped,
            org.id,
        )
    return kept


async def _manual_toggle_record_async(db: AsyncSession, org: Organization) -> list[str]:
    """``pre_onboarding_manual_modules`` is deferred; it is refreshed when unloaded,
    since a lazy load would run outside the greenlet."""
    from sqlalchemy import inspect as sa_inspect

    if 'pre_onboarding_manual_modules' in sa_inspect(org).unloaded:
        await db.refresh(org, ['pre_onboarding_manual_modules'])
    return list(org.pre_onboarding_manual_modules or [])


def _with_requirements(names: list[str]) -> list[str]:
    """*names* followed by every module they require that is missing.

    A withheld module does not run here, so it requires nothing; most always-on
    names have no manifest.
    """
    running = {name for name in names if not is_withheld(name)}
    closed = dependency_closure(
        running | ALWAYS_ON_MODULES,
        module_requires_map(module_registry.get_all()),
    )
    return names + sorted(closed - ALWAYS_ON_MODULES - set(names))


def _chosen_modules(profile: ProductProfile, selection: list[str] | None) -> list[str]:
    """The modules a fresh organization ends up with.

    Without a selection the profile's list stands; with one, the reader may drop
    or add among offered modules. Pinned modules are always appended.
    """
    # A module this instance keeps off is in no profile here.
    default_modules = [m for m in profile.default_modules if not is_withheld(m)]
    if selection is None:
        chosen = default_modules
    else:
        offered = set(default_modules) | {
            m for m in profile.suggested_modules if not is_withheld(m)
        }
        refused = sorted(set(selection) - offered)
        if refused:
            raise ServiceRejectionError(
                'onboarding_modules_not_offered',
                profile=profile.id,
                modules=', '.join(refused),
            )
        chosen = list(dict.fromkeys(selection))
    chosen.extend(
        name
        for name in sorted(ALWAYS_ON_MODULES)
        if is_always_on(name) and name not in chosen
    )
    return chosen


async def _apply_document_preset_async(
    db: AsyncSession,
    org: Organization,
    profile: ProductProfile,
    enabled_modules: list[str],
) -> None:
    """Apply ``profile.document_preset`` to the DocumentProfile.

    Its value-tracking fields live in that table, not in ``module_config``.
    Skipped without the warehouse module or with an unknown preset.
    """
    if not profile.document_preset:
        return
    if 'warehouse' not in enabled_modules:
        logger.warning(
            'Profile %s declares document_preset %r but documents is not '
            'enabled — skipping',
            profile.id,
            profile.document_preset,
        )
        return
    from app.modules.warehouse.document_profile_service import apply_preset

    try:
        await apply_preset(db, org.id, profile.document_preset)
    except ValueError as exc:
        logger.warning(
            'Profile %s document_preset %r is unknown (%s) — skipping',
            profile.id,
            profile.document_preset,
            exc,
        )


async def _apply_country_preset_async(
    db: AsyncSession,
    org: Organization,
    country: str | None,
    enabled_modules: list[str],
    accepted: bool,
) -> None:
    """Apply the accepted country preset; needs the warehouse module."""
    if not accepted or 'warehouse' not in enabled_modules:
        return
    from app.modules.warehouse.document_profile_service import apply_country_preset

    await apply_country_preset(db, org.id, country)


async def _name_the_quarantine_shelf_the_profile_seeded_async(
    db: AsyncSession,
    org: Organization,
    enabled_modules: list[str],
) -> None:
    """Point the document profile at the location seeded under
    ``QUARANTINE_LOCATION_CODE``.

    A DAMAGE or QUALITY_HOLD receipt line without a batch is booked onto it, and
    with none named the receipt is refused at completion.
    """
    if 'warehouse' not in enabled_modules:
        return

    rows = (
        (
            await db.execute(
                select(StorageLocation).where(StorageLocation.organization_id == org.id)
            )
        )
        .scalars()
        .all()
    )
    shelf = next(
        (
            row
            for row in rows
            if ((row.settings or {}).get('seed') or {}).get('code')
            == QUARANTINE_LOCATION_CODE
        ),
        None,
    )
    if shelf is None:
        return

    from app.modules.warehouse.document_profile_service import name_quarantine_shelf

    await name_quarantine_shelf(db, org.id, shelf.id)
