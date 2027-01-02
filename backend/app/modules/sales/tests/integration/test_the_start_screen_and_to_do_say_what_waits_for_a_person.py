"""The start screen counts what waits for a person; To do gets only work that has no WZ yet."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.core.contracts import WorkItemDTO, WorkItemQueryDTO
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.sales._work_items import list_work_items_async
from app.modules.sales.models import SalesOrder
from tests.integration._shelf import run_in_async_session

from ._customer_door import submit
from ._scene import API, order_of, ship, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _yesterday() -> str:
    return (date.today() - timedelta(days=1)).isoformat()


def _work_items(
    engine: AsyncEngine, org: Organization, user: User
) -> list[WorkItemDTO]:
    async def _read(session: AsyncSession) -> list[WorkItemDTO]:
        items, _ = await list_work_items_async(
            session,
            org.id,
            WorkItemQueryDTO(
                date_to=date.today() + timedelta(days=30), limit=50, user_id=user.id
            ),
        )
        return items

    return run_in_async_session(engine, _read)


class TestTheStartScreenSaysWhatWaitsForAPerson:
    def test_the_counts_follow_the_orders(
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
        unstocked = h.create_template(sales_org, name='Not yet in', sku='NEW-1')
        client.put(
            f'{API}/prices/base/{unstocked.id}', headers=headers, json={'price': '3'}
        )
        order_of(client, headers, customer, [stock_line(syrup, '10')])
        order_of(
            client,
            headers,
            customer,
            [stock_line(unstocked, '5')],
            promised_date=_yesterday(),
        )
        shipped = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, shipped)
        start = client.get(f'{API}/start', headers=headers)
        assert start.status_code == 200, start.text
        body = start.json()
        assert body['counts']['ready_to_ship'] == 1
        assert body['counts']['late'] == 1
        assert body['counts']['waiting_for_goods'] >= 1
        assert body['counts']['owed_now'] == '141.45'
        assert body['counts']['owed_orders'] == 1
        assert [o['number'] for o in body['owed']] == [shipped['number']]
        assert {t['kind'] for t in body['todo']} >= {'ready', 'late'}

    def test_a_late_order_stands_above_everything_else_on_start(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        """Neither a customer's order to confirm nor an urgent one not yet due
        stands above a broken promise date."""
        urgent = order_of(
            client, headers, customer, [stock_line(syrup, '1')], urgent=True
        )
        late = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '1')],
            promised_date=_yesterday(),
        )
        submit(async_engine_fixture, sales_org, customer, (syrup, '1'))
        todo = client.get(f'{API}/start', headers=headers).json()['todo']
        assert [t['late'] for t in todo] == [True, False, False]
        assert todo[0]['order_id'] == late['id']
        assert [t['kind'] for t in todo[1:]] == ['confirm', 'ready']
        assert todo[2]['order_id'] == urgent['id']

    def test_an_order_that_is_done_is_still_an_order(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        db_session: Session,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        def _start() -> dict[str, Any]:
            body: dict[str, Any] = client.get(f'{API}/start', headers=headers).json()
            return body

        # Another organization's orders say nothing about this one's.
        stranger = h.create_org('Stranger', ['sales'])
        db_session.add(SalesOrder(organization_id=stranger.id, number='SO/X'))
        db_session.commit()
        assert _start()['has_orders'] is False

        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order)
        paid = client.post(
            f'{API}/orders/{order["id"]}/payments',
            headers=headers,
            json={'amount': order['money']['total_gross'], 'method': 'cash'},
        )
        assert paid.status_code in (200, 201), paid.text

        body = _start()
        assert (body['todo'], body['owed']) == ([], [])
        assert body['has_orders'] is True

    def test_to_do_gets_a_late_order_with_nothing_reserved_but_not_one_with_a_wz(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        unstocked = h.create_template(sales_org, name='Not yet in', sku='NEW-1')
        client.put(
            f'{API}/prices/base/{unstocked.id}', headers=headers, json={'price': '3'}
        )
        nothing_held = order_of(
            client,
            headers,
            customer,
            [stock_line(unstocked, '5')],
            promised_date=_yesterday(),
        )
        order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '10')],
            promised_date=_yesterday(),
        )
        items = _work_items(async_engine_fixture, sales_org, sales_user)
        assert [i.number for i in items] == [nothing_held['number']]
        assert items[0].kind == 'sales_late'
        assert items[0].action_href == f'/sales/orders/{nothing_held["id"]}'
        assert items[0].sentence == (
            'The order is late and nothing is reserved for it — Café Aroma'
        )

    def test_the_provider_words_its_sentence_in_the_readers_language(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        db_session: Any,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        unstocked = h.create_template(sales_org, name='Not yet in', sku='NEW-1')
        client.put(
            f'{API}/prices/base/{unstocked.id}', headers=headers, json={'price': '3'}
        )
        order_of(
            client,
            headers,
            customer,
            [stock_line(unstocked, '5')],
            promised_date=_yesterday(),
        )
        sales_user.preferred_language = 'pl'
        db_session.commit()
        items = _work_items(async_engine_fixture, sales_org, sales_user)
        assert (
            items[0].sentence
            == 'Zamówienie jest spóźnione i nic nie jest zarezerwowane — Café Aroma'
        )
