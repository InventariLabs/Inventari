"""What shipped and was not paid stays owed when the order ends, and an ended order settles on what shipped."""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API, order_of, read, ship, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.fixture
def manager(h: ModuleTestHelper, sales_org: Organization) -> dict[str, str]:
    user = h.create_user(sales_org, email='boss@example.com', role='manager')
    return h.get_auth_headers(user)


def _report_totals(client: TestClient, headers: dict[str, str]) -> dict[str, Any]:
    today = date.today().isoformat()
    response = client.get(
        f'{API}/report',
        headers=headers,
        params={'date_from': today, 'date_to': today},
    )
    assert response.status_code == 200, response.text
    totals: dict[str, Any] = response.json()['totals']
    return totals


class TestWhatShippedStaysOwedWhenTheOrderEnds:
    def test_what_shipped_stays_owed_after_the_order_is_cancelled(
        self,
        client: TestClient,
        headers: dict[str, str],
        manager: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order, quantity='4')
        cancelled = client.post(
            f'{API}/orders/{order["id"]}/cancel', headers=headers, json={}
        )
        assert cancelled.status_code == 200, cancelled.text
        order = read(client, headers, order['id'])
        assert order['status'] == 'CANCELLED'
        assert order['money']['owed_now'] == '56.58'

        tab = client.get(f'{API}/partners/{customer.id}/sales', headers=headers).json()
        assert tab['owed_now'] == '56.58'

        start = client.get(f'{API}/start', headers=headers).json()
        assert start['counts']['owed_now'] == '56.58'
        assert start['counts']['owed_orders'] == 1
        assert [(row['number'], row['owed_now']) for row in start['owed']] == [
            (order['number'], '56.58')
        ]

        totals = _report_totals(client, manager)
        assert (totals['owed_now'], totals['owing_customers']) == ('56.58', 1)

    def test_a_closed_order_of_services_only_keeps_what_is_owed(
        self,
        client: TestClient,
        headers: dict[str, str],
        manager: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(
            client,
            headers,
            customer,
            [
                {
                    'name': 'Delivery',
                    'is_stock': False,
                    'quantity': '1',
                    'unit_price': '15.00',
                    'tax_rate': '0',
                }
            ],
        )
        closed = client.post(
            f'{API}/orders/{order["id"]}/close',
            headers=headers,
            json={'version': order['version']},
        )
        assert closed.status_code == 200, closed.text
        order = read(client, headers, order['id'])
        assert order['status'] == 'CLOSED'
        assert order['last_shipped_on'] is None
        assert order['money']['owed_now'] == '15.00'

        tab = client.get(f'{API}/partners/{customer.id}/sales', headers=headers).json()
        assert tab['owed_now'] == '15.00'

        start = client.get(f'{API}/start', headers=headers).json()
        assert start['counts']['owed_now'] == '15.00'
        assert start['counts']['owed_orders'] == 1
        assert [(row['number'], row['owed_now']) for row in start['owed']] == [
            (order['number'], '15.00')
        ]

        totals = _report_totals(client, manager)
        assert (totals['owed_now'], totals['owing_customers']) == ('15.00', 1)

    @pytest.mark.parametrize('ending', ['cancel', 'close'])
    def test_an_ended_order_paid_for_what_shipped_is_paid(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        ending: str,
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order, quantity='4')
        payment = client.post(
            f'{API}/orders/{order["id"]}/payments',
            headers=headers,
            json={'amount': '56.58', 'method': 'transfer'},
        )
        assert payment.status_code == 201, payment.text
        if ending == 'cancel':
            ended = client.post(
                f'{API}/orders/{order["id"]}/cancel', headers=headers, json={}
            )
        else:
            ended = client.post(
                f'{API}/orders/{order["id"]}/close',
                headers=headers,
                json={'reason': 'The customer needs no more'},
            )
        assert ended.status_code == 200, ended.text
        body = ended.json()
        assert body['status'] == ('CANCELLED' if ending == 'cancel' else 'CLOSED')
        assert body['money']['paid'] == '56.58'
        assert body['money']['shipped_gross'] == '56.58'
        assert body['money']['owed_now'] == '0.00'
        assert body['money']['balance_to_return'] == '0.00'
        assert body['money']['payment_state'] == 'paid'
