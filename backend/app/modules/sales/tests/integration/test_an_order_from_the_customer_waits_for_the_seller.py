"""An order the customer sent holds nothing, never lapses, and is confirmed or refused by the seller."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.sales.sales_api import sales_api
from app.modules.sales.schemas import OrderLineInput
from tests.integration._shelf import run_in_async_session

from ._scene import API, read

pytestmark = pytest.mark.integration


def _submit(
    engine: AsyncEngine,
    org: Organization,
    customer: Partner,
    product: ProductTemplate,
    quantity: str = '5',
) -> UUID:
    async def _go(session: AsyncSession) -> UUID:
        order = await sales_api.submit_order_async(
            session,
            org.id,
            partner_id=customer.id,
            lines=[OrderLineInput(product_template_id=product.id, quantity=quantity)],
        )
        return order.id

    return run_in_async_session(engine, _go)


class TestAnOrderFromTheCustomerWaitsForTheSeller:
    def test_it_reserves_nothing_is_not_an_offer_and_has_no_expiry(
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
        order_id = _submit(async_engine_fixture, sales_org, customer, syrup)
        order = read(client, headers, str(order_id))
        assert order['status'] == 'AWAITING'
        assert order['origin'] == 'link'
        assert order['partner_email'] == 'cafe@example.com'
        assert order['partner_phone'] is None
        assert order['valid_until'] is None
        assert order['documents'] == []
        assert order['lines'][0]['list_price'] == '11.500000'
        start = client.get(f'{API}/start', headers=headers).json()
        assert 'awaiting_confirmation' not in start
        waiting = [row for row in start['todo'] if row['kind'] == 'confirm']
        assert [row['order_id'] for row in waiting] == [str(order_id)]

    def test_the_seller_confirms_it_and_the_goods_are_held_then(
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
        order_id = _submit(async_engine_fixture, sales_org, customer, syrup)
        confirmed = client.post(
            f'{API}/orders/{order_id}/confirm', headers=headers, json={}
        )
        assert confirmed.status_code == 200, confirmed.text
        body = confirmed.json()
        assert body['status'] == 'CONFIRMED'
        assert [d['state'] for d in body['documents']] == ['reserved']

    def test_a_refusal_keeps_its_reason_and_who_ended_the_order(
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
        order_id = _submit(async_engine_fixture, sales_org, customer, syrup)
        silent = client.post(
            f'{API}/orders/{order_id}/refuse', headers=headers, json={}
        )
        assert silent.status_code == 400, silent.text
        assert silent.json()['detail']['code'] == 'SALES_REFUSAL_NEEDS_REASON'
        refused = client.post(
            f'{API}/orders/{order_id}/refuse',
            headers=headers,
            json={'reason': 'Out of season'},
        )
        assert refused.status_code == 200, refused.text
        body = refused.json()
        assert body['status'] == 'CANCELLED'
        assert body['ended_reason'] == 'Out of season'
        assert body['ended_by'] == 'seller'

    def test_the_customer_can_take_it_back_until_the_seller_confirms(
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
        order_id = _submit(async_engine_fixture, sales_org, customer, syrup)

        async def _withdraw(session: AsyncSession) -> str:
            return (
                await sales_api.withdraw_order_async(
                    session, sales_org.id, order_id, 'Changed my mind'
                )
            ).status

        assert run_in_async_session(async_engine_fixture, _withdraw) == 'CANCELLED'
        body = read(client, headers, str(order_id))
        assert body['ended_by'] == 'customer'
        assert body['ended_reason'] == 'Changed my mind'

    def test_an_order_the_seller_typed_cannot_be_refused_this_way(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        typed = client.post(
            f'{API}/orders',
            headers=headers,
            json={
                'partner_id': str(customer.id),
                'as_offer': True,
                'lines': [{'product_template_id': str(syrup.id), 'quantity': '1'}],
            },
        ).json()
        refused = client.post(
            f'{API}/orders/{typed["id"]}/refuse', headers=headers, json={'reason': 'x'}
        )
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_STATE_FORBIDS'
