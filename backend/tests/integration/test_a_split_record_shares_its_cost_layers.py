"""Two records split from one share its receipt's cost, piece by piece.

Opening one package out of several leaves a sealed record and an opened one,
both holding what a single receipt brought in. Each keeps its share of the
receipt's cost layer: a corrected price restates one record's stock, a cost
that arrives late lands on every piece, and the reports that net a returned
outflow keep reading what the goods came back at.
"""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemUpdateDTO, UserContextDTO
from app.core.public_api import core_api
from app.models.item import Item
from app.models.item_history import ItemAction
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.services.analytics._outflow_value import wasted_value_by_item_async
from app.services.items._open_package import use_partially_async
from app.services.valuation_service import ValuationService
from tests.integration._shelf import put_on_shelf

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def _bags(
    db: AsyncSession, org: Organization, user: User, shelf: StorageLocation
) -> tuple[ProductTemplate, Item]:
    org.currency = 'USD'
    template = ProductTemplate(
        organization_id=org.id,
        name=f'Flour {uuid4().hex[:8]}',
        sku=f'FLOUR-{uuid4().hex[:8]}',
        uom_id=await db.scalar(text("SELECT id FROM uoms WHERE symbol = 'pcs'")),
    )
    db.add(template)
    await db.flush()
    item = await put_on_shelf(
        db, user, template, shelf.id, Decimal('4'), purchase_price='2.00'
    )
    await db.flush()
    return template, item


async def _layers(
    db: AsyncSession, template: ProductTemplate
) -> dict[UUID | None, StockValuationLayer]:
    rows = await db.scalars(
        select(StockValuationLayer).where(
            StockValuationLayer.product_template_id == template.id,
            StockValuationLayer.direction == 'IN',
        )
    )
    return {row.item_id: row for row in rows}


async def test_an_opened_package_and_the_sealed_ones_are_corrected_apart(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    org = async_test_household
    user = UserContextDTO(id=async_test_user.id, organization_id=org.id, role='admin')
    template, sealed = await _bags(
        db, org, async_test_user, async_test_storage_location
    )
    opened = await use_partially_async(db, sealed, user, left=None)
    assert opened.id != sealed.id

    await core_api.items.update_async(
        db, org.id, sealed.id, ItemUpdateDTO(purchase_price=Decimal('5')), user
    )
    layers = await _layers(db, template)
    assert (layers[sealed.id].remaining_qty, layers[sealed.id].total_value) == (3, 15)
    assert (layers[opened.id].remaining_qty, layers[opened.id].total_value) == (1, 2)

    await core_api.items.update_async(
        db, org.id, opened.id, ItemUpdateDTO(purchase_price=Decimal('7')), user
    )
    layers = await _layers(db, template)
    assert layers[sealed.id].total_value == 15
    assert layers[opened.id].total_value == 7


async def test_a_late_cost_reaches_every_piece_of_a_split_receipt(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    org = async_test_household
    user = UserContextDTO(id=async_test_user.id, organization_id=org.id, role='admin')
    template, sealed = await _bags(
        db, org, async_test_user, async_test_storage_location
    )
    named = (await _layers(db, template))[sealed.id].id
    opened = await use_partially_async(db, sealed, user, left=None)
    # The layer the caller names is used up; the piece split off it is not.
    await ValuationService.post_delivery_by_id_async(
        db, org.id, template.id, Decimal('3'), reverses_layer_id=named
    )

    placed = await core_api.valuation.add_value_to_layer_async(
        db, org.id, named, Decimal('8.00'), user=user
    )

    assert placed == Decimal('2.00')
    layers = await _layers(db, template)
    assert layers[sealed.id].remaining_qty == 0
    assert layers[opened.id].unit_cost == Decimal('4.00')


async def test_a_corrected_price_leaves_a_taken_back_write_off_at_zero(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    org = async_test_household
    user = UserContextDTO(id=async_test_user.id, organization_id=org.id, role='admin')
    template, item = await _bags(db, org, async_test_user, async_test_storage_location)
    # Two of the four bags written off and given back: both layers name the
    # record and the reason.
    for direction, remaining in (('OUT', '0'), ('IN', '2')):
        db.add(
            StockValuationLayer(
                organization_id=org.id,
                product_template_id=template.id,
                item_id=item.id,
                quantity=Decimal('2'),
                remaining_qty=Decimal(remaining),
                unit_cost=Decimal('2.00'),
                total_value=Decimal('4.00'),
                direction=direction,
                reason=ItemAction.DISPOSED.value,
            )
        )
    await db.flush()
    since = item.created_at - timedelta(days=1)

    await core_api.items.update_async(
        db, org.id, item.id, ItemUpdateDTO(purchase_price=Decimal('200')), user
    )
    await use_partially_async(db, item, user, left=None)

    wasted = await wasted_value_by_item_async(db, org.id, since)
    assert wasted.get(item.id, Decimal('0')) == 0
