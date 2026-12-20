"""An order handed over in person reads true: ready, handed over and its row.

The order reserves what the shelf holds and hands it over from the order
itself. Its state follows the quantities: waiting, ready and handed over;
a pickup order has pickup words; the list row names the promised day and the
lines; a payment takes one of the offered methods.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation

from ..conftest import stock_of
from ._scene import API, order_of, read, stock_line

pytestmark = pytest.mark.integration


def _handover(
    client: TestClient,
    headers: dict[str, str],
    order: dict[str, Any],
) -> Any:
    return client.post(
        f'{API}/orders/{order["id"]}/handover',
        headers=headers,
        json={'version': order['version']},
    )


class TestAnOrderHandedOverInPersonReadsTrue:
    def test_a_ready_order_hands_over_once_and_lines_read_handed_over(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        line = order['lines'][0]
        assert order['shipping_state'] == 'ready'
        assert line['reserve_state'] == 'full'
        assert line['fulfillment_state'] == 'ready'

        done = _handover(client, headers, order)
        assert done.status_code == 200, done.text
        body = done.json()
        assert body['shipping_state'] == 'shipped'
        line = body['lines'][0]
        assert line['quantity_shipped'] == '2.000'
        assert line['quantity_reserved'] == '0.000'
        assert line['reserve_state'] == 'none'
        assert line['fulfillment_state'] == 'handed_over'
        assert [doc['state'] for doc in body['documents']] == ['shipped']

        again = _handover(client, headers, body)
        assert again.status_code == 400, again.text
        assert (
            read(client, headers, order['id'])['lines'][0]['quantity_shipped']
            == '2.000'
        )

    def test_handover_takes_goods_that_arrived_on_the_shelf_since_confirmation(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        assert order['documents'] == []
        assert order['shipping_state'] == 'confirmed'
        line = order['lines'][0]
        assert line['fulfillment_state'] == 'waiting'

        stock_of(async_engine_fixture, db_session, sales_org, syrup, shelf, '2')
        arrived = read(client, headers, order['id'])
        line = arrived['lines'][0]
        assert line['quantity_reserved'] == '0.000'
        assert line['goods_available'] == '2.000'
        assert line['fulfillment_state'] == 'available'
        assert arrived['shipping_state'] == 'confirmed'

        done = _handover(client, headers, arrived)
        assert done.status_code == 200, done.text
        body = done.json()
        assert body['shipping_state'] == 'shipped'
        line = body['lines'][0]
        assert line['quantity_shipped'] == '2.000'
        assert line['quantity_reserved'] == '0.000'
        assert line['fulfillment_state'] == 'handed_over'

    def test_handover_with_nothing_ready_is_refused(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        refused = _handover(client, headers, order)
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_NOTHING_TO_HAND_OVER'
        assert read(client, headers, order['id'])['shipping_state'] == 'confirmed'

    def test_pickup_and_delivery_are_kept_and_the_list_names_the_day_and_lines(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        promised = (date.today() + timedelta(days=5)).isoformat()
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '2')],
            fulfillment='pickup',
            promised_date=promised,
        )
        assert order['fulfillment'] == 'pickup'

        listed = client.get(f'{API}/orders', headers=headers).json()['items'][0]
        assert listed['fulfillment'] == 'pickup'
        assert listed['promised_date'] == promised
        assert [
            (line['name'], line['quantity'], line['is_stock'])
            for line in listed['lines']
        ] == [('Raspberry syrup', '2.000', True)]

        changed = client.patch(
            f'{API}/orders/{order["id"]}',
            headers=headers,
            json={'version': order['version'], 'fulfillment': 'delivery'},
        )
        assert changed.status_code == 200, changed.text
        assert changed.json()['fulfillment'] == 'delivery'

    def test_a_payment_takes_an_offered_method_only(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        refused = client.post(
            f'{API}/orders/{order["id"]}/payments',
            headers=headers,
            json={'amount': '10.00', 'method': 'cash in hand'},
        )
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_PAYMENT_METHOD_UNKNOWN'

        accepted = client.post(
            f'{API}/orders/{order["id"]}/payments',
            headers=headers,
            json={'amount': '10.00', 'method': 'blik'},
        )
        assert accepted.status_code == 201, accepted.text
        assert accepted.json()['method'] == 'blik'
