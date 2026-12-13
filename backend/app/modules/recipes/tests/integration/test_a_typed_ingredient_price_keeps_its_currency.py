"""A price typed on an ingredient is stored in the currency it was typed in.

Changing the organization's currency converts nothing. An ingredient priced
before the change must keep its amount and its currency: reading the bare
number under the new currency made 3.49 zloty read as 3.49 euro, and the
recipe's cost followed it.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization import Organization
from app.models.uom import Uom
from app.models.user import User
from app.modules.recipes._crud import create_recipe, update_recipe
from app.modules.recipes._schemas_recipe import (
    RecipeCreate,
    RecipeIngredientCreate,
    RecipeUpdate,
)
from app.modules.recipes.cost_service import get_recipe_cost
from app.modules.recipes.models.recipe import Recipe

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def _kilogram(db: AsyncSession) -> UUID:
    return (await db.execute(select(Uom.id).where(Uom.symbol == 'kg'))).scalar_one()


async def _create(
    db: AsyncSession, org: Organization, user: User, price: Decimal
) -> Recipe:
    kilograms = await _kilogram(db)
    return await create_recipe(
        db,
        RecipeCreate(
            name=f'Butter {uuid4().hex[:6]}',
            servings=1,
            ingredients=[
                RecipeIngredientCreate(
                    name='Butter',
                    quantity=Decimal('1'),
                    uom_id=kilograms,
                    price=price,
                    price_uom_id=kilograms,
                )
            ],
        ),
        org.id,
        user.id,
    )


async def test_a_price_typed_in_zloty_stays_in_zloty_after_the_currency_changes(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    org = async_test_household
    org.currency = 'PLN'
    real_async_db_session.add(org)
    await real_async_db_session.flush()

    recipe = await _create(real_async_db_session, org, async_test_user, Decimal('3.49'))
    await real_async_db_session.commit()
    assert recipe.ingredients[0].price_currency == 'PLN'

    org.currency = 'EUR'
    real_async_db_session.add(org)
    await real_async_db_session.commit()

    result = await get_recipe_cost(real_async_db_session, recipe, org.id, servings=1)

    assert result['currency'] == 'PLN'
    assert result['estimated_cost'] == pytest.approx(3.49)
    assert result['ingredients'][0]['currency'] == 'PLN'
    assert result['ingredients'][0]['estimated_cost'] == pytest.approx(3.49)


async def test_an_untouched_price_keeps_its_currency_and_a_retyped_one_names_the_new(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    """The editor sends the stored currency back with an untouched price.

    A price entered again is shown in the organization's current currency, so
    it is stored in that one.
    """
    org = async_test_household
    org.currency = 'PLN'
    real_async_db_session.add(org)
    await real_async_db_session.flush()

    recipe = await _create(real_async_db_session, org, async_test_user, Decimal('3.49'))
    await real_async_db_session.commit()
    stored = recipe.ingredients[0]

    org.currency = 'EUR'
    real_async_db_session.add(org)
    await real_async_db_session.commit()

    await update_recipe(
        real_async_db_session,
        recipe,
        RecipeUpdate(
            ingredients=[
                RecipeIngredientCreate(
                    id=stored.id,
                    name='Butter',
                    quantity=Decimal('1'),
                    uom_id=stored.uom_id,
                    price=Decimal('3.49'),
                    price_uom_id=stored.price_uom_id,
                    price_currency='PLN',
                )
            ]
        ),
    )
    await real_async_db_session.commit()

    untouched = await get_recipe_cost(real_async_db_session, recipe, org.id, servings=1)
    assert untouched['currency'] == 'PLN'
    assert untouched['estimated_cost'] == pytest.approx(3.49)

    await update_recipe(
        real_async_db_session,
        recipe,
        RecipeUpdate(
            ingredients=[
                RecipeIngredientCreate(
                    id=stored.id,
                    name='Butter',
                    quantity=Decimal('1'),
                    uom_id=stored.uom_id,
                    price=Decimal('3.49'),
                    price_uom_id=stored.price_uom_id,
                    price_currency='EUR',
                )
            ]
        ),
    )
    await real_async_db_session.commit()

    retyped = await get_recipe_cost(real_async_db_session, recipe, org.id, servings=1)
    assert retyped['currency'] == 'EUR'
    assert retyped['estimated_cost'] == pytest.approx(3.49)


async def test_a_price_of_one_currency_is_not_summed_into_another(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    """Two prices in two currencies make no total, as with product prices."""
    org = async_test_household
    org.currency = 'PLN'
    real_async_db_session.add(org)
    await real_async_db_session.flush()

    kilograms = await _kilogram(real_async_db_session)
    recipe = await create_recipe(
        real_async_db_session,
        RecipeCreate(
            name=f'Mixed {uuid4().hex[:6]}',
            servings=1,
            ingredients=[
                RecipeIngredientCreate(
                    name='Butter',
                    quantity=Decimal('1'),
                    uom_id=kilograms,
                    price=Decimal('3.49'),
                    price_uom_id=kilograms,
                ),
                RecipeIngredientCreate(
                    name='Salt',
                    quantity=Decimal('1'),
                    uom_id=kilograms,
                    price=Decimal('2'),
                    price_uom_id=kilograms,
                ),
            ],
        ),
        org.id,
        async_test_user.id,
    )
    await real_async_db_session.commit()

    org.currency = 'EUR'
    real_async_db_session.add(org)
    await real_async_db_session.flush()
    recipe.ingredients[1].price_currency = 'EUR'
    await real_async_db_session.commit()

    result = await get_recipe_cost(real_async_db_session, recipe, org.id, servings=1)

    assert result['mixed_currencies'] is True
    assert result['estimated_cost'] is None
    assert result['currency'] is None
    assert result['missing_cost_ingredients'] == ['Salt']
