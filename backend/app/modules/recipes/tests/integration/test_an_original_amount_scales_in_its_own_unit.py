"""The source's own measure of a line follows the servings in its own unit.

The line beside it counts whole pieces, whose step would turn half a can into
one.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization import Organization
from app.models.uom import Uom
from app.models.user import User
from app.modules.recipes._availability import get_recipe_availability
from app.modules.recipes.models.recipe import Recipe, RecipeIngredient

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


@pytest.mark.parametrize(('servings', 'original'), [(2, 0.25), (4, 0.5), (12, 1.5)])
async def test_half_a_can_stays_a_half_on_a_counted_line(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    servings: int,
    original: float,
) -> None:
    db = real_async_db_session
    piece = await db.scalar(select(Uom).where(Uom.symbol == 'pcs'))
    assert piece is not None, 'the system unit "pcs" is seeded'
    recipe = Recipe(
        organization_id=async_test_household.id,
        created_by=async_test_user.id,
        name=f'Original measure {uuid4().hex[:6]}',
        servings=4,
        ingredients=[
            RecipeIngredient(
                name='tomatoes',
                quantity=Decimal('1'),
                uom_id=piece.id,
                original_quantity=Decimal('0.5'),
                original_unit_text='cans',
            )
        ],
    )
    db.add(recipe)
    await db.commit()

    result = await get_recipe_availability(
        db, recipe, async_test_household.id, servings
    )

    [line] = result.ingredients
    assert line.original_quantity == original
    assert line.original_unit_symbol == 'can'
