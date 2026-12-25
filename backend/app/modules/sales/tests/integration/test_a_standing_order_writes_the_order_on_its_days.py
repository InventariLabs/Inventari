"""Standing orders: the customer's order written on its days, and seen by production."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import date, timedelta
from typing import Any

import pytest
import time_machine
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker
from sqlalchemy.orm import Session

from app import database
from app.core.context import ModuleContext
from app.core.events import event_bus
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.sales.module import _write_due_orders

from ..conftest import stock_of
from ._scene import API, order_of, stock_line
from ._sources import InDays

pytestmark = pytest.mark.integration


def _standing(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    product: ProductTemplate,
    next_date: str,
    **extra: Any,
) -> dict[str, Any]:
    response = client.post(
        f'{API}/partners/{customer.id}/standing-orders',
        headers=headers,
        json={
            'every_days': 7,
            'next_date': next_date,
            'lines': [{'product_template_id': str(product.id), 'quantity': '12'}],
            **extra,
        },
    )
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


def _orders(client: TestClient, headers: dict[str, str]) -> list[dict[str, Any]]:
    response = client.get(f'{API}/orders', headers=headers)
    assert response.status_code == 200, response.text
    rows: list[dict[str, Any]] = response.json()['items']
    return [
        client.get(f'{API}/orders/{row["id"]}', headers=headers).json() for row in rows
    ]


@pytest.fixture
def hourly_pass(
    monkeypatch: pytest.MonkeyPatch, async_engine_fixture: AsyncEngine
) -> Callable[[], None]:
    """The scheduled pass as startup registers it, on the test's database."""

    monkeypatch.setattr(
        database,
        'AsyncSessionLocal',
        async_sessionmaker(bind=async_engine_fixture, expire_on_commit=False),
    )
    return lambda: asyncio.run(_write_due_orders(ModuleContext(event_bus=event_bus)))


class TestAStandingOrderWritesTheOrderOnItsDays:
    @pytest.mark.parametrize(
        ('as_offer', 'status'), [(False, 'CONFIRMED'), (True, 'OFFER')]
    )
    def test_the_order_is_written_on_its_day_at_that_days_price(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        headers: dict[str, str],
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
        hourly_pass: Callable[[], None],
        frozen_clock: time_machine.Traveller,
        as_offer: bool,
        status: str,
    ) -> None:
        terms = client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'standing_as_offer': as_offer},
        )
        assert terms.status_code == 200, terms.text
        day = date.today() + timedelta(days=7)
        _standing(client, headers, customer, syrup, day.isoformat())
        hourly_pass()
        assert _orders(client, headers) == []
        dearer = client.put(
            f'{API}/prices/base/{syrup.id}',
            headers=headers,
            json={'price': '13.00', 'version': 1},
        )
        assert dearer.status_code == 200, dearer.text

        frozen_clock.shift(timedelta(days=7))
        headers = h.get_auth_headers(sales_user)
        hourly_pass()
        hourly_pass()

        [order] = _orders(client, headers)
        assert (order['status'], order['origin']) == (status, 'standing')
        assert order['promised_date'] == day.isoformat()
        [line] = order['lines']
        assert (line['quantity'], line['unit_price']) == ('12.000', '13.00')
        [standing] = client.get(
            f'{API}/partners/{customer.id}/standing-orders', headers=headers
        ).json()['items']
        assert standing['next_date'] == (day + timedelta(days=7)).isoformat()
        assert standing['problem'] is None

    def test_days_missed_leave_one_order_and_the_end_date_stops_it(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        headers: dict[str, str],
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
        hourly_pass: Callable[[], None],
        frozen_clock: time_machine.Traveller,
    ) -> None:
        today = date.today()
        _standing(
            client,
            headers,
            customer,
            syrup,
            today.isoformat(),
            end_date=(today + timedelta(days=21)).isoformat(),
        )

        frozen_clock.shift(timedelta(days=22))
        headers = h.get_auth_headers(sales_user)
        hourly_pass()
        frozen_clock.shift(timedelta(days=30))
        headers = h.get_auth_headers(sales_user)
        hourly_pass()

        assert len(_orders(client, headers)) == 1
        [standing] = client.get(
            f'{API}/partners/{customer.id}/standing-orders', headers=headers
        ).json()['items']
        assert standing['ended'] is True

    @pytest.mark.usefixtures('frozen_clock')
    def test_a_day_the_order_cannot_be_written_on_is_said_on_start(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
        hourly_pass: Callable[[], None],
    ) -> None:
        _standing(client, headers, customer, syrup, date.today().isoformat())
        gone = client.delete(f'{API}/prices/base/{syrup.id}', headers=headers)
        assert gone.status_code == 204, gone.text

        hourly_pass()

        assert _orders(client, headers) == []
        start = client.get(f'{API}/start', headers=headers).json()
        [problem] = start['standing_problems']
        assert problem['partner_name'] == 'Café Aroma'
        assert 'Raspberry syrup' in problem['problem']


def _switch(
    client: TestClient, headers: dict[str, str], customer: Partner, door: str
) -> None:
    response = client.patch(f'/api/v1/partners/{customer.id}/{door}', headers=headers)
    assert response.status_code == 200, response.text


def _standing_of(
    client: TestClient, headers: dict[str, str], customer: Partner
) -> dict[str, Any]:
    [standing] = client.get(
        f'{API}/partners/{customer.id}/standing-orders', headers=headers
    ).json()['items']
    body: dict[str, Any] = standing
    return body


def _on_start(client: TestClient, headers: dict[str, str]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = client.get(f'{API}/start', headers=headers).json()[
        'standing_problems'
    ]
    return rows


class TestAnInactiveCustomerGetsNoOrder:
    def test_the_due_day_waits_and_says_why_until_the_customer_is_back(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        headers: dict[str, str],
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
        hourly_pass: Callable[[], None],
        frozen_clock: time_machine.Traveller,
    ) -> None:
        """Three days are missed while inactive; one order is written, for the latest."""

        first = date.today() + timedelta(days=7)
        _standing(client, headers, customer, syrup, first.isoformat())
        _switch(client, headers, customer, 'deactivate')
        # Nothing is owed yet, so nothing needs a person.
        assert _on_start(client, headers) == []

        frozen_clock.shift(timedelta(days=7))
        headers = h.get_auth_headers(sales_user)
        hourly_pass()

        assert _orders(client, headers) == []
        [problem] = _on_start(client, headers)
        assert problem['partner_id'] == str(customer.id)
        assert problem['partner_name'] == 'Café Aroma'
        assert 'inactive' in problem['problem']
        standing = _standing_of(client, headers, customer)
        assert standing['next_date'] == first.isoformat()
        assert standing['problem'] == problem['problem']

        frozen_clock.shift(timedelta(days=15))
        headers = h.get_auth_headers(sales_user)
        hourly_pass()
        assert _orders(client, headers) == []
        _switch(client, headers, customer, 'activate')
        assert _on_start(client, headers) == []
        assert _standing_of(client, headers, customer)['problem'] is None
        hourly_pass()
        hourly_pass()

        [order] = _orders(client, headers)
        assert (order['status'], order['origin']) == ('CONFIRMED', 'standing')
        standing = _standing_of(client, headers, customer)
        assert standing['next_date'] == (first + timedelta(days=21)).isoformat()

    def test_an_order_already_written_stays_as_it_is(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        headers: dict[str, str],
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
        hourly_pass: Callable[[], None],
        frozen_clock: time_machine.Traveller,
    ) -> None:
        _standing(client, headers, customer, syrup, date.today().isoformat())
        hourly_pass()
        written = _orders(client, headers)
        assert len(written) == 1

        _switch(client, headers, customer, 'deactivate')
        frozen_clock.shift(timedelta(days=7))
        headers = h.get_auth_headers(sales_user)
        hourly_pass()

        [order] = _orders(client, headers)
        for kept in ('id', 'status', 'version', 'lines', 'documents'):
            assert order[kept] == written[0][kept]

    def test_an_ended_standing_order_asks_for_nobody(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        headers: dict[str, str],
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        hourly_pass: Callable[[], None],
        frozen_clock: time_machine.Traveller,
        trading: dict[str, Any],
    ) -> None:
        today = date.today()
        _standing(
            client,
            headers,
            customer,
            syrup,
            today.isoformat(),
            end_date=(today + timedelta(days=3)).isoformat(),
        )
        _switch(client, headers, customer, 'deactivate')
        hourly_pass()
        assert len(_on_start(client, headers)) == 1

        frozen_clock.shift(timedelta(days=7))
        headers = h.get_auth_headers(sales_user)
        hourly_pass()

        assert _on_start(client, headers) == []
        assert _standing_of(client, headers, customer)['ended'] is True


class TestAStandingOrderPricesInTheCustomersCurrency:
    def test_a_product_priced_only_on_a_foreign_list_is_saved_and_ordered_at_its_price(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        headers: dict[str, str],
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        hourly_pass: Callable[[], None],
        frozen_clock: time_machine.Traveller,
    ) -> None:
        listed = h.create_template(sales_org, name='Only listed', sku='LST-2')
        db_session.commit()
        stock_of(
            async_engine_fixture,
            db_session,
            sales_org,
            listed,
            trading['shelf'],
            '20',
        )
        price_list = client.post(
            f'{API}/price-lists',
            headers=headers,
            json={'name': 'Dollars', 'currency': 'USD'},
        ).json()
        row = client.post(
            f'{API}/price-lists/{price_list["id"]}/rows',
            headers=headers,
            json={
                'product_template_id': str(listed.id),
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
        order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '1', unit_price='1.00', is_stock=False)],
            currency='USD',
            exchange_rate='4.25',
        )
        day = date.today() + timedelta(days=7)
        _standing(client, headers, customer, listed, day.isoformat())

        frozen_clock.shift(timedelta(days=7))
        headers = h.get_auth_headers(sales_user)
        hourly_pass()

        [order] = [
            row for row in _orders(client, headers) if row['origin'] == 'standing'
        ]
        assert (order['status'], order['currency']) == ('CONFIRMED', 'USD')
        assert order['exchange_rate'] == '4.25000000'
        [line] = order['lines']
        assert (line['quantity'], line['unit_price']) == ('12.000', '14.00')

    @pytest.mark.usefixtures('frozen_clock')
    def test_with_no_last_rate_it_records_a_problem_and_writes_no_order(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
        hourly_pass: Callable[[], None],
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
        today = date.today()
        _standing(client, headers, customer, syrup, today.isoformat())

        hourly_pass()

        assert _orders(client, headers) == []
        [standing] = client.get(
            f'{API}/partners/{customer.id}/standing-orders', headers=headers
        ).json()['items']
        assert standing['next_date'] == today.isoformat()
        assert 'USD' in standing['problem']


class TestProductionSeesTheComingDemand:
    def test_the_days_still_to_come_are_listed_for_production(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        in_days: InDays,
    ) -> None:
        _standing(client, headers, customer, syrup, in_days(3))

        response = client.get(
            '/api/v1/maker/production/needs/demand',
            headers=headers,
            params={'days': 14},
        )

        assert response.status_code == 200, response.text
        assert [
            (row['name'], row['day'], row['quantity'], row['note'])
            for row in response.json()['items']
        ] == [
            ('Raspberry syrup', in_days(3), '12.000', 'Café Aroma'),
            ('Raspberry syrup', in_days(10), '12.000', 'Café Aroma'),
        ]

    def test_an_inactive_customers_days_are_left_out(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        in_days: InDays,
    ) -> None:
        _standing(client, headers, customer, syrup, in_days(3))

        def days() -> list[str]:
            response = client.get(
                '/api/v1/maker/production/needs/demand',
                headers=headers,
                params={'days': 14},
            )
            assert response.status_code == 200, response.text
            return [row['day'] for row in response.json()['items']]

        _switch(client, headers, customer, 'deactivate')
        assert days() == []
        _switch(client, headers, customer, 'activate')
        assert days() == [in_days(3), in_days(10)]
