"""A line copies one price with its source: the customer's own, their list, then the base."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API, order_of, place, stock_line

pytestmark = pytest.mark.integration


def _list(
    client: TestClient, headers: dict[str, str], name: str = 'Cafés', **extra: Any
) -> dict[str, Any]:
    response = client.post(
        f'{API}/price-lists', headers=headers, json={'name': name, **extra}
    )
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


def _row(
    client: TestClient,
    headers: dict[str, str],
    list_id: str,
    product: ProductTemplate,
    price: str,
    min_quantity: str = '1',
) -> None:
    response = client.post(
        f'{API}/price-lists/{list_id}/rows',
        headers=headers,
        json={
            'product_template_id': str(product.id),
            'price': price,
            'min_quantity': min_quantity,
        },
    )
    assert response.status_code == 201, response.text


def _give_list(
    client: TestClient, headers: dict[str, str], customer: Partner, list_id: str
) -> None:
    response = client.put(
        f'{API}/partners/{customer.id}/terms',
        headers=headers,
        json={'price_list_id': list_id},
    )
    assert response.status_code == 200, response.text


def _line_of(order: dict[str, Any]) -> dict[str, Any]:
    line: dict[str, Any] = order['lines'][0]
    return line


class TestALineTakesThePriceTheCustomerIsOwed:
    def test_the_customer_price_beats_the_list_and_the_base(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        price_list = _list(client, headers)
        _row(client, headers, price_list['id'], syrup, '10.00')
        _give_list(client, headers, customer, price_list['id'])
        put = client.put(
            f'{API}/prices/customers/{customer.id}/{syrup.id}',
            headers=headers,
            json={'price': '9.00'},
        )
        assert put.status_code == 200, put.text
        line = _line_of(order_of(client, headers, customer, [stock_line(syrup, '1')]))
        assert (line['price_source'], line['list_price']) == ('customer', '9.000000')

    def test_a_removed_customer_price_falls_back_to_the_customers_list(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        price_list = _list(client, headers)
        _row(client, headers, price_list['id'], syrup, '10.00')
        _give_list(client, headers, customer, price_list['id'])
        put = client.put(
            f'{API}/prices/customers/{customer.id}/{syrup.id}',
            headers=headers,
            json={'price': '9.00'},
        )
        assert put.status_code == 200, put.text
        gone = client.delete(
            f'{API}/prices/customers/{customer.id}/{syrup.id}', headers=headers
        )
        assert gone.status_code == 204, gone.text
        line = _line_of(order_of(client, headers, customer, [stock_line(syrup, '1')]))
        assert (line['price_source'], line['list_price']) == ('list_row', '10.000000')

    def test_a_row_of_the_list_beats_the_lists_rule_and_the_highest_reached_minimum_wins(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        price_list = _list(client, headers, rule_percent='-10')
        _row(client, headers, price_list['id'], syrup, '10.50', '1')
        _row(client, headers, price_list['id'], syrup, '9.80', '24')
        _give_list(client, headers, customer, price_list['id'])
        few = _line_of(order_of(client, headers, customer, [stock_line(syrup, '5')]))
        many = _line_of(order_of(client, headers, customer, [stock_line(syrup, '30')]))
        assert (few['price_source'], few['list_price']) == ('list_row', '10.500000')
        assert (many['price_source'], many['list_price']) == ('list_row', '9.800000')
        assert many['price_source_name'] == 'Cafés'

    def test_the_rule_of_the_list_applies_to_a_product_it_has_no_row_for(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        price_list = _list(client, headers, rule_percent='-10')
        _give_list(client, headers, customer, price_list['id'])
        line = _line_of(order_of(client, headers, customer, [stock_line(syrup, '1')]))
        assert (line['price_source'], line['list_price']) == ('list_rule', '10.350000')

    def test_a_product_priced_only_in_a_list_or_only_for_one_customer_is_priced(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        listed = h.create_template(sales_org, name='Only listed', sku='LST-1')
        private = h.create_template(sales_org, name='Only theirs', sku='PRV-1')
        price_list = _list(client, headers)
        _row(client, headers, price_list['id'], listed, '4.00')
        _give_list(client, headers, customer, price_list['id'])
        client.put(
            f'{API}/prices/customers/{customer.id}/{private.id}',
            headers=headers,
            json={'price': '7.00'},
        )
        order = order_of(
            client,
            headers,
            customer,
            [
                stock_line(listed, '1', is_stock=False),
                stock_line(private, '1', is_stock=False),
            ],
        )
        assert [(ln['price_source'], ln['list_price']) for ln in order['lines']] == [
            ('list_row', '4.000000'),
            ('customer', '7.000000'),
        ]

    def test_a_product_nothing_prices_is_refused_naming_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        customer: Partner,
        trading: dict[str, Any],
    ) -> None:
        unpriced = h.create_template(sales_org, name='Unpriced', sku='UNP-1')
        refused = place(
            client, headers, customer, [stock_line(unpriced, '1', is_stock=False)]
        )
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_PRICE_MISSING'

    def test_a_price_changed_later_never_reaches_an_order_already_written(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '1')])
        client.put(
            f'{API}/prices/base/{syrup.id}',
            headers=headers,
            json={'price': '99.00', 'version': 1},
        )
        again = client.get(f'{API}/orders/{order["id"]}', headers=headers).json()
        assert _line_of(again)['list_price'] == '11.500000'

    def test_a_search_in_another_currency_leaves_the_base_price_out(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        client.put(
            f'{API}/prices/base/{syrup.id}',
            headers=headers,
            json={'price': '8.90', 'version': 1},
        )
        params = {'q': 'Raspberry', 'partner_id': str(customer.id)}
        here = client.get(f'{API}/products/search', headers=headers, params=params)
        assert here.json()['items'][0]['price'] == '8.900000'

        # A base price is in the organization's currency: an order in another
        # one gets no price from it and takes the one typed on the line.
        elsewhere = client.get(
            f'{API}/products/search',
            headers=headers,
            params={**params, 'currency': 'USD'},
        ).json()
        assert elsewhere['items'][0]['price'] is None
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '2', unit_price='5.00')],
            currency='USD',
            exchange_rate='4.25',
        )
        assert order['currency'] == 'USD'
        assert order['exchange_rate'] == '4.25000000'
        assert order['lines'][0]['unit_price'] == '5.00'
