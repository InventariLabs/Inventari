"""Shipping follows the WZs, payment follows the records, and neither closes the other."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API, order_of, read, ship, stock_line

pytestmark = pytest.mark.integration


def _pay(
    client: TestClient, headers: dict[str, str], order: dict[str, Any], amount: str
) -> Any:
    return client.post(
        f'{API}/orders/{order["id"]}/payments',
        headers=headers,
        json={'amount': amount, 'method': 'transfer'},
    )


class TestShippingAndPaymentAreKeptApart:
    def test_a_completed_wz_marks_the_order_shipped_and_what_is_owed_follows_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        assert order['money']['owed_now'] == '0.00'
        ship(client, headers, order)
        order = read(client, headers, order['id'])
        assert order['shipping_state'] == 'shipped'
        assert order['lines'][0]['quantity_shipped'] == '10.000'
        assert order['money']['shipped_gross'] == '141.45'
        assert order['money']['owed_now'] == '141.45'
        assert order['money']['payment_state'] == 'unpaid'
        assert order['last_shipped_on'] is not None

    def test_a_short_shipment_leaves_the_order_partly_shipped_and_open(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order, quantity='4')
        order = read(client, headers, order['id'])
        assert order['shipping_state'] == 'partly_shipped'
        assert order['status'] == 'CONFIRMED'
        assert order['lines'][0]['quantity_shipped'] == '4.000'
        # What left is not held: the six still owed are waiting for goods.
        assert order['lines'][0]['reserve_state'] == 'none'
        assert order['money']['owed_now'] == '56.58'

    def test_partial_shipments_owe_what_their_invoice_records_total(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '2', unit_price='10.02')],
        )
        ship(client, headers, order, quantity='1')
        order = read(client, headers, order['id'])
        reserved = client.post(
            f'{API}/orders/{order["id"]}/reserve',
            headers=headers,
            json={'version': order['version']},
        )
        assert reserved.status_code == 200, reserved.text
        ship(client, headers, reserved.json())

        order = read(client, headers, order['id'])
        records = order['invoice_records']
        assert [record['record']['total_gross'] for record in records] == [
            '12.32',
            '12.32',
        ]
        assert order['money']['shipped_gross'] == '24.64'
        assert order['money']['owed_now'] == '24.64'
        paid = _pay(client, headers, order, '24.64')
        assert paid.status_code == 201, paid.text
        order = read(client, headers, order['id'])
        assert order['money']['owed_now'] == '0.00'
        assert order['money']['payment_state'] == 'paid'

    def test_closing_the_rest_is_a_decision_of_a_person(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order, quantity='4')
        closed = client.post(
            f'{API}/orders/{order["id"]}/close',
            headers=headers,
            json={'reason': 'The customer needs no more'},
        )
        assert closed.status_code == 200, closed.text
        body = closed.json()
        assert body['status'] == 'CLOSED'
        assert body['shipping_state'] == 'closed_remainder'
        assert body['ended_reason'] == 'The customer needs no more'
        assert body['ended_by'] == 'seller'

    def test_an_advance_is_not_an_overpayment_and_nothing_is_owed_below_zero(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        paid = _pay(client, headers, order, '50.00')
        assert paid.status_code == 201, paid.text
        order = read(client, headers, order['id'])
        assert order['money']['owed_now'] == '0.00'
        assert order['money']['balance_to_return'] == '0.00'
        assert order['money']['payment_state'] == 'advance'
        ship(client, headers, order)
        order = read(client, headers, order['id'])
        assert order['money']['owed_now'] == '91.45'
        assert order['money']['payment_state'] == 'partly_paid'

    def test_a_balance_to_return_shows_only_when_the_order_has_ended(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        _pay(client, headers, order, '100.00')
        open_order = read(client, headers, order['id'])
        assert open_order['money']['balance_to_return'] == '0.00'
        cancelled = client.post(
            f'{API}/orders/{order["id"]}/cancel', headers=headers, json={}
        )
        assert cancelled.status_code == 200, cancelled.text
        assert cancelled.json()['money']['balance_to_return'] == '100.00'

    def test_a_refund_is_a_negative_payment_and_the_list_pages_by_keyset(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        for amount in ('100.00', '-30.00', '5.00'):
            assert _pay(client, headers, order, amount).status_code == 201
        assert _pay(client, headers, order, '0').status_code == 400
        first = client.get(
            f'{API}/orders/{order["id"]}/payments', headers=headers, params={'limit': 2}
        ).json()
        assert len(first['items']) == 2 and first['next_cursor']
        second = client.get(
            f'{API}/orders/{order["id"]}/payments',
            headers=headers,
            params={'limit': 2, 'cursor': first['next_cursor']},
        ).json()
        amounts = [p['amount'] for p in first['items'] + second['items']]
        assert sorted(amounts) == ['-30.00', '100.00', '5.00']
        assert read(client, headers, order['id'])['money']['paid'] == '75.00'

    def test_it_falls_due_the_terms_after_the_last_shipment(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(
            client, headers, customer, [stock_line(syrup, '2')], payment_terms_days=14
        )
        assert order['money']['due_on'] is None
        ship(client, headers, order)
        order = read(client, headers, order['id'])
        from datetime import date, timedelta

        assert (
            order['money']['due_on']
            == (
                date.fromisoformat(order['last_shipped_on']) + timedelta(days=14)
            ).isoformat()
        )
