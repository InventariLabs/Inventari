"""The ingredients a recipe names but has no line for, and how each is answered.

A recipe made from a kitchen recipe keeps here what was typed by name with no
product: it has no stock to take and no card to read allergens from. Each is
answered by linking it to a product, which makes it a line, or by removing it.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, UserContextDTO
from app.core.exceptions import EntityNotFoundError

from . import recipe_service
from ._schemas_recipes import BoMLineCreateForRecipe
from .models import BoMLine, MakerRecipe


async def _locked_with(
    db: AsyncSession, organization_id: UUID, recipe_id: UUID, missing_id: UUID
) -> tuple[MakerRecipe, dict[str, Any]]:
    """The recipe, locked so it is answered once, and the ingredient asked for."""
    recipe = await db.scalar(
        select(MakerRecipe)
        .where(
            MakerRecipe.organization_id == organization_id,
            MakerRecipe.id == recipe_id,
        )
        .with_for_update()
    )
    if recipe is None:
        raise EntityNotFoundError('maker_recipe', str(recipe_id))
    for entry in recipe.missing_ingredients:
        if entry['id'] == str(missing_id):
            return recipe, entry
    raise EntityNotFoundError('maker_missing_ingredient', str(missing_id))


def _drop(recipe: MakerRecipe, entry: dict[str, Any]) -> None:
    # A new list: a change inside the stored one is not seen as a change.
    recipe.missing_ingredients = [
        each for each in recipe.missing_ingredients if each['id'] != entry['id']
    ]


async def link_async(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    missing_id: UUID,
    data: BoMLineCreateForRecipe,
    user: UserContextDTO | None = None,
) -> BoMLine:
    """Make the missing ingredient a line, under every rule a new line meets."""
    recipe, entry = await _locked_with(db, organization_id, recipe_id, missing_id)
    line = await recipe_service.add_bom_line(db, organization_id, recipe_id, data, user)
    _drop(recipe, entry)
    await db.flush()
    return line


async def remove_async(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    missing_id: UUID,
    user: UserContextDTO | None = None,
) -> None:
    """Say the recipe does without this ingredient."""
    recipe, entry = await _locked_with(db, organization_id, recipe_id, missing_id)
    _drop(recipe, entry)
    await db.flush()
    await recipe_service.log_recipe_change(
        db,
        organization_id,
        user,
        recipe,
        AuditAction.UPDATE,
        {
            'ingredient_removed': entry['name'],
            'qty_per_batch': entry['quantity'],
            'quantity_unit': entry['unit'],
        },
    )
