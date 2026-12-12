"""Order lists show gross and page by keyset; the partner tab and "as last time" read the customer's orders."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API, order_of, ship, stock_line

pytestmark = pytest.mark.integration


class TestTheListsAndThePartnerTabReadTheOrdersBack:
    def test_the_list_shows_gross_and_pages_by_keyset(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        made = [
            order_of(client, headers, customer, [stock_line(syrup, '1')])
            for _ in range(3)
        ]
        first = client.get(f'{API}/orders', headers=headers, params={'limit': 2}).json()
        assert [row['total_gross'] for row in first['items']] == ['14.15', '14.15']
        assert first['total'] == 3
        assert first['next_cursor']
        second = client.get(
            f'{API}/orders',
            headers=headers,
            params={'limit': 2, 'cursor': first['next_cursor']},
        ).json()
        seen = [r['id'] for r in first['items'] + second['items']]
        assert sorted(seen) == sorted(m['id'] for m in made)
        assert second['next_cursor'] is None

    def test_the_origin_of_an_order_is_listed(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order_of(client, headers, customer, [stock_line(syrup, '1')])
        rows = client.get(f'{API}/orders', headers=headers).json()['items']
        assert rows[0]['origin'] == 'typed'

    def test_lines_keep_their_order_and_the_promised_date_of_a_line_is_kept(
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
                stock_line(syrup, '1', promised_date='2027-01-10'),
                {
                    'name': 'Delivery',
                    'is_stock': False,
                    'quantity': '1',
                    'unit_price': '5',
                },
                stock_line(syrup, '2'),
            ],
            promised_date='2027-01-15',
        )
        assert [ln['line_number'] for ln in order['lines']] == [1, 2, 3]
        assert [ln['name'] for ln in order['lines']][1] == 'Delivery'
        assert order['lines'][0]['promised_date'] == '2027-01-10'
        assert order['promised_date'] == '2027-01-15'
        removed = client.delete(
            f'{API}/orders/{order["id"]}/lines/{order["lines"][1]["id"]}',
            headers=headers,
            params={'version': order['version']},
        )
        assert removed.status_code == 200, removed.text
        assert [ln['line_number'] for ln in removed.json()['lines']] == [1, 3]

    def test_the_partner_tab_sums_the_customers_sales_and_what_they_owe(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'payment_terms_days': 14},
        )
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order)
        tab = client.get(f'{API}/partners/{customer.id}/sales', headers=headers)
        assert tab.status_code == 200, tab.text
        body = tab.json()
        assert body['terms']['payment_terms_days'] == 14
        assert [o['id'] for o in body['orders']] == [order['id']]
        assert body['month_sales'] == '141.45'
        assert body['owed_now'] == '141.45'
        assert body['last_order_id'] == order['id']

    def test_as_last_time_offers_the_last_orders_lines_priced_again_today(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '30', discount_percent='7')],
        )
        client.put(
            f'{API}/prices/base/{syrup.id}',
            headers=headers,
            json={'price': '12.00', 'version': 1},
        )
        last = client.get(f'{API}/partners/{customer.id}/as-last-time', headers=headers)
        assert last.status_code == 200, last.text
        (line,) = last.json()['lines']
        assert line['product_template_id'] == str(syrup.id)
        assert line['quantity'] == '30.000'
        assert line['discount_percent'] == '7.00'
        assert line['unit_price'] is None
        found = client.get(
            f'{API}/products/search',
            headers=headers,
            params={'q': 'Raspberry', 'partner_id': str(customer.id)},
        ).json()
        assert found['items'][0]['price'] == '12.000000'
