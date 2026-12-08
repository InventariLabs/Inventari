"""A recipe line written in a household measure costs by the conversion table.

"2 łyżki mąki" has no factor that reaches the shelf: a tablespoon is a
volume and flour is kept in grams, and how many grams it is depends on the
flour. The conversion table states exactly that, so the cost reads the line
through the ingredient's row instead of reporting it as unpriced.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from app.modules.recipes._availability import get_recipe_availability
from app.modules.recipes._schemas_admin import UnitConversionSchema
from app.modules.recipes.cost_service import get_recipe_cost
from app.modules.recipes.models.recipe import Recipe, RecipeIngredient
from app.modules.recipes.unit_conversion_service import create_conversion
from app.seed_profiles._uom_data import (
    UOM_CATEGORIES_HOUSEHOLD,
    UOM_UNITS_HOUSEHOLD,
    UOM_UNITS_US_KITCHEN,
)
from app.seed_profiles.base import seed_uom
from app.services.valuation_service import ValuationService
from tests.integration._shelf import anchor_pending_records

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def _tablespoon(db: AsyncSession) -> Uom:
    """The food profile's tablespoon, seeded into the test installation."""
    await db.run_sync(
        lambda session: seed_uom(
            session,
            units=[*UOM_UNITS_US_KITCHEN, *UOM_UNITS_HOUSEHOLD],
            categories=UOM_CATEGORIES_HOUSEHOLD,
            commit=False,
        )
    )
    uom = await db.scalar(select(Uom).where(Uom.symbol == 'tbsp'))
    assert uom is not None, 'the food profile seeds the tablespoon'
    return uom


async def _recipe(
    db: AsyncSession,
    org: Organization,
    user: User,
    ingredient: RecipeIngredient,
) -> Recipe:
    recipe = Recipe(
        organization_id=org.id,
        created_by=user.id,
        name=f'Household measure {uuid4().hex[:6]}',
        servings=1,
        ingredients=[ingredient],
    )
    db.add(recipe)
    await db.commit()
    return recipe


async def _flour_on_the_shelf(
    db: AsyncSession, org: Organization, user: User
) -> ProductTemplate:
    """Flour stocked in grams at 4 a kilogram."""
    gram = await db.scalar(select(Uom).where(Uom.symbol == 'g'))
    assert gram is not None, 'the system unit "g" is seeded'
    template = ProductTemplate(
        organization_id=org.id,
        name='Mąka żytnia razowa',
        sku=f'SKU-HOUSEHOLD-{uuid4().hex[:8]}',
        uom_id=gram.id,
    )
    db.add(template)
    await db.flush()
    shelf = StorageLocation(
        organization_id=org.id,
        created_by=user.id,
        name=f'Shelf {uuid4().hex[:8]}',
    )
    db.add(shelf)
    await db.flush()
    db.add(
        Item(
            organization_id=org.id,
            storage_location_id=shelf.id,
            template_id=template.id,
            name=template.name,
            uom_id=gram.id,
            quantity=Decimal('1000'),
        )
    )
    await db.run_sync(anchor_pending_records)
    await ValuationService._record_receipt_async(
        db, template, Decimal('1000'), Decimal('0.004'), org.id
    )
    return template


async def test_two_tablespoons_of_flour_cost_nineteen_grams_worth(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    db = real_async_db_session
    tablespoon = await _tablespoon(db)
    template = await _flour_on_the_shelf(db, async_test_household, async_test_user)
    await create_conversion(
        db,
        organization_id=async_test_household.id,
        ingredient_key=None,
        ingredient_name='Mąka żytnia razowa',
        source_unit='łyżka',
        metric_quantity=Decimal('9.5'),
        metric_unit='g',
    )
    recipe = await _recipe(
        db,
        async_test_household,
        async_test_user,
        RecipeIngredient(
            name='Mąka żytnia razowa',
            quantity=Decimal('2'),
            uom_id=tablespoon.id,
            template_id=template.id,
        ),
    )

    result = await get_recipe_cost(db, recipe, async_test_household.id, servings=1)

    # 2 łyżki × 9,5 g = 19 g, at 4 zł a kilogram.
    assert result['estimated_cost'] == 0.08
    assert result['missing_cost_ingredients'] == []
    assert result['ingredients'][0]['quantity'] == 2.0
    assert result['ingredients'][0]['uom'] == 'tbsp'


async def test_a_bracketed_row_answers_the_name_a_cook_types(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    """The row's spelling must not be the only one the table answers.

    A catalogue writes "Mąka (pszenna)" and a cook types "Mąka pszenna".
    The picker offers the tablespoon for the line, so the saved recipe reads
    it through the same row — availability and cost both.
    """
    db = real_async_db_session
    tablespoon = await _tablespoon(db)
    template = await _flour_on_the_shelf(db, async_test_household, async_test_user)
    await create_conversion(
        db,
        organization_id=async_test_household.id,
        ingredient_key=None,
        ingredient_name='Mąka (pszenna)',
        source_unit='łyżka',
        metric_quantity=Decimal('9.5'),
        metric_unit='g',
    )
    recipe = await _recipe(
        db,
        async_test_household,
        async_test_user,
        RecipeIngredient(
            name='Mąka pszenna',
            quantity=Decimal('2'),
            uom_id=tablespoon.id,
            template_id=template.id,
        ),
    )

    availability = await get_recipe_availability(db, recipe, async_test_household.id, 1)
    assert availability.ingredients[0].status == 'available'

    result = await get_recipe_cost(db, recipe, async_test_household.id, servings=1)

    assert result['estimated_cost'] == 0.08
    assert result['missing_cost_ingredients'] == []


async def test_without_a_row_the_tablespoon_line_is_unpriced(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    """The row is what makes the line costable, not the unit's own volume."""
    db = real_async_db_session
    tablespoon = await _tablespoon(db)
    template = await _flour_on_the_shelf(db, async_test_household, async_test_user)
    recipe = await _recipe(
        db,
        async_test_household,
        async_test_user,
        RecipeIngredient(
            name='Mąka żytnia razowa',
            quantity=Decimal('2'),
            uom_id=tablespoon.id,
            template_id=template.id,
        ),
    )

    result = await get_recipe_cost(db, recipe, async_test_household.id, servings=1)

    assert result['estimated_cost'] is None
    assert result['missing_cost_ingredients'] == ['Mąka żytnia razowa']


async def test_a_row_needs_no_english_key_its_name_is_the_key(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
) -> None:
    """The form asks for one name, and the row is stored under it."""
    conversion = await create_conversion(
        real_async_db_session,
        organization_id=async_test_household.id,
        ingredient_key=None,
        ingredient_name='Mąka żytnia razowa',
        source_unit='łyżka',
        metric_quantity=Decimal('9.5'),
        metric_unit='g',
    )

    assert conversion.ingredient_key == 'maka zytnia razowa'
    # The unit is stored as the catalogue's symbol, so the same unit typed in
    # any of its spellings lands on one row for the line's picker.
    assert conversion.source_unit == 'tbsp'
    # The answer states the symbol too: the client matches a seeded row
    # ("tablespoon") and its own row ("tbsp") through this field.
    payload = UnitConversionSchema.model_validate(conversion).model_dump()
    assert payload['source_unit_symbol'] == 'tbsp'
