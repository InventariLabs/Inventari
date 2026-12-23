"""To do reads the open orders together, not one order and one line at a time.

Each round adds an order whose WZ is in the warehouse's work, one whose goods
have just arrived, one that is late with nothing to hold and one a customer
sent, each for a customer and a product of its own. Three rounds and nine are
answered with the same number of statements.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from tests.integration._query_count import read_todo

from ..conftest import stock_of
from ._customer_door import submit
from ._scene import API, order_of, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def test_more_open_orders_cost_to_do_no_more_statements(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    sales_org: Organization,
    sales_user: User,
    shelf: StorageLocation,
    priced: dict[str, Any],
) -> None:
    yesterday = (date.today() - timedelta(days=1)).isoformat()

    def _product(name: str) -> ProductTemplate:
        product = h.create_template(sales_org, name=name, sku=name)
        response = client.put(
            f'{API}/prices/base/{product.id}', headers=headers, json={'price': '3'}
        )
        assert response.status_code == 200, response.text
        return product

    def _round(number: int) -> None:
        customer: Partner = h.create_partner(
            sales_org, sales_user, name=f'Customer {number}', type='CUSTOMER'
        )
        held = _product(f'HELD-{number}')
        stock_of(async_engine_fixture, db_session, sales_org, held, shelf, '100')
        order_of(client, headers, customer, [stock_line(held, '10')])

        arriving = _product(f'ARRIVING-{number}')
        order_of(client, headers, customer, [stock_line(arriving, '5')])
        stock_of(async_engine_fixture, db_session, sales_org, arriving, shelf, '100')

        missing = _product(f'MISSING-{number}')
        order_of(
            client,
            headers,
            customer,
            [stock_line(missing, '5')],
            promised_date=yesterday,
        )
        db_session.commit()
        submit(async_engine_fixture, sales_org, customer, (held, '1'))

    for number in range(3):
        _round(number)
    read_todo(client, headers, async_engine_fixture, date.today())
    three, first = read_todo(client, headers, async_engine_fixture, date.today())

    for number in range(3, 9):
        _round(number)
    nine, second = read_todo(client, headers, async_engine_fixture, date.today())

    for body, rounds in ((first, 3), (second, 9)):
        kinds = [item['kind'] for item in body['work_items']['items']]
        assert {kind: kinds.count(kind) for kind in set(kinds)} == {
            'ship': rounds,
            'sales_arrived': rounds,
            'sales_late': rounds,
            'sales_confirm': rounds,
        }
        assert body['outbound']['total'] == rounds
    assert nine == three
