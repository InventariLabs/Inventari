"""Two people adding one unit to one record leave it two higher.

"Add 1 unit" sends the step, as "Remove 1 unit" does, and the step is added
to the number read under the record's lock. Two adds that both read the
record before either locked it would otherwise each write the same figure
one higher, and the record would end one up where two units arrived.

The race is forced: each request is held after it has read the record until
the other has read it too. The requests travel through the endpoint.
"""

from __future__ import annotations

import asyncio
import contextlib
from decimal import Decimal
from typing import Any

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import _items_actions
from app.core.testing import auth_headers_for
from app.models.item import Item
from app.models.stock_move import StockMove
from tests.integration._shelf import put_on_shelf

from ._core_api_helpers import make_template


def _hold_until_both_read(monkeypatch: pytest.MonkeyPatch) -> None:
    """Hold each request after it has read the record until the other has."""
    original = _items_actions.get_item_or_404_async
    barrier = asyncio.Barrier(2)

    async def held(*args: Any, **kwargs: Any) -> Any:
        record = await original(*args, **kwargs)
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(barrier.wait(), timeout=2)
        return record

    monkeypatch.setattr(_items_actions, 'get_item_or_404_async', held)


@pytest.mark.integration
@pytest.mark.asyncio
class TestTwoAddsOfOneUnit:
    async def test_the_record_ends_two_higher(
        self,
        real_async_db_session: AsyncSession,
        real_async_client: AsyncClient,
        async_test_household,
        async_test_storage_location,
        async_test_user,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        db = real_async_db_session
        org_id = async_test_household.id
        location_id = async_test_storage_location.id
        template = await db.run_sync(
            lambda s: make_template(s, org_id, name='Tinned tomatoes')
        )
        item = await put_on_shelf(db, async_test_user, template, location_id, 10)
        item_id = item.id
        await db.commit()
        _hold_until_both_read(monkeypatch)

        async def add_one() -> Response:
            return await real_async_client.patch(
                f'/api/v1/items/{item_id}/add',
                json={'quantity': 1},
                headers=auth_headers_for(async_test_user),
            )

        responses = await asyncio.gather(add_one(), add_one())

        assert [r.status_code for r in responses] == [200, 200], [
            r.text for r in responses
        ]
        await db.rollback()  # read the committed state, not this session's
        quantity = await db.scalar(select(Item.quantity).where(Item.id == item_id))
        assert quantity == Decimal('12'), f'two adds of one left {quantity}'
        arrived, left = [
            await db.scalar(
                select(func.coalesce(func.sum(StockMove.quantity), 0)).where(
                    StockMove.organization_id == org_id,
                    StockMove.product_template_id == template.id,
                    column == location_id,
                )
            )
            for column in (StockMove.to_location_id, StockMove.from_location_id)
        ]
        assert arrived - left == Decimal('12')

    async def test_a_step_is_refused_in_a_place_where_stock_is_not_counted(
        self,
        real_async_db_session: AsyncSession,
        real_async_client: AsyncClient,
        async_test_household,
        async_test_storage_location,
        async_test_user,
    ) -> None:
        """A used-up record stands in the Consumed place: no unit lands there."""
        db = real_async_db_session
        org_id = async_test_household.id
        template = await db.run_sync(lambda s: make_template(s, org_id, name='Yeast'))
        item = await put_on_shelf(
            db, async_test_user, template, async_test_storage_location.id, 1
        )
        item_id = item.id
        await db.commit()
        used_up = await real_async_client.patch(
            f'/api/v1/items/{item_id}/consume',
            json={'quantity': 1},
            headers=auth_headers_for(async_test_user),
        )
        assert used_up.status_code == 200, used_up.text

        response = await real_async_client.patch(
            f'/api/v1/items/{item_id}/add',
            json={'quantity': 1},
            headers=auth_headers_for(async_test_user),
        )

        assert response.status_code == 400, response.text
        await db.rollback()
        quantity = await db.scalar(select(Item.quantity).where(Item.id == item_id))
        assert quantity == Decimal('0')
