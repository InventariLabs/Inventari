"""The cross-profile catalogue of seeded storage-type names.

A picker holds rows from every profile and module the organization has been on,
each in the language of its seeding. The catalogue knows every name any seeder can
write, in every language, so a row bearing one is known to be untouched and follows
the language of each seeding done by a user (``User.preferred_language``;
``Organization`` has none). A name matching no literal is the organization's own and
is never rewritten.
"""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.logging import get_logger
from app.seed_profiles.base import NEUTRAL_STORAGE_TYPES, _StorageTypeData

logger = get_logger(__name__)

_NAMES_BY_CODE: dict[str, dict[str, str]] | None = None


def seeded_storage_type_names() -> dict[str, dict[str, str]]:
    """Every storage-type name this installation can seed, by code and language.

    From the neutral set, every profile's list and every registered module's
    declarations. ``en`` is always present. Cached for the life of the process.
    """
    global _NAMES_BY_CODE
    if _NAMES_BY_CODE is not None:
        return _NAMES_BY_CODE

    names: dict[str, dict[str, str]] = {}

    def _take_data_list(types: list[_StorageTypeData]) -> None:
        for st_data in types:
            entry = {'en': st_data['name']}
            for lang, localized in (st_data.get('translations') or {}).items():
                if localized.get('name'):
                    entry[lang] = localized['name']
            names[st_data['type_code']] = entry

    from app.core.module_registry import module_registry
    from app.seed_profiles._food_home_storage_types import FOOD_HOME_STORAGE_TYPES
    from app.seed_profiles.equipment_wms import EQUIPMENT_WMS_STORAGE_TYPES

    _take_data_list(NEUTRAL_STORAGE_TYPES)
    _take_data_list(FOOD_HOME_STORAGE_TYPES)
    _take_data_list(EQUIPMENT_WMS_STORAGE_TYPES)
    for module in module_registry.get_all():
        for decl in module.metadata.storage_types:
            entry = {'en': decl.name}
            for lang, localized in decl.translations.items():
                if localized.name:
                    entry[lang] = localized.name
            names[decl.code] = entry

    _NAMES_BY_CODE = names
    return names


def localize_seeded_storage_types(
    db: Session,
    *,
    organization_id: UUID,
) -> int:
    """Move every still-literal storage-type row into the reader's language.

    A row whose name the catalogue knows for its code is rewritten in the current
    session's language, whichever profile or module seeded it; other names, and
    codes no declaration carries, are left. Only the name changes.

    The caller owns the transaction: this neither commits nor flushes.

    Returns:
        The number of rows rewritten.
    """
    from app.i18n.service import get_current_lang
    from app.models.storage_type import StorageType

    lang = get_current_lang()
    names_by_code = seeded_storage_type_names()

    rows = db.scalars(
        select(StorageType).where(StorageType.organization_id == organization_id)
    ).all()

    rewritten = 0
    for row in rows:
        declared = names_by_code.get(row.type_code)
        if not declared:
            continue
        target = declared.get(lang, declared['en'])
        if row.name == target or row.name not in declared.values():
            continue
        row.name = target
        rewritten += 1

    if rewritten:
        logger.info(
            '[catalogue] Localized %d storage types for org %s',
            rewritten,
            organization_id,
        )
    return rewritten
