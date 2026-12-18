"""The price typed on an ingredient reaches the recipe's cost.

The field was saved and shown, and the cost counted only the prices of
products: an ingredient with a price and no product still read "no data", and
the empty section offered "Edit" as if typing a price would help. The price on
the ingredient is now the last tier, under every price a product has: stock
valuation or a supplier's offer.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.uom import Uom
from app.models.user import User
from app.modules.recipes._crud import create_recipe, update_recipe
from app.modules.recipes._schemas_recipe import (
    RecipeCreate,
    RecipeIngredientCreate,
    RecipeUpdate,
)
from app.modules.recipes.cost_service import get_recipe_cost
from app.modules.recipes.models.recipe import Recipe, RecipeIngredient
from app.services.valuation_service import ValuationService

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def _recipe(
    db: AsyncSession,
    org: Organization,
    user: User,
    *ingredients: RecipeIngredient,
    servings: int = 1,
) -> Recipe:
    recipe = Recipe(
        organization_id=org.id,
        created_by=user.id,
        name=f'Own price {uuid4().hex[:6]}',
        servings=servings,
        ingredients=list(ingredients),
    )
    db.add(recipe)
    await db.commit()
    return recipe


async def test_an_ingredient_without_a_product_is_priced_by_its_own_price(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    recipe = await _recipe(
        real_async_db_session,
        async_test_household,
        async_test_user,
        RecipeIngredient(name='Saffron', quantity=Decimal('3'), price=Decimal('2.50')),
    )

    result = await get_recipe_cost(
        real_async_db_session, recipe, async_test_household.id, servings=1
    )

    assert result['estimated_cost'] == 7.5
    assert result['missing_cost_ingredients'] == []
    assert result['ingredients'][0]['price_source'] == 'ingredient'
    assert result['ingredients'][0]['has_price_data'] is True


async def test_the_total_is_what_the_lines_beside_it_add_up_to(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    """Two lines of half a grosz each read 0.01 apiece, so the total is 0.02."""
    recipe = await _recipe(
        real_async_db_session,
        async_test_household,
        async_test_user,
        RecipeIngredient(name='Saffron', quantity=Decimal('1'), price=Decimal('0.005')),
        RecipeIngredient(name='Mace', quantity=Decimal('1'), price=Decimal('0.005')),
    )

    result = await get_recipe_cost(
        real_async_db_session, recipe, async_test_household.id, servings=1
    )

    assert [line['estimated_cost'] for line in result['ingredients']] == [0.01, 0.01]
    assert result['estimated_cost'] == 0.02


async def test_the_price_follows_the_servings_asked_for(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    recipe = await _recipe(
        real_async_db_session,
        async_test_household,
        async_test_user,
        RecipeIngredient(name='Saffron', quantity=Decimal('3'), price=Decimal('2.50')),
        servings=2,
    )

    result = await get_recipe_cost(
        real_async_db_session, recipe, async_test_household.id, servings=4
    )

    assert result['estimated_cost'] == 15.0


async def test_a_price_a_product_has_beats_the_ingredients_own(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    template = ProductTemplate(
        organization_id=async_test_household.id,
        name='Flour',
        sku=f'SKU-OWN-{uuid4().hex[:8]}',
    )
    real_async_db_session.add(template)
    await real_async_db_session.flush()
    await ValuationService._record_receipt_async(
        real_async_db_session,
        template,
        Decimal('1000'),
        Decimal('4'),
        async_test_household.id,
    )
    recipe = await _recipe(
        real_async_db_session,
        async_test_household,
        async_test_user,
        RecipeIngredient(
            template_id=template.id,
            name='Flour',
            quantity=Decimal('2'),
            price=Decimal('99'),
        ),
    )

    result = await get_recipe_cost(
        real_async_db_session, recipe, async_test_household.id, servings=1
    )

    assert result['estimated_cost'] == 8.0
    assert result['ingredients'][0]['price_source'] == 'avco'


async def test_an_ingredient_with_no_price_anywhere_is_still_missing(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    recipe = await _recipe(
        real_async_db_session,
        async_test_household,
        async_test_user,
        RecipeIngredient(name='Water', quantity=Decimal('1')),
    )

    result = await get_recipe_cost(
        real_async_db_session, recipe, async_test_household.id, servings=1
    )

    assert result['estimated_cost'] is None
    assert result['missing_cost_ingredients'] == ['Water']


async def _uom_id(db: AsyncSession, symbol: str) -> UUID:
    return (await db.execute(select(Uom.id).where(Uom.symbol == symbol))).scalar_one()


async def _stored(db: AsyncSession, recipe: Recipe) -> Recipe:
    """The recipe as the store holds it, not as the session last saw it."""
    for ingredient in recipe.ingredients:
        await db.refresh(ingredient)
    return recipe


async def test_a_price_below_a_grosz_per_gram_is_stored_and_costed(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    """A 20 g bag of allspice for 2.50 is 0.125 a gram, and 25 g cost 3.13.

    A price kept to the grosz, 0.13, would cost the same 25 g 3.25.
    """
    grams = await _uom_id(real_async_db_session, 'g')
    recipe = await _recipe(
        real_async_db_session,
        async_test_household,
        async_test_user,
        RecipeIngredient(
            name='Allspice',
            quantity=Decimal('25'),
            uom_id=grams,
            price=Decimal('0.125'),
            price_uom_id=grams,
        ),
    )

    result = await get_recipe_cost(
        real_async_db_session,
        await _stored(real_async_db_session, recipe),
        async_test_household.id,
        servings=1,
    )

    assert recipe.ingredients[0].price == Decimal('0.125')
    assert result['estimated_cost'] == pytest.approx(3.13)


async def test_a_price_per_kilogram_costs_a_line_in_grams(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    """Curing salt at 4 a kilogram: the 220 g a recipe takes cost 0.88."""
    grams = await _uom_id(real_async_db_session, 'g')
    kilograms = await _uom_id(real_async_db_session, 'kg')
    recipe = await _recipe(
        real_async_db_session,
        async_test_household,
        async_test_user,
        RecipeIngredient(
            name='Curing salt',
            quantity=Decimal('220'),
            uom_id=grams,
            price=Decimal('4'),
            price_uom_id=kilograms,
        ),
    )

    result = await get_recipe_cost(
        real_async_db_session, recipe, async_test_household.id, servings=1
    )

    assert result['estimated_cost'] == pytest.approx(0.88)
    assert result['ingredients'][0]['price_source'] == 'ingredient'


async def test_a_price_keeps_its_unit_when_the_line_changes_its_own(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    """4 a kilogram stays 4 a kilogram when 0.22 kg is written as 220 g.

    The editor sends back the unit the stored price is quoted in, as it reads
    it, with the line rewritten in grams.
    """
    grams = await _uom_id(real_async_db_session, 'g')
    kilograms = await _uom_id(real_async_db_session, 'kg')
    data = RecipeCreate(
        name=f'Bacon {uuid4().hex[:6]}',
        servings=1,
        ingredients=[
            RecipeIngredientCreate(
                name='Curing salt',
                quantity=Decimal('0.22'),
                uom_id=kilograms,
                price=Decimal('4'),
            )
        ],
    )
    recipe = await create_recipe(
        real_async_db_session, data, async_test_household.id, async_test_user.id
    )
    await real_async_db_session.commit()
    stored_unit = recipe.ingredients[0].price_uom_id
    await update_recipe(
        real_async_db_session,
        recipe,
        RecipeUpdate(
            ingredients=[
                RecipeIngredientCreate(
                    name='Curing salt',
                    quantity=Decimal('220'),
                    uom_id=grams,
                    price=Decimal('4'),
                    price_uom_id=stored_unit,
                )
            ]
        ),
    )
    await real_async_db_session.commit()

    result = await get_recipe_cost(
        real_async_db_session,
        await _stored(real_async_db_session, recipe),
        async_test_household.id,
        servings=1,
    )

    assert stored_unit == kilograms
    assert recipe.ingredients[0].price_uom_id == kilograms
    assert result['estimated_cost'] == pytest.approx(0.88)
