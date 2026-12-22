"""Correcting a product's purchase price reaches the stock already on hand.

A price typed on a record opens its cost layer at that rate. Correcting the
rate afterwards left that layer — and every reader of it: stock value, a
recipe's "from stock" price, a batch's material cost — at the old figure,
while the record's page showed the new one.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemUpdateDTO, UserContextDTO
from app.core.public_api import core_api
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.recipes.cost_service import get_recipe_cost
from app.modules.recipes.models.recipe import Recipe, RecipeIngredient
from app.schemas.item import ItemBulkUpdate, ItemUpdate
from app.services.items._bulk_update import bulk_update_items
from tests.integration._shelf import put_on_shelf

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


def _user_context(user: User) -> UserContextDTO:
    return UserContextDTO(
        id=user.id,
        organization_id=user.organization_id,
        role='admin',
    )


async def _priced_stock(
    db: AsyncSession,
    org: Organization,
    user: User,
    location: StorageLocation,
    price: str,
    *,
    uom_id: UUID | None = None,
) -> tuple[ProductTemplate, Item]:
    template = ProductTemplate(
        organization_id=org.id,
        name=f'Oil {uuid4().hex[:8]}',
        sku=f'OIL-{uuid4().hex[:8]}',
        uom_id=uom_id,
    )
    db.add(template)
    await db.flush()
    item = await put_on_shelf(
        db,
        user,
        template,
        location.id,
        Decimal('500'),
        purchase_price=price,
    )
    await db.flush()
    return template, item


async def _layer(db: AsyncSession, template: ProductTemplate) -> StockValuationLayer:
    return (
        await db.scalars(
            select(StockValuationLayer).where(
                StockValuationLayer.organization_id == template.organization_id,
                StockValuationLayer.product_template_id == template.id,
                StockValuationLayer.direction == 'IN',
            )
        )
    ).one()


async def test_a_corrected_price_restates_the_stock_and_the_estimate(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    org = async_test_household
    org.currency = 'USD'
    template, item = await _priced_stock(
        db, org, async_test_user, async_test_storage_location, '0.00016'
    )
    before = await _layer(db, template)
    assert before.unit_cost == Decimal('0.00016')
    assert before.total_value == Decimal('0.08')

    await core_api.items.update_async(
        db,
        org.id,
        item.id,
        ItemUpdateDTO(purchase_price=Decimal('0.16')),
        _user_context(async_test_user),
    )
    await db.flush()

    layer = await _layer(db, template)
    assert layer.unit_cost == Decimal('0.16')
    assert layer.total_value == Decimal('80.00')
    assert layer.revalued_at is not None
    assert layer.unit_cost_before == Decimal('0.00016')

    estimate = await core_api.valuation.estimate_unit_cost_async(
        db, org.id, [template.id]
    )
    assert estimate[template.id].unit_cost == Decimal('0.16')
    assert estimate[template.id].source == 'layers'
    rate = await core_api.valuation.get_current_rate_async(db, org.id, template.id)
    assert rate == Decimal('0.16')


async def test_a_second_correction_still_reaches_the_stock(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    org = async_test_household
    org.currency = 'USD'
    template, item = await _priced_stock(
        db, org, async_test_user, async_test_storage_location, '0.00016'
    )
    user = _user_context(async_test_user)
    for price in ('0.16', '0.24'):
        await core_api.items.update_async(
            db,
            org.id,
            item.id,
            ItemUpdateDTO(purchase_price=Decimal(price)),
            user,
        )
        await db.flush()
    layer = await _layer(db, template)
    assert layer.unit_cost == Decimal('0.24')
    assert layer.unit_cost_before == Decimal('0.00016')


async def test_a_bulk_price_correction_restates_each_products_stock(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    org = async_test_household
    org.currency = 'USD'
    first = await _priced_stock(
        db, org, async_test_user, async_test_storage_location, '0.00016'
    )
    second = await _priced_stock(
        db, org, async_test_user, async_test_storage_location, '0.00016'
    )
    await db.flush()
    count = await bulk_update_items(
        db,
        ItemBulkUpdate(
            item_ids=[first[1].id, second[1].id],
            update_data=ItemUpdate(purchase_price=Decimal('0.16')),
        ),
        _user_context(async_test_user),
    )
    assert count == 2
    for template, _item in (first, second):
        assert (await _layer(db, template)).unit_cost == Decimal('0.16')


async def test_a_recipe_counts_the_oil_at_the_corrected_price(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    org = async_test_household
    org.currency = 'USD'
    millilitre = await db.scalar(text("SELECT id FROM uoms WHERE symbol = 'ml'"))
    assert millilitre is not None
    template, item = await _priced_stock(
        db,
        org,
        async_test_user,
        async_test_storage_location,
        '0.00016',
        uom_id=millilitre,
    )
    recipe = Recipe(
        organization_id=org.id,
        created_by=async_test_user.id,
        name='Lavender candle',
        servings=1,
        ingredients=[
            RecipeIngredient(
                template_id=template.id,
                name=template.name,
                quantity=Decimal('240'),
                uom_id=millilitre,
            )
        ],
    )
    db.add(recipe)
    await db.flush()
    before = await get_recipe_cost(db, recipe, org.id, servings=1)
    assert before['estimated_cost'] == pytest.approx(0.04)

    await core_api.items.update_async(
        db,
        org.id,
        item.id,
        ItemUpdateDTO(purchase_price=Decimal('0.16')),
        _user_context(async_test_user),
    )
    await db.flush()

    after = await get_recipe_cost(db, recipe, org.id, servings=1)
    assert after['estimated_cost'] == pytest.approx(38.40)
    assert after['ingredients'][0]['price_source'] == 'avco'
