"""A customer's minimum shelf life left: short-dated records stay off their WZ."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from tests.integration._shelf import put_on_shelf, run_in_async_session, shelf_keeper

from ._scene import API, order_of, read, ship, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _record(
    engine: AsyncEngine,
    db: Session,
    org: Organization,
    product: ProductTemplate,
    shelf: StorageLocation,
    days_left: int,
) -> uuid.UUID:
    """Ten on the shelf, expiring in *days_left* days."""

    async def _put(session: AsyncSession) -> uuid.UUID:
        keeper = await shelf_keeper(session, org.id)
        return (
            await put_on_shelf(
                session,
                keeper,
                product,
                shelf.id,
                Decimal('10'),
                expiry_date=date.today() + timedelta(days=days_left),
            )
        ).id

    db.commit()
    record = run_in_async_session(engine, _put)
    db.expire_all()
    return record


class TestACustomerGetsNoGoodsThatExpireTooSoon:
    def test_their_wz_takes_only_records_with_enough_life_left(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        syrup.shelf_life_days = 100
        # Soonest expiry first, so a draw that ignores the customer takes `soon`.
        syrup.removal_strategy = 'FEFO'
        db_session.commit()
        soon = _record(
            async_engine_fixture, db_session, sales_org, syrup, shelf, days_left=20
        )
        late = _record(
            async_engine_fixture, db_session, sales_org, syrup, shelf, days_left=90
        )
        terms = client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'min_shelf_life_percent': 60},
        )
        assert terms.status_code == 200, terms.text

        order = order_of(client, headers, customer, [stock_line(syrup, '15')])

        [line] = order['lines']
        assert line['reserve_state'] == 'partial'
        assert line['quantity_reserved'] == '10.000'
        assert line['short_dated'] == '5.000'

        ship(client, headers, order)

        db_session.expire_all()
        short, lasting = (db_session.get(Item, record) for record in (soon, late))
        assert short is not None and short.quantity == Decimal('10')
        assert lasting is None or lasting.quantity == Decimal('0')
        assert read(client, headers, order['id'])['lines'][0]['short_dated'] == '5.000'

    def test_a_price_edit_keeps_the_shelf_life_rule_on_the_wz(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        syrup.shelf_life_days = 100
        syrup.removal_strategy = 'FEFO'
        db_session.commit()
        soon = _record(
            async_engine_fixture, db_session, sales_org, syrup, shelf, days_left=20
        )
        late = _record(
            async_engine_fixture, db_session, sales_org, syrup, shelf, days_left=90
        )
        terms = client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'min_shelf_life_percent': 60},
        )
        assert terms.status_code == 200, terms.text

        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        saved = client.patch(
            f'{API}/orders/{order["id"]}/lines/{order["lines"][0]["id"]}',
            headers=headers,
            json={'version': order['version'], 'unit_price': '20'},
        )
        assert saved.status_code == 200, saved.text
        ship(client, headers, saved.json())

        db_session.expire_all()
        short, lasting = (db_session.get(Item, record) for record in (soon, late))
        assert short is not None and short.quantity == Decimal('10')
        assert lasting is None or lasting.quantity == Decimal('0')
