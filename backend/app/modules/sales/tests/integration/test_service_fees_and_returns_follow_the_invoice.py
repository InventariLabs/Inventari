"""What is owed follows billed service fees and returned goods as the invoice rounds them."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.warehouse.tests.integration._documents import complete_document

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


class TestServiceFeesAndReturnsFollowTheInvoice:
    def test_a_billed_service_fee_raised_later_is_owed_at_its_new_value(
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
            [
                stock_line(syrup, '2', unit_price='10.00'),
                {
                    'name': 'Delivery',
                    'is_stock': False,
                    'quantity': '1',
                    'unit_price': '10.00',
                    'tax_rate': '0',
                },
            ],
        )
        ship(client, headers, order)
        order = read(client, headers, order['id'])
        fee = next(line for line in order['lines'] if not line['is_stock'])
        assert order['money']['shipped_gross'] == '34.60'
        assert _pay(client, headers, order, '34.60').status_code == 201
        order = read(client, headers, order['id'])

        raised = client.patch(
            f'{API}/orders/{order["id"]}/lines/{fee["id"]}',
            headers=headers,
            json={'version': order['version'], 'unit_price': '50.00'},
        )
        assert raised.status_code == 200, raised.text
        order = read(client, headers, order['id'])
        assert order['money']['total_gross'] == '74.60'
        assert order['money']['shipped_gross'] == '74.60'
        assert order['money']['owed_now'] == '40.00'
        assert order['money']['payment_state'] == 'partly_paid'

    def test_a_service_fee_added_to_a_partly_shipped_order_is_owed_at_once(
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
            [stock_line(syrup, '2', unit_price='10.00')],
        )
        ship(client, headers, order, quantity='1')
        order = read(client, headers, order['id'])
        assert order['money']['shipped_gross'] == '12.30'

        added = client.post(
            f'{API}/orders/{order["id"]}/lines',
            headers=headers,
            params={'version': order['version']},
            json={
                'name': 'Delivery',
                'is_stock': False,
                'quantity': '1',
                'unit_price': '15.00',
                'tax_rate': '0',
            },
        )
        assert added.status_code == 201, added.text
        order = read(client, headers, order['id'])
        assert order['money']['shipped_gross'] == '27.30'
        assert order['money']['owed_now'] == '27.30'

    def test_a_billed_service_fee_lowered_or_removed_follows_the_order(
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
            [
                stock_line(syrup, '2', unit_price='10.00'),
                {
                    'name': 'Delivery',
                    'is_stock': False,
                    'quantity': '1',
                    'unit_price': '10.00',
                    'tax_rate': '0',
                },
            ],
        )
        ship(client, headers, order, quantity='1')
        order = read(client, headers, order['id'])
        fee = next(line for line in order['lines'] if not line['is_stock'])
        assert order['money']['owed_now'] == '22.30'

        lowered = client.patch(
            f'{API}/orders/{order["id"]}/lines/{fee["id"]}',
            headers=headers,
            json={'version': order['version'], 'unit_price': '4.00'},
        )
        assert lowered.status_code == 200, lowered.text
        order = read(client, headers, order['id'])
        assert order['money']['shipped_gross'] == '16.30'
        assert order['money']['owed_now'] == '16.30'

        removed = client.delete(
            f'{API}/orders/{order["id"]}/lines/{fee["id"]}',
            headers=headers,
            params={'version': order['version']},
        )
        assert removed.status_code == 200, removed.text
        order = read(client, headers, order['id'])
        assert order['money']['shipped_gross'] == '12.30'
        assert order['money']['owed_now'] == '12.30'

    @pytest.mark.parametrize(
        ('price', 'invoiced'),
        [('10.03', '24.68'), ('10.02', '24.64')],
    )
    def test_returning_all_goods_shipped_in_parts_leaves_nothing_owed(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        price: str,
        invoiced: str,
    ) -> None:
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '2', unit_price=price)],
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
        assert order['money']['shipped_gross'] == invoiced
        assert _pay(client, headers, order, invoiced).status_code == 201
        order = read(client, headers, order['id'])

        answered = client.post(
            f'{API}/orders/{order["id"]}/returns',
            headers=headers,
            json={
                'version': order['version'],
                'reason_code': 'WRONG_ITEM',
                'lines': [{'line_id': order['lines'][0]['id'], 'quantity': '2'}],
            },
        )
        assert answered.status_code == 201, answered.text
        returning = [
            document
            for document in answered.json()['documents']
            if document['state'] == 'return_expected'
        ]
        assert len(returning) == 2
        for document in returning:
            complete_document(client, headers, document['document_id'])

        order = read(client, headers, order['id'])
        assert order['money']['shipped_gross'] == '0.00'
        assert order['money']['owed_now'] == '0.00'
        assert order['money']['balance_to_return'] == invoiced

    def test_a_full_return_of_split_shipments_returns_only_what_was_invoiced(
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
        assert _pay(client, headers, order, '24.64').status_code == 201
        order = read(client, headers, order['id'])

        answered = client.post(
            f'{API}/orders/{order["id"]}/returns',
            headers=headers,
            json={
                'version': order['version'],
                'reason_code': 'WRONG_ITEM',
                'lines': [{'line_id': order['lines'][0]['id'], 'quantity': '2'}],
            },
        )
        assert answered.status_code == 201, answered.text
        for document in answered.json()['documents']:
            if document['state'] == 'return_expected':
                complete_document(client, headers, document['document_id'])

        order = read(client, headers, order['id'])
        assert order['money']['shipped_gross'] == '0.00'
        assert order['money']['balance_to_return'] == '24.64'
