"""A record restated into its card's unit keeps what was paid for it.

Confirmed onto a card kept in another unit, a record takes the card's unit:
its quantity and unit price are converted. The reports read spend as that
price times what the purchases brought in, so the quantities the history
recorded before the conversion are read in the card's unit too.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import status
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemCreateDTO, UserContextDTO
from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper, auth_headers_for, seed_org_storage_types
from app.models.category import Category
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.uom import Uom

pytestmark = pytest.mark.integration

_MODULES = ['core', 'items', 'locations', 'categories', 'stats']


class _Room:
    """One organization, one buyer, one shelf, a category, grams and kilograms."""

    def __init__(self) -> None:
        self.org_id: UUID
        self.user_id: UUID
        self.headers: dict[str, str]
        self.shelf_id: UUID
        self.category_id: UUID
        self.gram_id: UUID
        self.kilogram_id: UUID


async def _room(db: AsyncSession) -> _Room:
    org = Organization(
        name=f'Restated spend {uuid4().hex[:6]}',
        enabled_modules=_MODULES,
        currency='USD',
    )
    db.add(org)
    await db.flush()
    await db.run_sync(lambda session: seed_org_storage_types(session, org.id))
    user = await ModuleTestHelper.create_user_async(
        db, org, email=f'restated_spend_{uuid4().hex[:8]}@test.com'
    )
    room = _Room()
    room.org_id = org.id
    room.user_id = user.id
    room.headers = auth_headers_for(user)

    storage_type = StorageType(
        name='Shelf', type_code=f'SHELF_{uuid4().hex[:6]}', behavior_mode='NONE'
    )
    db.add(storage_type)
    await db.flush()
    shelf = StorageLocation(
        name='Receiving',
        organization_id=org.id,
        storage_type_id=storage_type.id,
        created_by=user.id,
    )
    category = Category(name='Spices', organization_id=org.id)
    db.add_all([shelf, category])
    await db.flush()
    room.shelf_id = shelf.id
    room.category_id = category.id
    for symbol in ('g', 'kg'):
        unit_id = await db.scalar(select(Uom.id).where(Uom.symbol == symbol))
        assert unit_id is not None, f'the seed has no {symbol}'
        if symbol == 'g':
            room.gram_id = unit_id
        else:
            room.kilogram_id = unit_id
    await db.commit()
    return room


async def _buy_grams(db: AsyncSession, room: _Room, name: str = 'Pepper') -> UUID:
    """500 g at 0.01 a gram: five dollars."""
    item = await core_api.items.create_async(
        db,
        room.org_id,
        ItemCreateDTO(
            name=name,
            uom_id=room.gram_id,
            quantity=Decimal('500'),
            purchase_price=Decimal('0.01'),
            currency='USD',
            location_id=room.shelf_id,
            category_id=room.category_id,
        ),
        UserContextDTO(id=room.user_id, organization_id=room.org_id),
    )
    await db.commit()
    return item.id


async def _top_up(db: AsyncSession, room: _Room, item_id: UUID, to: str) -> None:
    updated = await core_api.items.update_quantity_async(
        db,
        room.org_id,
        item_id,
        quantity=Decimal(to),
        user_id=room.user_id,
        history_changes={'purchase': True},
    )
    assert updated is not None
    await db.commit()


async def _card(db: AsyncSession, room: _Room, unit_id: UUID) -> UUID:
    card = ProductTemplate(
        organization_id=room.org_id,
        name=f'Pepper card {uuid4().hex[:6]}',
        sku=f'SKU-{uuid4().hex[:8]}',
        uom_id=unit_id,
    )
    db.add(card)
    await db.commit()
    return card.id


async def _restate(
    db: AsyncSession, room: _Room, item_id: UUID, unit_id: UUID, unit_price: str
) -> None:
    """Confirm the record onto a card kept in *unit_id*."""
    card_id = await _card(db, room, unit_id)
    bound = await core_api.items.bind_template_async(
        db,
        room.org_id,
        item_id,
        card_id,
        user_id=room.user_id,
        unit_confirmed_over_template=True,
    )
    assert bound is not None
    assert bound.purchase_price == Decimal(unit_price)
    await db.commit()


async def _report(client: AsyncClient, room: _Room, path: str) -> dict[str, Any]:
    response = await client.get(f'/api/v1/stats/{path}', headers=room.headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    data: dict[str, Any] = response.json()
    return data


async def _category_spend(client: AsyncClient, room: _Room) -> tuple[float, float]:
    """``(the cost analysis, the spending forecast)`` for the one category."""
    analysis = await _report(client, room, 'cost-analysis')
    forecast = await _report(client, room, 'expense-forecast')
    return (
        analysis['top_expensive_categories'][0]['total_spent'],
        forecast['top_cost_drivers'][0]['total_spent'],
    )


async def test_what_was_bought_before_the_conversion_is_read_in_the_new_unit(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
) -> None:
    db = real_async_db_session
    room = await _room(db)
    item_id = await _buy_grams(db, room)
    await _top_up(db, room, item_id, '800')

    await _restate(db, room, item_id, room.kilogram_id, '10.00')

    assert await _category_spend(real_async_client, room) == (8.0, 8.0)

    # Bought after the conversion, so already in kilograms.
    await _top_up(db, room, item_id, '2.8')

    assert await _category_spend(real_async_client, room) == (28.0, 28.0)


async def test_two_conversions_are_both_applied(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
) -> None:
    """Each quantity is carried through every conversion that came after it."""
    db = real_async_db_session
    room = await _room(db)
    item_id = await _buy_grams(db, room)
    await _restate(db, room, item_id, room.kilogram_id, '10.00')
    await _top_up(db, room, item_id, '1.5')

    await _restate(db, room, item_id, room.gram_id, '0.01')

    assert await _category_spend(real_async_client, room) == (15.0, 15.0)


async def test_a_record_used_up_before_the_conversion_keeps_its_spend(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
) -> None:
    """Nothing is left on the record to work the conversion out from."""
    db = real_async_db_session
    room = await _room(db)
    item_id = await _buy_grams(db, room)
    used = await real_async_client.patch(
        f'/api/v1/items/{item_id}/consume',
        headers=room.headers,
        json={'quantity': 500},
    )
    assert used.status_code == status.HTTP_200_OK, used.text
    # The request wrote the record in a session of its own.
    db.expire_all()

    await _restate(db, room, item_id, room.kilogram_id, '10.00')

    assert await _category_spend(real_async_client, room) == (5.0, 5.0)


async def test_purchase_patterns_read_a_converted_record_in_its_new_unit(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
) -> None:
    db = real_async_db_session
    room = await _room(db)
    for _ in range(2):
        item_id = await _buy_grams(db, room)
        await _restate(db, room, item_id, room.kilogram_id, '10.00')

    patterns = await _report(real_async_client, room, 'purchase-patterns')
    product = patterns['top_recurring_products'][0]
    assert product['total_purchases_last_6_months'] == 2
    assert product['total_spent'] == 10.0
    assert product['avg_quantity'] == 0.5
