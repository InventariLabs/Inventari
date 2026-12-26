"""
Base seed profile — neutral defaults safe for every vertical: units of measure and
the SHELF, STORAGE_ROOM and SYSTEM storage types.
"""

from decimal import Decimal
from typing import TypedDict
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.logging import get_logger

logger = get_logger(__name__)


class _StorageTypeRequired(TypedDict):
    name: str
    type_code: str
    behavior_mode: str


class _StorageTypeData(_StorageTypeRequired, total=False):
    icon: str
    is_system: bool
    default_settings: dict
    context_schema: list
    #: Name per language code (``{'pl': {'name': 'Zamrażarka'}}``), as in a module
    #: declaration's ``translations``; ``name`` is the fallback. The name is stored
    #: data, written once in the reader's language.
    translations: dict[str, dict[str, str]]


def seed_uom(
    db: Session,
    *,
    units: list[dict] | None = None,
    categories: list[dict] | None = None,
    insert_only: bool = False,
    commit: bool = True,
) -> None:
    """Add standard Units of Measure (neutral, shared across all verticals).

    Args:
        db: Active SQLAlchemy session.
        units: Catalogue to seed; defaults to the neutral ``UOM_UNITS``.
        categories: Extra categories beside the neutral ``UOM_CATEGORIES``; the
            food profile's household measures have one each, so no factor-ratio
            conversion reads them as one another.
        insert_only: Insert missing rows only, keeping user customisations.
        commit: When True (default), commits at the end; False leaves the
            transaction to the caller.
    """
    from app.models.uom import Uom, UomCategory

    from ._uom_data import UOM_CATEGORIES, UOM_UNITS

    if units is None:
        units = UOM_UNITS

    cat_map = {}
    for c_data in [*UOM_CATEGORIES, *(categories or [])]:
        cat = db.scalars(
            select(UomCategory).where(UomCategory.name == c_data['name'])
        ).first()
        if not cat:
            cat = UomCategory(**c_data)
            db.add(cat)
            db.flush()
        cat_map[cat.name] = cat.id

    for u_data in units:
        row = {k: v for k, v in u_data.items() if k != 'category'}
        cat_id = cat_map.get(str(u_data['category']))
        if not cat_id:
            continue
        existing = db.scalars(select(Uom).where(Uom.name == row['name'])).first()
        if not existing:
            db.add(Uom(**row, category_id=cat_id, is_system=True))
        elif not insert_only:
            # Only rounding is corrected on an existing row (an older row may hold
            # the column default 0.01); the rest stays the organization's.
            existing.rounding = Decimal(str(row['rounding']))

    if commit:
        try:
            db.commit()
            logger.info('[base] Added %d units of measure', len(units))
        except SQLAlchemyError:
            db.rollback()
            raise
    else:
        db.flush()


def upsert_storage_types(
    db: Session,
    storage_types: list[_StorageTypeData],
    *,
    organization_id: UUID,
    insert_only: bool = False,
) -> None:
    """Insert or refresh *storage_types* owned by *organization_id*.

    Every profile seeds through here, so none can omit the owner: a row without one
    is read by every organization. Does not commit.

    Unless ``insert_only``, behaviour, icon, default settings and context schema are
    refreshed. A name is rewritten, in either mode, only while it is still this
    list's own English literal, as a changed name is the organization's (the module
    seeder applies the same rule).

    The name is in the current language (``translations``, else ``name``): the
    acting user's, since ``Organization`` has no language column. A profile switch
    follows up with ``localize_seeded_storage_types``, which also moves literals of
    other seeders and languages.
    """
    from app.i18n.service import get_current_lang
    from app.models.storage_type import STORAGE_TYPE_ORDER, StorageType

    lang = get_current_lang()

    for st_data in storage_types:
        localized = (st_data.get('translations') or {}).get(lang) or {}
        name = localized.get('name') or st_data['name']
        seeded_name = st_data['name']
        existing = db.scalars(
            select(StorageType)
            .where(
                StorageType.type_code == st_data['type_code'],
                StorageType.organization_id == organization_id,
            )
            .order_by(*STORAGE_TYPE_ORDER)
        ).first()
        if not existing:
            data = {k: v for k, v in st_data.items() if k != 'translations'}
            db.add(
                StorageType(**{**data, 'name': name}, organization_id=organization_id)
            )
        else:
            if not insert_only:
                existing.behavior_mode = st_data['behavior_mode']
                existing.icon = st_data.get('icon', existing.icon)
                existing.default_settings = st_data.get(
                    'default_settings', existing.default_settings
                )
                if 'context_schema' in st_data:
                    existing.context_schema = st_data['context_schema']
            # A still-literal name is not a customisation, so it is localized even
            # under insert_only: a profile switch is the only seeding an existing
            # organization runs again.
            if existing.name == seeded_name and name != seeded_name:
                existing.name = name


NEUTRAL_STORAGE_TYPES: list[_StorageTypeData] = [
    {
        'name': 'Shelf / Cabinet',
        'type_code': 'SHELF',
        'behavior_mode': 'STOCK',
        'icon': 'BookOpen',
        'is_system': True,
        'default_settings': {'check_expiry': False},
        'context_schema': ['quantity', 'unit'],
        'translations': {
            'pl': {'name': 'Półka / szafa'},
            'de': {'name': 'Regal / Schrank'},
            'fr': {'name': 'Étagère / armoire'},
            'es': {'name': 'Estante / armario'},
            'pt': {'name': 'Prateleira / armário'},
        },
    },
    {
        'name': 'Storage Room',
        'type_code': 'STORAGE_ROOM',
        'behavior_mode': 'STOCK',
        'icon': 'Warehouse',
        'is_system': True,
        'default_settings': {'check_expiry': False},
        'context_schema': ['quantity', 'unit'],
        'translations': {
            'pl': {'name': 'Pomieszczenie magazynowe'},
            'de': {'name': 'Lagerraum'},
            'fr': {'name': 'Local de stockage'},
            'es': {'name': 'Sala de almacenamiento'},
            'pt': {'name': 'Depósito'},
        },
    },
    {
        'name': 'System',
        'type_code': 'SYSTEM',
        'behavior_mode': 'NONE',
        'icon': 'Settings',
        'is_system': True,
        'default_settings': {'check_expiry': False},
        'translations': {
            'pl': {'name': 'System'},
            'de': {'name': 'System'},
            'fr': {'name': 'Système'},
            'es': {'name': 'Sistema'},
            'pt': {'name': 'Sistema'},
        },
    },
]


def seed_neutral_storage_types(
    db: Session,
    *,
    organization_id: UUID,
    insert_only: bool = False,
    commit: bool = True,
) -> None:
    """Add neutral, vertical-agnostic storage types (no EXPIRY/FREEZING behavior).

    Args:
        db: Active SQLAlchemy session.
        organization_id: The organization that owns the seeded rows.
        insert_only: Insert missing rows without refreshing existing ones (a
            still-seeded name is localized either way).
        commit: When True (default), commits at the end. Pass False to
            keep the seeder inside a larger transaction.
    """
    upsert_storage_types(
        db,
        NEUTRAL_STORAGE_TYPES,
        organization_id=organization_id,
        insert_only=insert_only,
    )

    if commit:
        try:
            db.commit()
            logger.info(
                '[base] Added %d neutral storage types for org %s',
                len(NEUTRAL_STORAGE_TYPES),
                organization_id,
            )
        except SQLAlchemyError:
            db.rollback()
            raise
    else:
        db.flush()


def seed_base_all(
    db: Session,
    *,
    organization_id: UUID,
    insert_only: bool = False,
    commit: bool = True,
) -> None:
    """Apply the base neutral seed: UoM + neutral storage types.

    Units are installation-wide and have no owner column; storage types belong to
    *organization_id*.
    """
    seed_uom(db, insert_only=insert_only, commit=commit)
    seed_neutral_storage_types(
        db,
        organization_id=organization_id,
        insert_only=insert_only,
        commit=commit,
    )
