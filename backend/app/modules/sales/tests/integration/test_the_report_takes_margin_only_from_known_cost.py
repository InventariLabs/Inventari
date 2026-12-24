"""The sales report: sales from what shipped, margin only over goods whose cost is known."""

from __future__ import annotations

import csv
import io
from datetime import date, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.models import DocumentLine
from app.modules.warehouse.tests.integration._documents import complete_document
from tests.integration._shelf import put_on_shelf, run_in_async_session, shelf_keeper

from ._scene import API, order_of, read, ship

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.fixture
def goods(
    h: ModuleTestHelper,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    sales_org: Organization,
    shelf: StorageLocation,
    syrup: ProductTemplate,
    trading: dict[str, Any],
) -> dict[str, ProductTemplate]:
    """Three products on the shelf: a cost known, no cost, and a cost in other money."""
    jam = h.create_template(sales_org, name='Costed jam', sku='JAM-1')
    tea = h.create_template(sales_org, name='Imported tea', sku='TEA-1')
    db_session.commit()

    def _bought(product: ProductTemplate, price: str, currency: str) -> None:
        # A record is priced in the organization's currency of its day, so a cost in
        # other money is one taken in before the organization changed its currency.
        sales_org.currency = currency
        db_session.commit()

        async def _stock(session: AsyncSession) -> None:
            keeper = await shelf_keeper(session, sales_org.id)
            await put_on_shelf(
                session,
                keeper,
                product,
                shelf.id,
                Decimal('50'),
                purchase_price=price,
                currency=currency,
            )

        run_in_async_session(async_engine_fixture, _stock)

    _bought(tea, '30.00', 'PLN')
    _bought(jam, '8.00', 'EUR')
    db_session.expire_all()
    return {'jam': jam, 'tea': tea, 'syrup': syrup}


def _line(product: ProductTemplate, quantity: str, price: str) -> dict[str, Any]:
    return {
        'product_template_id': str(product.id),
        'quantity': quantity,
        'unit_price': price,
        'tax_rate': '0',
    }


_DELIVERY = {
    'name': 'Delivery',
    'quantity': '1',
    'unit_price': '15.00',
    'tax_rate': '0',
    'is_stock': False,
}


def _shipped(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    lines: list[dict[str, Any]],
    **extra: Any,
) -> dict[str, Any]:
    order = order_of(client, headers, customer, lines, **extra)
    confirmed = client.post(
        f'{API}/orders/{order["id"]}/confirm', headers=headers, json={}
    )
    assert confirmed.status_code == 200, confirmed.text
    ship(client, headers, read(client, headers, order['id']))
    return read(client, headers, order['id'])


@pytest.fixture
def manager(h: ModuleTestHelper, sales_org: Organization) -> dict[str, str]:
    user = h.create_user(sales_org, email='boss@example.com', role='manager')
    return h.get_auth_headers(user)


def _period(order: dict[str, Any]) -> dict[str, str]:
    day = order['last_shipped_on']
    return {'date_from': day, 'date_to': day}


def _report(
    client: TestClient, headers: dict[str, str], period: dict[str, str]
) -> dict[str, Any]:
    response = client.get(f'{API}/report', headers=headers, params=period)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


class TestTheReportTakesMarginOnlyFromKnownCost:
    def test_unknown_and_foreign_cost_and_fees_count_in_sales_and_not_in_the_margin(
        self,
        client: TestClient,
        headers: dict[str, str],
        manager: dict[str, str],
        customer: Partner,
        goods: dict[str, ProductTemplate],
    ) -> None:
        order = _shipped(
            client,
            headers,
            customer,
            [
                _line(goods['jam'], '10', '12.00'),
                _line(goods['syrup'], '5', '11.50'),
                _line(goods['tea'], '2', '20.00'),
                _DELIVERY,
            ],
        )

        report = _report(client, manager, _period(order))

        assert report['currency'] == 'EUR'
        assert report['totals'] == {
            'sales': '232.50',
            'services': '15.00',
            'without_cost': '97.50',
            'cost': '80.00',
            'margin': '40.00',
            'margin_percent': '33.3',
            'owed_now': '232.50',
            'owing_customers': 1,
        }
        products = {row['name']: row for row in report['products']}
        assert list(products) == [
            'Costed jam',
            'Raspberry syrup',
            'Imported tea',
            'Delivery',
        ]
        assert products['Costed jam']['margin'] == '40.00'
        assert products['Costed jam']['margin_percent'] == '33.3'
        for name in ('Raspberry syrup', 'Imported tea'):
            assert products[name]['margin'] is None, name
            assert products[name]['sales_without_cost'] == products[name]['sales']
        assert products['Delivery']['is_service'] is True
        assert products['Delivery']['margin'] is None
        [row] = report['customers']
        assert (row['name'], row['orders'], row['sales'], row['margin']) == (
            'Café Aroma',
            1,
            '232.50',
            '40.00',
        )

        sheet = client.get(f'{API}/report.csv', headers=manager, params=_period(order))
        assert sheet.status_code == 200, sheet.text
        lines = {
            row['description']: row for row in csv.DictReader(io.StringIO(sheet.text))
        }
        assert lines['Costed jam']['sales_net'] == '120.00'
        assert lines['Costed jam']['cost_of_goods'] == '80.00'
        assert lines['Costed jam']['margin'] == '40.00'
        assert lines['Imported tea']['cost_of_goods'] == ''
        assert lines['Imported tea']['margin'] == ''
        assert lines['Delivery']['is_service'] == 'true'
        assert lines['Delivery']['margin'] == ''

        german = client.get(
            f'{API}/report.csv',
            headers={**manager, 'Accept-Language': 'de'},
            params=_period(order),
        )
        lines = {
            row['description']: row
            for row in csv.DictReader(
                io.StringIO(german.content.decode('utf-8-sig')), delimiter=';'
            )
        }
        assert lines['Costed jam']['quantity'] == '10,000'
        assert lines['Costed jam']['sales_net'] == '120,00'
        assert lines['Costed jam']['margin'] == '40,00'
        assert lines['Imported tea']['margin'] == ''

    def test_an_order_in_other_money_is_counted_through_its_rate(
        self,
        client: TestClient,
        headers: dict[str, str],
        manager: dict[str, str],
        customer: Partner,
        goods: dict[str, ProductTemplate],
    ) -> None:
        order = _shipped(
            client,
            headers,
            customer,
            [_line(goods['jam'], '10', '48.00')],
            currency='PLN',
            exchange_rate='0.25',
        )

        totals = _report(client, manager, _period(order))['totals']

        assert (totals['sales'], totals['cost'], totals['margin']) == (
            '120.00',
            '80.00',
            '40.00',
        )
        assert totals['owed_now'] == '120.00'

    def test_a_cost_in_other_money_than_the_organization_now_uses_is_not_added(
        self,
        client: TestClient,
        headers: dict[str, str],
        manager: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        goods: dict[str, ProductTemplate],
    ) -> None:
        order = _shipped(
            client, headers, customer, [_line(goods['jam'], '10', '12.00')]
        )
        sales_org.currency = 'PLN'
        db_session.commit()

        totals = _report(client, manager, _period(order))['totals']

        assert (totals['sales'], totals['without_cost']) == ('120.00', '120.00')
        assert (totals['cost'], totals['margin']) == (None, None)

    def test_only_what_shipped_in_the_period_is_counted(
        self,
        client: TestClient,
        headers: dict[str, str],
        manager: dict[str, str],
        customer: Partner,
        goods: dict[str, ProductTemplate],
    ) -> None:
        order = order_of(
            client, headers, customer, [_line(goods['jam'], '10', '12.00')]
        )
        client.post(f'{API}/orders/{order["id"]}/confirm', headers=headers, json={})
        ship(client, headers, read(client, headers, order['id']), quantity='4')
        order = read(client, headers, order['id'])

        period = _period(order)
        assert _report(client, manager, period)['totals']['sales'] == '48.00'
        day = order['last_shipped_on']
        earlier = str(date.fromisoformat(day) - timedelta(days=1))
        before = _report(client, manager, {'date_from': earlier, 'date_to': earlier})
        assert before['totals']['sales'] == '0.00'
        assert before['totals']['margin'] is None
        assert before['products'] == []

    def test_it_is_for_the_margin_permission_alone(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
    ) -> None:
        clerk = h.create_user(sales_org, email='clerk@example.com', role='user')
        period = {'date_from': '2026-01-01', 'date_to': '2026-01-31'}
        for path in ('report', 'report.csv'):
            refused = client.get(
                f'{API}/{path}', headers=h.get_auth_headers(clerk), params=period
            )
            assert refused.status_code == 403, refused.text


class TestTheCostOfADispatchedLine:
    def test_it_is_read_with_its_currency_and_how_it_is_known(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        goods: dict[str, ProductTemplate],
    ) -> None:
        order = _shipped(
            client,
            headers,
            customer,
            [
                _line(goods['jam'], '10', '12.00'),
                _line(goods['syrup'], '5', '11.50'),
                _line(goods['tea'], '2', '20.00'),
            ],
        )
        document_id = UUID(order['documents'][0]['document_id'])
        db_session.expire_all()
        lines = db_session.scalars(
            select(DocumentLine)
            .where(DocumentLine.document_id == document_id)
            .order_by(DocumentLine.line_number)
        ).all()
        jam, syrup, tea = (line.id for line in lines)

        async def _read(session: AsyncSession) -> Any:
            return await core_api.valuation.get_document_line_costs_async(
                session, sales_org.id, [jam, syrup, tea]
            )

        costs = run_in_async_session(async_engine_fixture, _read)

        assert (costs[jam].value, costs[jam].currency) == (Decimal('80'), 'EUR')
        assert costs[jam].cost_basis == 'fifo'
        assert (costs[syrup].value, costs[syrup].cost_basis) == (None, 'unknown')
        # Bought in other money: the dispatch says nothing rather than add it up.
        assert (costs[tea].value, costs[tea].cost_basis) == (None, 'unknown')


class TestAReturnAndAServiceAreNotUnknownCost:
    """Everything costed came back, or the revenue is a service: the cost is not unknown."""

    def test_a_product_returned_in_full_keeps_its_known_cost(
        self,
        client: TestClient,
        headers: dict[str, str],
        manager: dict[str, str],
        customer: Partner,
        goods: dict[str, ProductTemplate],
    ) -> None:
        order = _shipped(
            client,
            headers,
            customer,
            [_line(goods['jam'], '1', '11.50'), _DELIVERY],
        )
        order = read(client, headers, order['id'])
        answer = client.post(
            f'{API}/orders/{order["id"]}/returns',
            headers=headers,
            json={
                'version': order['version'],
                'reason_code': 'WRONG_ITEM',
                'lines': [{'line_id': order['lines'][0]['id'], 'quantity': '1'}],
            },
        )
        assert answer.status_code == 201, answer.text
        [back] = [
            d for d in answer.json()['documents'] if d['state'] == 'return_expected'
        ]
        complete_document(client, headers, back['document_id'])

        report = _report(client, manager, _period(order))

        assert report['totals'] == {
            'sales': '15.00',
            'services': '15.00',
            'without_cost': '0.00',
            'cost': '0.00',
            'margin': '0.00',
            'margin_percent': None,
            'owed_now': '15.00',
            'owing_customers': 1,
        }
        products = {row['name']: row for row in report['products']}
        assert (
            products['Costed jam']['quantity'],
            products['Costed jam']['sales'],
        ) == ('0.000', '0.00')
        assert products['Costed jam']['sales_without_cost'] == '0.00'
        assert (products['Costed jam']['cost'], products['Costed jam']['margin']) == (
            '0.00',
            '0.00',
        )
        assert products['Costed jam']['margin_percent'] is None
        [row] = report['customers']
        assert (row['sales'], row['services'], row['sales_without_cost']) == (
            '15.00',
            '15.00',
            '0.00',
        )
        assert (row['margin'], row['margin_percent']) == ('0.00', None)

    def test_a_customer_who_bought_only_a_service_has_no_goods_margin(
        self,
        client: TestClient,
        headers: dict[str, str],
        manager: dict[str, str],
        customer: Partner,
        priced: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [_DELIVERY])
        closed = client.post(
            f'{API}/orders/{order["id"]}/close',
            headers=headers,
            json={'version': order['version']},
        )
        assert closed.status_code == 200, closed.text
        period = {'date_from': str(date.today()), 'date_to': str(date.today())}

        report = _report(client, manager, period)

        [row] = report['customers']
        assert (row['sales'], row['services'], row['sales_without_cost']) == (
            '15.00',
            '15.00',
            '0.00',
        )
        assert (row['margin'], row['margin_percent']) == (None, None)
        [product] = report['products']
        assert product['is_service'] is True
        assert (product['sales'], product['sales_without_cost']) == ('15.00', '0.00')
