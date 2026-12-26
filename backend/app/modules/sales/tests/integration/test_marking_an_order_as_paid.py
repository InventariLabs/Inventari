"""One press records what an order still misses, whatever has left so far."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.core.exceptions import ServiceRejectionError
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.sales._workflow import mark_paid
from app.modules.sales.models import SalesOrder, SalesPayment
from app.modules.warehouse.tests.integration._documents import complete_document

from ._scene import API, DOCUMENTS, order_of, read, ship, stock_line
from .test_two_confirmations_at_once_leave_one_wz import (
    _backend_pid,
    _wait_until_parked,
)

pytestmark = pytest.mark.integration


def _mark(
    client: TestClient,
    headers: dict[str, str],
    order_id: str,
    version: int | None = None,
) -> Any:
    return client.post(
        f'{API}/orders/{order_id}/mark-paid',
        headers=headers,
        json={'version': version},
    )


def _marked(
    client: TestClient, headers: dict[str, str], order_id: str, amount: str
) -> None:
    """One press records *amount* and leaves the order paid with nothing to pay."""

    before = read(client, headers, order_id)
    assert before['money']['rest_to_pay'] == amount
    response = _mark(client, headers, order_id, before['version'])
    assert response.status_code == 201, response.text
    payment = response.json()
    assert (payment['amount'], payment['method'], payment['note']) == (
        amount,
        None,
        None,
    )
    after = read(client, headers, order_id)
    money = after['money']
    assert money['payment_state'] == 'paid'
    assert (money['rest_to_pay'], money['owed_now']) == ('0.00', '0.00')
    assert len(after['payments']) == len(before['payments']) + 1
    assert payment['paid_on'] == after['payments'][-1]['paid_on']


def _ship_one_paid_bottle(
    client: TestClient, headers: dict[str, str], order: dict[str, Any]
) -> None:
    """Complete the open WZ with one bottle of the priced line and no free one."""

    [open_one] = [d for d in order['documents'] if d['state'] == 'reserved']
    document = client.get(
        f'{DOCUMENTS}/{open_one["document_id"]}', headers=headers
    ).json()
    complete_document(
        client,
        headers,
        open_one['document_id'],
        {
            'lines': [
                {
                    'line_id': line['id'],
                    'done_quantity': '1' if float(line['unit_price']) else '0',
                    'discrepancy_code': 'SHORTAGE',
                }
                for line in document['lines']
            ]
        },
    )


class TestMarkingAnOrderAsPaid:
    @pytest.mark.parametrize(
        'shipped', [None, '4', '10'], ids=['not-shipped', 'in-part', 'in-full']
    )
    def test_one_press_records_the_whole_value_wherever_the_goods_are(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        shipped: str | None,
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        if shipped is not None:
            ship(client, headers, order, quantity=shipped)
        _marked(client, headers, order['id'], '141.45')

    def test_returned_goods_are_not_asked_for(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        ship(client, headers, order)
        order = read(client, headers, order['id'])
        answer = client.post(
            f'{API}/orders/{order["id"]}/returns',
            headers=headers,
            json={
                'version': order['version'],
                'reason_code': 'WRONG_ITEM',
                'lines': [{'line_id': order['lines'][0]['id'], 'quantity': '4'}],
            },
        )
        assert answer.status_code == 201, answer.text
        [back] = [
            d for d in answer.json()['documents'] if d['state'] == 'return_expected'
        ]
        complete_document(client, headers, back['document_id'])
        _marked(client, headers, order['id'], '84.87')

    def test_an_advance_leaves_only_the_rest_to_record(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        advance = client.post(
            f'{API}/orders/{order["id"]}/payments',
            headers=headers,
            json={'amount': '50.00'},
        )
        assert advance.status_code == 201, advance.text
        _marked(client, headers, order['id'], '91.45')

    def test_shipments_that_round_past_the_total_leave_nothing_owed(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        """Two bottles leave one by one while a free one still waits."""

        order = order_of(
            client,
            headers,
            customer,
            [
                stock_line(syrup, '2', unit_price='10.025'),
                stock_line(syrup, '1', unit_price='0'),
            ],
        )
        _ship_one_paid_bottle(client, headers, order)
        order = read(client, headers, order['id'])
        reserved = client.post(
            f'{API}/orders/{order["id"]}/reserve',
            headers=headers,
            json={'version': order['version']},
        )
        assert reserved.status_code == 200, reserved.text
        _ship_one_paid_bottle(client, headers, reserved.json())
        money = read(client, headers, order['id'])['money']
        assert (money['total_gross'], money['shipped_gross']) == ('24.67', '24.68')
        _marked(client, headers, order['id'], '24.68')

    def test_with_nothing_missing_the_press_records_nothing(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        _marked(client, headers, order['id'], '141.45')
        again = _mark(client, headers, order['id'])
        assert again.status_code == 400, again.text
        assert again.json()['detail']['code'] == 'SALES_NOTHING_TO_PAY'
        assert len(read(client, headers, order['id'])['payments']) == 1

    def test_an_offer_takes_no_payment_and_an_older_copy_is_stale(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        offer = order_of(
            client, headers, customer, [stock_line(syrup, '10')], as_offer=True
        )
        refused = _mark(client, headers, offer['id'])
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_STATE_FORBIDS'

        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        stale = _mark(client, headers, order['id'], order['version'] - 1)
        assert stale.status_code == 409, stale.text
        assert read(client, headers, order['id'])['payments'] == []

    def test_two_presses_at_once_leave_one_record(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '10')])
        order_id = uuid.UUID(order['id'])
        maker = async_sessionmaker(bind=async_engine_fixture, expire_on_commit=False)

        async def _press(session: AsyncSession) -> None:
            # No version: only the lock stands between the two presses.
            try:
                await mark_paid(session, sales_org.id, order_id, None, sales_user.id)
            except ServiceRejectionError:
                await session.rollback()
                raise
            await session.commit()

        async def _race() -> tuple[list[BaseException | None], list[SalesPayment]]:
            async with maker() as holder, maker() as first, maker() as second:
                await holder.execute(
                    select(SalesOrder)
                    .where(SalesOrder.id == order_id)
                    .with_for_update()
                )
                pids = [await _backend_pid(first), await _backend_pid(second)]
                tasks = [asyncio.create_task(_press(s)) for s in (first, second)]
                try:
                    for task, pid in zip(tasks, pids, strict=True):
                        await _wait_until_parked(async_engine_fixture, task, pid)
                finally:
                    await holder.rollback()
                    refusals = await asyncio.gather(*tasks, return_exceptions=True)
            async with maker() as reader:
                records = await reader.scalars(
                    select(SalesPayment).where(SalesPayment.order_id == order_id)
                )
                return refusals, list(records)

        refusals, records = asyncio.run(_race())

        assert [str(record.amount) for record in records] == ['141.45']
        [refusal] = [r for r in refusals if r is not None]
        assert isinstance(refusal, ServiceRejectionError)
