"""
Equipment / WMS seed profile: storage location types for equipment tracking
(behavior_mode STOCK/NONE).

Equipment categories and the default storage locations are seeded by the equipment
module's ``system_on_enable()``, not here.
"""

from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.logging import get_logger
from app.seed_profiles.base import (
    _StorageTypeData,
    seed_base_all,
    upsert_storage_types,
)

logger = get_logger(__name__)


def seed_equipment_storage_types(
    db: Session,
    *,
    organization_id: UUID,
    insert_only: bool = False,
    commit: bool = True,
) -> None:
    """Add WMS-oriented storage types: no EXPIRY/FREEZING behavior.

    Only the types the equipment module does not declare itself: a near-duplicate
    ("IT Rack / Server Room", "Asset Storage") would give one place two field sets.
    Those codes are retired and held back from the picker.

    Args:
        db: Active SQLAlchemy session.
        organization_id: The organization that owns the seeded rows.
        insert_only: As in ``seed_neutral_storage_types``.
        commit: When True (default), commits at the end.
    """
    storage_types = EQUIPMENT_WMS_STORAGE_TYPES

    upsert_storage_types(
        db,
        storage_types,
        organization_id=organization_id,
        insert_only=insert_only,
    )

    if commit:
        try:
            db.commit()
            logger.info(
                '[equipment_wms] Added %d equipment storage types',
                len(storage_types),
            )
        except SQLAlchemyError:
            db.rollback()
            raise
    else:
        db.flush()


#: Module level, so the cross-profile name catalogue can read it without seeding.
EQUIPMENT_WMS_STORAGE_TYPES: list[_StorageTypeData] = [
    {
        'name': 'Tool Room',
        'type_code': 'TOOL_ROOM',
        'behavior_mode': 'STOCK',
        'icon': 'Wrench',
        'is_system': True,
        'default_settings': {'check_expiry': False},
        'context_schema': ['quantity', 'unit'],
        'translations': {
            'pl': {'name': 'Narzędziownia'},
            'de': {'name': 'Werkzeugraum'},
            'fr': {'name': "Salle d'outils"},
            'es': {'name': 'Sala de herramientas'},
            'pt': {'name': 'Sala de ferramentas'},
        },
    },
    {
        'name': 'Maintenance Bay',
        'type_code': 'MAINTENANCE_BAY',
        'behavior_mode': 'NONE',
        'icon': 'Hammer',
        'is_system': True,
        'default_settings': {'check_expiry': False},
        'context_schema': ['quantity', 'unit'],
        'translations': {
            'pl': {'name': 'Stanowisko serwisowe'},
            'de': {'name': 'Wartungsbereich'},
            'fr': {'name': 'Atelier de maintenance'},
            'es': {'name': 'Zona de mantenimiento'},
            'pt': {'name': 'Área de manutenção'},
        },
    },
]


def seed_equipment_wms(
    db: Session,
    *,
    organization_id: UUID,
    insert_only: bool = False,
    commit: bool = True,
) -> None:
    """Apply the Equipment/WMS profile: base + equipment storage types.

    ``organization_id`` owns the storage types; categories and default locations
    come from the module's ``system_on_enable()``.
    """
    seed_base_all(
        db,
        organization_id=organization_id,
        insert_only=insert_only,
        commit=commit,
    )
    seed_equipment_storage_types(
        db,
        organization_id=organization_id,
        insert_only=insert_only,
        commit=commit,
    )
