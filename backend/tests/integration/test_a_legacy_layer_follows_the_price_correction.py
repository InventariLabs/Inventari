"""Receipts that name no record still follow their record's price change.

A record's purchase price reaches the stock already on hand through the
receipt layers behind it. Layers written before receipts carried the record
id or posted straight from a module receipt carry neither that id nor a
document line, so the record's correction has to reach them too. The record
they belong to is found by its rate or by being the product's only record,
and the link is written onto the layer.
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
    quantity: str = '500',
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
        Decimal(quantity),
        purchase_price=price,
    )
    await db.flush()
    return template, item


async def _layers(
    db: AsyncSession, template: ProductTemplate
) -> list[StockValuationLayer]:
    return list(
        (
            await db.scalars(
                select(StockValuationLayer)
                .where(
                    StockValuationLayer.organization_id == template.organization_id,
                    StockValuationLayer.product_template_id == template.id,
                    StockValuationLayer.direction == 'IN',
                    StockValuationLayer.remaining_qty > 0,
                )
                .order_by(StockValuationLayer.unit_cost)
            )
        ).all()
    )


async def test_an_old_layer_with_no_record_link_follows_the_price_correction(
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
    (layer,) = await _layers(db, template)
    # No record id on the layer and no document line to find one through:
    # the correction reaches the layer by its record's old rate or because the
    # record is the product's only one.
    layer.item_id = None
    layer.document_line_id = None
    await db.flush()
    recipe = Recipe(
        organization_id=org.id,
        created_by=async_test_user.id,
        name='Legacy candle',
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

    await core_api.items.update_async(
        db,
        org.id,
        item.id,
        ItemUpdateDTO(purchase_price=Decimal('0.16')),
        _user_context(async_test_user),
    )
    await db.flush()

    (layer,) = await _layers(db, template)
    assert layer.item_id == item.id
    assert layer.unit_cost == Decimal('0.16')
    assert layer.total_value == Decimal('80.00')
    estimate = await core_api.valuation.estimate_unit_cost_async(
        db, org.id, [template.id]
    )
    assert estimate[template.id].unit_cost == Decimal('0.16')
    cost = await get_recipe_cost(db, recipe, org.id, servings=1)
    assert cost['estimated_cost'] == pytest.approx(38.40)


async def test_an_old_layer_at_another_records_price_is_left_alone(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    org = async_test_household
    org.currency = 'USD'
    dear_template, dear = await _priced_stock(
        db,
        org,
        async_test_user,
        async_test_storage_location,
        '17.00',
        quantity='25',
    )
    cheap = await put_on_shelf(
        db,
        async_test_user,
        dear_template,
        async_test_storage_location.id,
        Decimal('10'),
        purchase_price='1.00',
    )
    await db.flush()
    layers = await _layers(db, dear_template)
    assert [layer.unit_cost for layer in layers] == [Decimal('1.00'), Decimal('17.00')]
    for layer in layers:
        layer.item_id = None
        layer.document_line_id = None
    await db.flush()

    await core_api.items.update_async(
        db,
        org.id,
        dear.id,
        ItemUpdateDTO(purchase_price=Decimal('18.00')),
        _user_context(async_test_user),
    )
    await db.flush()

    layers = await _layers(db, dear_template)
    by_cost = {layer.unit_cost: layer for layer in layers}
    assert set(by_cost) == {Decimal('18.00'), Decimal('1.00')}
    assert by_cost[Decimal('18.00')].total_value == Decimal('450.00')
    assert by_cost[Decimal('18.00')].item_id == dear.id
    assert by_cost[Decimal('1.00')].total_value == Decimal('10.00')
    assert by_cost[Decimal('1.00')].item_id is None
    assert cheap.template_id == dear_template.id


async def test_two_records_at_one_price_each_restate_their_own_share(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    org = async_test_household
    org.currency = 'USD'
    template, first = await _priced_stock(
        db, org, async_test_user, async_test_storage_location, '0.16', quantity='10'
    )
    # One layer of ten units behind two records of three and seven, both at
    # the layer's price, and nothing on the layer naming either.
    (layer,) = await _layers(db, template)
    layer.item_id = None
    first.quantity = Decimal('3')
    second = Item(
        organization_id=org.id,
        storage_location_id=async_test_storage_location.id,
        name=template.name,
        template_id=template.id,
        uom_id=first.uom_id,
        quantity=Decimal('7'),
        purchase_price=Decimal('0.16'),
        currency='USD',
    )
    db.add(second)
    await db.flush()

    # A quantity raised in the same edit is new stock, not a larger claim.
    await core_api.items.update_async(
        db,
        org.id,
        first.id,
        ItemUpdateDTO(purchase_price=Decimal('160'), quantity=Decimal('5')),
        _user_context(async_test_user),
    )
    await db.flush()
    held = [
        (layer.item_id, layer.remaining_qty, layer.unit_cost, layer.total_value)
        for layer in await _layers(db, template)
    ]
    assert (None, Decimal('7'), Decimal('0.16'), Decimal('1.12')) in held
    assert (first.id, Decimal('3'), Decimal('160'), Decimal('480.00')) in held

    await core_api.items.update_async(
        db,
        org.id,
        second.id,
        ItemUpdateDTO(purchase_price=Decimal('100')),
        _user_context(async_test_user),
    )
    await db.flush()
    held = [
        (layer.item_id, layer.remaining_qty, layer.unit_cost, layer.total_value)
        for layer in await _layers(db, template)
    ]
    assert (second.id, Decimal('7'), Decimal('100'), Decimal('700.00')) in held
    assert (first.id, Decimal('3'), Decimal('160'), Decimal('480.00')) in held


async def test_a_receipt_posted_with_its_record_follows_the_price_correction(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    org = async_test_household
    org.currency = 'USD'
    template, item = await _priced_stock(
        db,
        org,
        async_test_user,
        async_test_storage_location,
        '2.00',
        quantity='5',
    )
    await core_api.valuation.record_receipt_async(
        db,
        org.id,
        template.id,
        Decimal('5'),
        Decimal('3.00'),
        internal=True,
        item_id=item.id,
    )
    await db.flush()
    added = (
        await db.scalars(
            select(StockValuationLayer).where(
                StockValuationLayer.organization_id == org.id,
                StockValuationLayer.product_template_id == template.id,
                StockValuationLayer.unit_cost == Decimal('3.00'),
            )
        )
    ).one()
    assert added.item_id == item.id

    await core_api.items.update_async(
        db,
        org.id,
        item.id,
        ItemUpdateDTO(purchase_price=Decimal('4.00')),
        _user_context(async_test_user),
    )
    await db.flush()

    layers = await _layers(db, template)
    assert {(layer.unit_cost, layer.total_value) for layer in layers} == {
        (Decimal('4.00'), Decimal('20.00')),
        (Decimal('5.00'), Decimal('25.00')),
    }
