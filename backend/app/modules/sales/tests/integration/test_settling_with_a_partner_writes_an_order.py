"""With sales on, what sold at a partner's place is an order, shipped from there by its WZ."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.contracts.events import _registry as registry
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.user import User
from app.modules.sales.events import SalesEvent

from ..conftest import stock_of
from ._scene import API, DOCUMENTS, order_of, stock_line

pytestmark = pytest.mark.integration

_SETTLE = '/api/v1/warehouse/partner-settlements'


@pytest.fixture(autouse=True)
def _events_owned_by_sales(monkeypatch: pytest.MonkeyPatch) -> None:
    """As after startup: only sales may announce that an order was confirmed."""
    monkeypatch.setitem(
        registry._RUNTIME_PAYLOAD_OWNERS, str(SalesEvent.ORDER_CONFIRMED), 'sales'
    )


@pytest.fixture
def cafe_shelf(
    h: ModuleTestHelper,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    sales_org: Organization,
    sales_user: User,
    customer: Partner,
    syrup: ProductTemplate,
    trading: dict[str, Any],
) -> StorageLocation:
    """The café's shelf holds 10 bottles of syrup, still the organization's."""
    storage_type = db_session.scalar(
        select(StorageType).where(StorageType.organization_id == sales_org.id)
    )
    assert storage_type is not None
    place = h.create_storage_location(
        sales_org, storage_type, sales_user, name='Café Aroma shelf'
    )
    place.partner_id = customer.id
    stock_of(async_engine_fixture, db_session, sales_org, syrup, place, '10')
    return place


def _at(db: Session, place: StorageLocation) -> Decimal:
    db.expire_all()
    return Decimal(
        db.scalar(
            select(func.coalesce(func.sum(Item.quantity), 0)).where(
                Item.storage_location_id == place.id, Item.is_deleted.is_(False)
            )
        )
        or 0
    )


def _orders(client: TestClient, headers: dict[str, str]) -> list[dict[str, Any]]:
    response = client.get(f'{API}/orders', headers=headers)
    assert response.status_code == 200, response.text
    items: list[dict[str, Any]] = response.json()['items']
    return items


def _body(
    customer: Partner, place: StorageLocation, product: ProductTemplate, **line: str
) -> dict[str, Any]:
    return {
        'partner_id': str(customer.id),
        'location_id': str(place.id),
        'lines': [{'product_template_id': str(product.id), **line}],
    }


def _price_in_dollars(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    product: ProductTemplate,
    price: str = '14.00',
) -> None:
    price_list = client.post(
        f'{API}/price-lists',
        headers=headers,
        json={'name': 'Dollars', 'currency': 'USD'},
    )
    assert price_list.status_code == 201, price_list.text
    row = client.post(
        f'{API}/price-lists/{price_list.json()["id"]}/rows',
        headers=headers,
        json={
            'product_template_id': str(product.id),
            'price': price,
            'min_quantity': '1',
        },
    )
    assert row.status_code == 201, row.text
    terms = client.put(
        f'{API}/partners/{customer.id}/terms',
        headers=headers,
        json={'price_list_id': price_list.json()['id']},
    )
    assert terms.status_code == 200, terms.text


class TestSettlingWithAPartnerWritesAnOrder:
    def test_what_sold_is_an_order_shipped_from_their_place_at_their_price(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        customer: Partner,
        syrup: ProductTemplate,
        cafe_shelf: StorageLocation,
    ) -> None:
        press = {**headers, 'Idempotency-Key': 'press-one-0001'}
        body = _body(customer, cafe_shelf, syrup, left_quantity='6')

        first = client.post(_SETTLE, headers=press, json=body)
        again = client.post(_SETTLE, headers=press, json=body)

        assert first.status_code == 201, first.text
        assert again.json()['id'] == first.json()['id']
        [listed] = _orders(client, headers)
        order = client.get(f'{API}/orders/{listed["id"]}', headers=headers).json()
        assert order['status'] == 'CONFIRMED'
        assert order['partner_id'] == str(customer.id)
        [line] = order['lines']
        assert (line['unit_price'], line['quantity']) == ('11.50', '4.000')
        assert line['quantity_shipped'] == '4.000'
        assert [d['document_id'] for d in order['documents']] == [first.json()['id']]
        document = client.get(
            f'{DOCUMENTS}/{first.json()["id"]}', headers=headers
        ).json()
        assert document['status'] == 'COMPLETED'
        assert document['source_location_id'] == str(cafe_shelf.id)
        assert Decimal(document['lines'][0]['unit_price']) == Decimal('11.50')
        assert _at(db_session, cafe_shelf) == Decimal('6')

    def test_a_product_with_no_price_for_them_is_refused_and_nothing_is_written(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        cafe_shelf: StorageLocation,
    ) -> None:
        unpriced = h.create_template(sales_org, name='Unpriced jam', sku='JAM-9')
        db_session.commit()
        stock_of(async_engine_fixture, db_session, sales_org, unpriced, cafe_shelf, '3')

        refused = client.post(
            _SETTLE,
            headers=headers,
            json=_body(customer, cafe_shelf, unpriced, sold_quantity='1'),
        )

        assert refused.status_code == 400, refused.text
        assert 'Unpriced jam' in refused.json()['detail']['message']
        assert _orders(client, headers) == []
        assert _at(db_session, cafe_shelf) == Decimal('13')

    def test_the_preview_and_settlement_price_in_the_customers_currency(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        cafe_shelf: StorageLocation,
    ) -> None:
        price_list = client.post(
            f'{API}/price-lists',
            headers=headers,
            json={'name': 'Dollars', 'currency': 'USD'},
        ).json()
        row = client.post(
            f'{API}/price-lists/{price_list["id"]}/rows',
            headers=headers,
            json={
                'product_template_id': str(syrup.id),
                'price': '14.00',
                'min_quantity': '1',
            },
        )
        assert row.status_code == 201, row.text
        terms = client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'price_list_id': price_list['id']},
        )
        assert terms.status_code == 200, terms.text
        gone = client.delete(f'{API}/prices/base/{syrup.id}', headers=headers)
        assert gone.status_code == 204, gone.text
        order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '1', unit_price='1.00', is_stock=False)],
            currency='USD',
            exchange_rate='4.25',
        )
        before = {row['id'] for row in _orders(client, headers)}

        preview = client.get(
            f'{API}/partners/{customer.id}/held',
            headers=headers,
            params={'left': f'{syrup.id}:6'},
        ).json()

        assert preview['currency'] == 'USD'
        [shown] = preview['lines']
        assert (shown['unit_price'], shown['value']) == ('14.000000', '56.00')
        assert preview['total_net'] == '56.00'

        settled = client.post(
            _SETTLE,
            headers=headers,
            json=_body(customer, cafe_shelf, syrup, left_quantity='6'),
        )
        assert settled.status_code == 201, settled.text
        [listed] = [row for row in _orders(client, headers) if row['id'] not in before]
        order = client.get(f'{API}/orders/{listed["id"]}', headers=headers).json()
        assert (order['currency'], order['exchange_rate']) == ('USD', '4.25000000')
        assert order['lines'][0]['unit_price'] == '14.00'
        document = client.get(
            f'{DOCUMENTS}/{settled.json()["id"]}', headers=headers
        ).json()
        assert document['currency'] == 'USD'

    def test_settling_takes_a_typed_rate_when_none_was_used_for_the_currency(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        cafe_shelf: StorageLocation,
    ) -> None:
        _price_in_dollars(client, headers, customer, syrup)
        url = f'{API}/partners/{customer.id}/held'
        preview = client.get(
            url, headers=headers, params={'left': f'{syrup.id}:6'}
        ).json()
        assert (preview['currency'], preview['exchange_rate']) == ('USD', None)

        settled = client.post(
            _SETTLE,
            headers=headers,
            json={
                **_body(customer, cafe_shelf, syrup, left_quantity='6'),
                'exchange_rate': '4.25',
            },
        )
        assert settled.status_code == 201, settled.text
        [listed] = _orders(client, headers)
        order = client.get(f'{API}/orders/{listed["id"]}', headers=headers).json()
        assert (order['currency'], order['exchange_rate']) == ('USD', '4.25000000')
        assert order['lines'][0]['unit_price'] == '14.00'
        document = client.get(
            f'{DOCUMENTS}/{settled.json()["id"]}', headers=headers
        ).json()
        assert document['currency'] == 'USD'
        after = client.get(url, headers=headers).json()
        assert after['exchange_rate'] == '4.25000000'

    def test_settling_without_a_rate_in_a_foreign_currency_writes_nothing(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        customer: Partner,
        syrup: ProductTemplate,
        cafe_shelf: StorageLocation,
    ) -> None:
        _price_in_dollars(client, headers, customer, syrup)

        refused = client.post(
            _SETTLE,
            headers=headers,
            json=_body(customer, cafe_shelf, syrup, left_quantity='6'),
        )

        assert refused.status_code == 400, refused.text
        assert 'USD' in refused.json()['detail']['message']
        assert _orders(client, headers) == []
        assert _at(db_session, cafe_shelf) == Decimal('10')

    def test_the_warehouse_preview_names_the_list_currency_and_last_rate(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        cafe_shelf: StorageLocation,
    ) -> None:
        _price_in_dollars(client, headers, customer, syrup)
        params = {
            'partner_id': str(customer.id),
            'date_from': '2025-01-01',
            'date_to': '2025-12-31',
        }

        before = client.get(f'{_SETTLE}/sold', headers=headers, params=params)
        assert before.status_code == 200, before.text
        assert before.json()['terms'] == {
            'currency': 'USD',
            'exchange_rate': None,
        }

        order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '1', unit_price='14.00', is_stock=False)],
            currency='USD',
            exchange_rate='4.25',
        )
        after = client.get(f'{_SETTLE}/sold', headers=headers, params=params)
        assert after.status_code == 200, after.text
        assert after.json()['terms'] == {
            'currency': 'USD',
            'exchange_rate': '4.25000000',
        }

    def test_the_partner_tab_reads_what_is_there_and_what_sold(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        cafe_shelf: StorageLocation,
    ) -> None:
        url = f'{API}/partners/{customer.id}/held'

        before = client.get(url, headers=headers).json()
        counted = client.get(
            url, headers=headers, params={'left': f'{syrup.id}:6'}
        ).json()

        assert before['places'] == [
            {'id': str(cafe_shelf.id), 'name': 'Café Aroma shelf'}
        ]
        [line] = before['lines']
        assert (line['name'], line['on_record'], line['sold']) == (
            'Raspberry syrup',
            '10.000',
            None,
        )
        assert before['last_settled_on'] is None
        [line] = counted['lines']
        assert (line['sold'], line['unit_price'], line['value']) == (
            '4.000',
            '11.500000',
            '46.00',
        )
        assert counted['total_net'] == '46.00'

        typed = client.get(
            url,
            headers=headers,
            params={'left': f'{syrup.id}:6', 'price': f'{syrup.id}:10'},
        ).json()
        assert typed['total_net'] == '40.00'

        settled = client.post(
            _SETTLE,
            headers=headers,
            json=_body(customer, cafe_shelf, syrup, left_quantity='6'),
        )
        assert settled.status_code == 201, settled.text
        after = client.get(url, headers=headers).json()
        assert after['lines'][0]['on_record'] == '6.000'
        assert after['last_settled_on'] is not None
