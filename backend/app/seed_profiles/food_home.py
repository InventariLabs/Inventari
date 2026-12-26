"""
Food & Home seed profile: food storage types, food categories and kitchen units,
applied for the "Food & Home" starter pack. Additive; ``seed_food_home`` runs the
base seed itself.
"""

from uuid import UUID

from sqlalchemy.orm import Session

from app.seed_profiles.base import seed_base_all, seed_uom

from ._food_home_categories import seed_food_categories
from ._food_home_storage_types import seed_food_storage_types
from ._uom_data import (
    UOM_CATEGORIES_HOUSEHOLD,
    UOM_UNITS_HOUSEHOLD,
    UOM_UNITS_US_KITCHEN,
)


def seed_food_home(
    db: Session,
    *,
    organization_id: UUID,
    insert_only: bool = False,
    commit: bool = True,
) -> None:
    """Apply the full Food & Home profile: base + food storage types + food categories.

    ``organization_id`` owns the categories and storage types; units are
    installation-wide. Kitchen and household measures are added here, not by the
    neutral base.
    """
    seed_base_all(
        db,
        organization_id=organization_id,
        insert_only=insert_only,
        commit=commit,
    )
    seed_uom(
        db,
        units=[*UOM_UNITS_US_KITCHEN, *UOM_UNITS_HOUSEHOLD],
        categories=UOM_CATEGORIES_HOUSEHOLD,
        insert_only=insert_only,
        commit=commit,
    )
    seed_food_storage_types(
        db,
        organization_id=organization_id,
        insert_only=insert_only,
        commit=commit,
    )
    seed_food_categories(
        db,
        organization_id=organization_id,
        insert_only=insert_only,
        commit=commit,
    )
