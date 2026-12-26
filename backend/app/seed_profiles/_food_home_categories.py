"""Orchestrator for the Food & Home category seed: persists the sibling modules' data.

``group_label`` is seeded as a code (``FRIDGE``, ``FREEZER``, ``PANTRY``) that the
interface translates in every language (``categories:groups.*``); a seeded English
name would stay English on a Polish screen. A label an organisation types is shown
as typed.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.logging import get_logger
from app.models.category import Category

from ._food_home_categories_freezer import FREEZER_CATEGORIES
from ._food_home_categories_fridge import FRIDGE_CATEGORIES
from ._food_home_categories_pantry import PANTRY_CATEGORIES

logger = get_logger(__name__)


def seed_food_categories(
    db: Session,
    *,
    organization_id: UUID | None = None,
    insert_only: bool = False,
    commit: bool = True,
) -> None:
    """Add food product categories with context_tags set for each storage context.

    Args:
        db: Active SQLAlchemy session.
        organization_id: Owner of the rows (AGENTS.md §4): rows with
            ``organization_id IS NULL`` show up for *every* tenant. ``None`` is
            reserved for single-tenant boot (``python -m app.seed_data``) and the
            integration-test snapshot; onboarding and profile switching always
            pass an owner.
        insert_only: Insert missing rows only. Lookup is by the stable ``code``,
            so a renamed category is not duplicated.
        commit: When True (default), commits at the end.
    """
    categories: list[dict[str, Any]] = [
        *FREEZER_CATEGORIES,
        *FRIDGE_CATEGORIES,
        *PANTRY_CATEGORIES,
    ]

    owner_filter = (
        Category.organization_id.is_(None)
        if organization_id is None
        else Category.organization_id == organization_id
    )

    for cat_data in categories:
        # By the stable `code`, so a renamed category is not duplicated.
        existing = db.scalars(
            select(Category).where(
                Category.code == cat_data['code'],
                owner_filter,
            )
        ).first()
        # Food goes off, so the package nearest its date leaves first.
        strategy = 'FEFO' if cat_data.get('context_tag') else None
        if not existing:
            cat = Category(
                **cat_data,
                organization_id=organization_id,
                default_removal_strategy=strategy,
            )
            db.add(cat)
        elif not insert_only:
            existing.code = cat_data['code']
            existing.icon = cat_data['icon']
            existing.sort_order = cat_data['sort_order']
            # The group the organisation sees and can edit.
            existing.group_label = cat_data['group_label']
            existing.context_tag = cat_data.get('context_tag')
            # An order somebody chose stays theirs.
            existing.default_removal_strategy = (
                existing.default_removal_strategy or strategy
            )
            if 'field_definitions' in cat_data:
                existing.field_definitions = cat_data['field_definitions']

    if commit:
        try:
            db.commit()
            logger.info('[food_home] Added %d food categories', len(categories))
        except SQLAlchemyError:
            db.rollback()
            raise
    else:
        db.flush()
