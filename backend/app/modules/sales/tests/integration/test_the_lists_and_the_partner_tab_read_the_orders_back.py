"""Order lists show gross and page by keyset; the partner tab and "as last time" read the customer's orders."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.sales.models import SalesOrder

from ._scene import API, order_of, ship, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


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

    def test_search_finds_orders_by_number_reference_and_customer_name(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        other = h.create_partner(
            sales_org, sales_user, name='Bistro Beta', type='CUSTOMER'
        )
        first = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '1')],
            customer_reference='REF-ALPHA',
        )
        second = order_of(client, headers, other, [stock_line(syrup, '1')])

        def found(**params: str) -> list[str]:
            response = client.get(f'{API}/orders', headers=headers, params=params)
            assert response.status_code == 200, response.text
            return [row['id'] for row in response.json()['items']]

        assert found(search='Aroma') == [first['id']]
        assert found(search='Bistro') == [second['id']]
        assert found(search=first['number']) == [first['id']]
        assert found(search='REF-ALPHA') == [first['id']]
        assert found(search='no-such-order') == []
        assert found(q='Aroma') == [first['id']]

    def test_search_answers_only_the_orders_own_organization(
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
        order = order_of(client, headers, customer, [stock_line(syrup, '1')])
        stranger = h.create_org('Another Trader', ['core', 'items', 'sales'])
        outsider = h.create_user(stranger, email='outsider@example.com')
        for typed in (order['number'], 'Aroma'):
            for account, expected in (
                (headers, [order['id']]),
                (h.get_auth_headers(outsider), []),
            ):
                answer = client.get(
                    f'{API}/orders', headers=account, params={'search': typed}
                )
                assert answer.status_code == 200, answer.text
                assert [row['id'] for row in answer.json()['items']] == expected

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
                stock_line(syrup, '1', promised_date='2026-11-10'),
                {
                    'name': 'Delivery',
                    'is_stock': False,
                    'quantity': '1',
                    'unit_price': '5',
                },
                stock_line(syrup, '2'),
            ],
            promised_date='2026-11-15',
        )
        assert [ln['line_number'] for ln in order['lines']] == [1, 2, 3]
        assert [ln['name'] for ln in order['lines']][1] == 'Delivery'
        assert order['lines'][0]['promised_date'] == '2026-11-10'
        assert order['promised_date'] == '2026-11-15'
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

    def test_the_partner_tab_converts_sales_and_debt_to_the_organization_currency(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        def line(price: str) -> dict[str, Any]:
            return {
                'product_template_id': str(syrup.id),
                'quantity': '10',
                'unit_price': price,
                'tax_rate': '0',
            }

        euro = order_of(client, headers, customer, [line('12.00')])
        ship(client, headers, euro)
        zloty = order_of(
            client,
            headers,
            customer,
            [line('48.00')],
            currency='PLN',
            exchange_rate='0.25',
        )
        ship(client, headers, zloty)

        tab = client.get(f'{API}/partners/{customer.id}/sales', headers=headers)
        assert tab.status_code == 200, tab.text
        body = tab.json()
        assert body['month_sales'] == '240.00'
        assert body['owed_now'] == '240.00'

    def test_the_partner_tab_counts_every_order_not_only_the_newest_200(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order)
        later = datetime.now(UTC) + timedelta(seconds=1)
        for index in range(200):
            db_session.add(
                SalesOrder(
                    organization_id=sales_org.id,
                    partner_id=customer.id,
                    number=f'FILLER-{index:03d}',
                    status='AWAITING',
                    created_at=later + timedelta(milliseconds=index),
                )
            )
        db_session.commit()

        tab = client.get(f'{API}/partners/{customer.id}/sales', headers=headers)
        assert tab.status_code == 200, tab.text
        body = tab.json()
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
