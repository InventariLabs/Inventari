"""An amount taken off a record may be said in another unit of the same kind.

The server turns it into the record's unit exactly, or refuses: the stock
number, the movement and the history all carry what left in the record's unit.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.testing import auth_headers_for
from app.models.item import Item
from app.models.item_history import ItemHistory
from app.models.stock_move import StockMove
from app.models.uom import Uom
from app.schemas.item import ItemCreate
from app.services.items import create_item

ON_HAND = Decimal('10.07')


async def _unit(db: AsyncSession, symbol: str) -> UUID:
    found = await db.scalar(select(Uom.id).where(Uom.symbol == symbol))
    assert found is not None, f'{symbol} is not seeded'
    return found


@pytest.fixture
async def record(
    real_async_db_session: AsyncSession, async_test_storage_location, async_test_user
):
    """Make a record of 10.07 in the unit asked for, or in none."""

    async def make(symbol: str | None = 'kg') -> UUID:
        db = real_async_db_session
        item = await create_item(
            db,
            ItemCreate(
                name='White sugar',
                location_id=async_test_storage_location.id,
                quantity=ON_HAND,
                uom_id=await _unit(db, symbol or 'kg'),
            ),
            async_test_user,
        )
        item_id = item.id
        if symbol is None:
            # Older records name no unit; a new one is given pieces.
            await db.execute(update(Item).where(Item.id == item_id).values(uom_id=None))
        await db.commit()
        return item_id

    return make


@pytest.fixture
def take(real_async_client: AsyncClient, async_test_user):
    headers = auth_headers_for(async_test_user)

    async def send(item_id: UUID, door: str = 'consume', **body: object) -> Response:
        if door == 'discard':
            body.setdefault('reason', 'EXPIRED')
        return await real_async_client.patch(
            f'/api/v1/items/{item_id}/{door}', json=body, headers=headers
        )

    return send


async def _on_hand(db: AsyncSession, item_id: UUID) -> Decimal:
    await db.rollback()  # read what the request committed
    quantity = await db.scalar(select(Item.quantity).where(Item.id == item_id))
    assert quantity is not None
    return quantity


@pytest.mark.integration
@pytest.mark.asyncio
class TestStockTakenOffInANamedUnit:
    @pytest.mark.parametrize('door', ['consume', 'discard'])
    async def test_grams_leave_a_record_kept_in_kilograms(
        self, real_async_db_session, record, take, door
    ) -> None:
        db = real_async_db_session
        item_id = await record()

        response = await take(
            item_id, door, quantity=300, uom_id=str(await _unit(db, 'g'))
        )

        assert response.status_code == 200, response.text
        assert await _on_hand(db, item_id) == Decimal('9.77')
        moved = list(
            await db.scalars(select(StockMove.quantity).order_by(StockMove.created_at))
        )
        assert moved[-1] == Decimal('0.3')
        history = list(
            await db.scalars(
                select(ItemHistory.changes).where(ItemHistory.item_id == item_id)
            )
        )
        assert [d['qty'] for d in history if d and 'old' in d] == ['0.3']

    async def test_adding_the_amount_back_restores_the_record(
        self, real_async_db_session, record, take, real_async_client, async_test_user
    ) -> None:
        db = real_async_db_session
        item_id = await record()
        await take(item_id, quantity=300, uom_id=str(await _unit(db, 'g')))

        response = await real_async_client.patch(
            f'/api/v1/items/{item_id}/add',
            json={'quantity': 0.3},
            headers=auth_headers_for(async_test_user),
        )

        assert response.status_code == 200, response.text
        assert await _on_hand(db, item_id) == ON_HAND

    async def test_an_amount_in_the_records_own_unit_needs_no_unit(
        self, real_async_db_session, record, take
    ) -> None:
        item_id = await record()

        response = await take(item_id, quantity=0.3)

        assert response.status_code == 200, response.text
        assert await _on_hand(real_async_db_session, item_id) == Decimal('9.77')

    @pytest.mark.parametrize(
        ('symbol', 'quantity', 'unit', 'says'),
        [
            # A volume has nothing to do with a weight.
            ('kg', 1, 'l', 'cannot be converted'),
            # More than the 10 070 g there are.
            ('kg', 10071, 'g', 'Not enough stock'),
            # 0.0005 kg and 0.453592 kg: finer than the record keeps.
            ('kg', 0.5, 'g', 'decimal place'),
            ('kg', 1, 'lb', 'decimal place'),
            (None, 1, 'g', 'has no unit'),
        ],
    )
    async def test_what_cannot_leave_is_refused_and_nothing_moves(
        self, real_async_db_session, record, take, symbol, quantity, unit, says
    ) -> None:
        db = real_async_db_session
        item_id = await record(symbol)

        response = await take(
            item_id, quantity=quantity, uom_id=str(await _unit(db, unit))
        )

        assert response.status_code == 400, response.text
        assert says in response.text
        assert await _on_hand(db, item_id) == ON_HAND
