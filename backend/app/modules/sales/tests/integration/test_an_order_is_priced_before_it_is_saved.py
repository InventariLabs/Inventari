"""The lines typed on a new order are priced the way the saved order prices them."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API, order_of, stock_line

pytestmark = pytest.mark.integration


@pytest.fixture
def cafes(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    syrup: ProductTemplate,
    trading: dict[str, Any],
) -> None:
    """The customer's list gives 7.90 from 10; the base price stays 11.50."""

    price_list = client.post(
        f'{API}/price-lists', headers=headers, json={'name': 'Cafés'}
    )
    assert price_list.status_code == 201, price_list.text
    list_id = price_list.json()['id']
    row = client.post(
        f'{API}/price-lists/{list_id}/rows',
        headers=headers,
        json={
            'product_template_id': str(syrup.id),
            'price': '7.90',
            'min_quantity': '10',
        },
    )
    assert row.status_code == 201, row.text
    terms = client.put(
        f'{API}/partners/{customer.id}/terms',
        headers=headers,
        json={'price_list_id': list_id},
    )
    assert terms.status_code == 200, terms.text


def _preview(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    lines: list[dict[str, Any]],
) -> dict[str, Any]:
    response = client.post(
        f'{API}/orders/preview',
        headers=headers,
        json={'partner_id': str(customer.id), 'lines': lines},
    )
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


class TestAnOrderIsPricedBeforeItIsSaved:
    def test_the_lines_and_totals_are_those_of_the_order_saved_with_them(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        cafes: None,
    ) -> None:
        lines = [
            stock_line(syrup, '12', discount_percent='5'),
            {'name': 'Courier', 'quantity': '1', 'unit_price': '15.00'},
        ]
        preview = _preview(client, headers, customer, lines)
        order = order_of(client, headers, customer, lines)

        compared = (
            'list_price',
            'price_source',
            'price_source_name',
            'line_net',
            'line_tax',
            'line_gross',
        )
        assert [[line[key] for key in compared] for line in preview['lines']] == [
            [line[key] for key in compared] for line in order['lines']
        ]
        totals = ('total_net', 'total_tax', 'total_gross')
        assert [preview[key] for key in totals] == [
            order['money'][key] for key in totals
        ]
        first = preview['lines'][0]
        assert (first['list_price'], first['price_source']) == ('7.900000', 'list_row')
        assert first['price_source_name'] == 'Cafés'
        assert first['price_from_quantity'] == '10.000'

    def test_a_quantity_below_the_step_takes_the_base_price_and_names_no_step(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        cafes: None,
    ) -> None:
        line = _preview(client, headers, customer, [stock_line(syrup, '9')])['lines'][0]
        assert (line['list_price'], line['price_source']) == ('11.500000', 'base')
        assert line['price_from_quantity'] is None

    def test_a_line_nothing_prices_is_answered_empty_and_nothing_is_saved(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        # No price in another currency: the saved order would be refused.
        response = client.post(
            f'{API}/orders/preview',
            headers=headers,
            json={
                'partner_id': str(customer.id),
                'currency': 'USD',
                'lines': [stock_line(syrup, '2')],
            },
        )
        assert response.status_code == 200, response.text
        line = response.json()['lines'][0]
        assert (line['list_price'], line['price_source'], line['line_gross']) == (
            None,
            None,
            None,
        )
        listed = client.get(f'{API}/orders', headers=headers)
        assert listed.json()['items'] == []
