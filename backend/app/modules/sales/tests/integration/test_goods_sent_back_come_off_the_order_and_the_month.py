"""A customer's return: the order's shipped quantity and the month's margin go down."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
import time_machine
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.warehouse.tests.integration._documents import complete_document
from tests.integration._shelf import put_on_shelf, run_in_async_session, shelf_keeper

from ._scene import API, DOCUMENTS, order_of, read, ship, stock_line

pytestmark = pytest.mark.integration


def _report(client: TestClient, headers: dict[str, str], day: date) -> dict[str, Any]:
    response = client.get(
        f'{API}/report',
        headers=headers,
        params={'date_from': day.isoformat(), 'date_to': day.isoformat()},
    )
    assert response.status_code == 200, response.text
    totals: dict[str, Any] = response.json()['totals']
    return totals


class TestGoodsSentBackComeOffTheOrderAndTheMonth:
    def test_the_return_lowers_what_shipped_and_the_month_it_comes_back_in(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
        frozen_clock: time_machine.Traveller,
    ) -> None:
        async def _bought(session: Any) -> None:
            keeper = await shelf_keeper(session, sales_org.id)
            await put_on_shelf(
                session,
                keeper,
                syrup,
                shelf.id,
                Decimal('50'),
                purchase_price='8.00',
                currency='EUR',
            )

        run_in_async_session(async_engine_fixture, _bought)
        boss = h.create_user(sales_org, email='boss@example.com', role='manager')
        headers = h.get_auth_headers(sales_user)
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order)
        shipped_on = date.today()

        frozen_clock.shift(timedelta(days=40))
        headers = h.get_auth_headers(sales_user)
        manager = h.get_auth_headers(boss)
        order = read(client, headers, order['id'])
        answer = client.post(
            f'{API}/orders/{order["id"]}/returns',
            headers=headers,
            json={
                'version': order['version'],
                'reason_code': 'WRONG_ITEM',
                'lines': [{'line_id': order['lines'][0]['id'], 'quantity': '4'}],
            },
        )
        assert answer.status_code == 201, answer.text

        waiting = answer.json()
        assert waiting['lines'][0]['quantity_shipped'] == '10.000'
        [back] = [d for d in waiting['documents'] if d['state'] == 'return_expected']

        complete_document(client, headers, back['document_id'])

        order = read(client, headers, order['id'])
        line = order['lines'][0]
        assert line['quantity_shipped'] == '6.000'
        assert line['quantity_returned'] == '4.000'
        assert [d['state'] for d in order['documents']] == ['shipped', 'returned']
        sent = _report(client, manager, shipped_on)
        assert (sent['sales'], sent['margin']) == ('115.00', '35.00')
        came_back = _report(client, manager, date.today())
        assert (came_back['sales'], came_back['margin']) == ('-46.00', '-14.00')

    def test_more_than_was_shipped_cannot_come_back(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order)
        order = read(client, headers, order['id'])

        refused = client.post(
            f'{API}/orders/{order["id"]}/returns',
            headers=headers,
            json={
                'version': order['version'],
                'reason_code': 'WRONG_ITEM',
                'lines': [{'line_id': order['lines'][0]['id'], 'quantity': '11'}],
            },
        )

        assert refused.status_code == 400, refused.text
        assert 'Raspberry syrup' in refused.json()['detail']['message']

    def test_a_return_recorded_in_the_warehouse_reaches_the_order(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order)
        [dispatch] = read(client, headers, order['id'])['documents']

        returned = client.post(
            f'{DOCUMENTS}/{dispatch["document_id"]}/return',
            headers=headers,
            json={
                'reason_code': 'WRONG_ITEM',
                'lines': [{'original_line_number': 1, 'return_quantity': '4'}],
            },
        )

        assert returned.status_code == 201, returned.text
        documents = read(client, headers, order['id'])['documents']
        assert returned.json()['id'] in [d['document_id'] for d in documents]
