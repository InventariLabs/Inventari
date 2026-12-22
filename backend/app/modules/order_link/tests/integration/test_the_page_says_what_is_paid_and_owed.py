"""What the customer's page says about an order's money is what Sales has recorded."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.modules.sales.tests.integration._scene import API as SALES
from app.modules.sales.tests.integration._scene import read as sales_order
from app.modules.sales.tests.integration._scene import ship

from ._page import read, sent

pytestmark = [
    pytest.mark.integration,
    pytest.mark.usefixtures('frozen_clock', '_sales_event_subscription'),
]


def _money(client: TestClient, token: str) -> dict[str, Any]:
    order = read(client, token)['content']['orders'][0]
    keys = ('payment_state', 'paid', 'owed_now', 'balance_to_return', 'due_on')
    return {key: order[key] for key in keys}


def test_the_money_follows_the_shipment_and_the_payment(
    client: TestClient,
    headers: dict[str, str],
    syrup: ProductTemplate,
    stocked: Item,
    token: str,
) -> None:
    order_id = sent(client, token, (syrup, '4'))['order_id']
    nothing = {
        'payment_state': 'unpaid',
        'paid': '0.00',
        'owed_now': '0.00',
        'balance_to_return': '0.00',
        'due_on': None,
    }
    assert _money(client, token) == nothing

    confirmed = client.post(
        f'{SALES}/orders/{order_id}/confirm', headers=headers, json={}
    )
    assert confirmed.status_code == 200, confirmed.text
    ship(client, headers, sales_order(client, headers, order_id))

    recorded = sales_order(client, headers, order_id)['money']
    owed = _money(client, token)
    assert owed['owed_now'] == recorded['owed_now'] != '0.00'
    assert owed['due_on'] == recorded['due_on'] is not None

    paid = client.post(
        f'{SALES}/orders/{order_id}/payments',
        headers=headers,
        json={'amount': recorded['owed_now'], 'method': 'cash'},
    )
    assert paid.status_code == 201, paid.text
    assert _money(client, token) == {
        **nothing,
        'payment_state': 'paid',
        'paid': recorded['owed_now'],
    }
