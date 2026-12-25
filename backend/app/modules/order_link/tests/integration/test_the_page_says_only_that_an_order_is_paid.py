"""Of an order's money the customer's page learns its value and whether it is paid."""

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

_NOT_TOLD = {'payment_state', 'paid', 'owed_now', 'balance_to_return', 'due_on'}


def _keys(value: Any) -> set[str]:
    """Every key anywhere in the public answer."""

    if isinstance(value, dict):
        return set(value).union(*(_keys(item) for item in value.values()))
    if isinstance(value, list):
        return set().union(*(_keys(item) for item in value))
    return set()


def _paid_in_full(client: TestClient, token: str) -> bool:
    page = read(client, token)
    assert not _keys(page) & _NOT_TOLD
    answer: bool = page['content']['orders'][0]['paid_in_full']
    return answer


def _pay(
    client: TestClient, headers: dict[str, str], order_id: str, amount: str
) -> None:
    response = client.post(
        f'{SALES}/orders/{order_id}/payments',
        headers=headers,
        json={'amount': amount},
    )
    assert response.status_code == 201, response.text


def _confirmed(
    client: TestClient, headers: dict[str, str], token: str, product: ProductTemplate
) -> str:
    order_id: str = sent(client, token, (product, '4'))['order_id']
    response = client.post(
        f'{SALES}/orders/{order_id}/confirm', headers=headers, json={}
    )
    assert response.status_code == 200, response.text
    return order_id


def test_an_order_reads_paid_only_once_the_seller_has_all_of_it(
    client: TestClient,
    headers: dict[str, str],
    syrup: ProductTemplate,
    stocked: Item,
    token: str,
) -> None:
    order_id = _confirmed(client, headers, token, syrup)
    ship(client, headers, sales_order(client, headers, order_id))
    assert _paid_in_full(client, token) is False

    _pay(client, headers, order_id, '1.00')
    assert _paid_in_full(client, token) is False

    marked = client.post(
        f'{SALES}/orders/{order_id}/mark-paid', headers=headers, json={}
    )
    assert marked.status_code == 201, marked.text
    assert _paid_in_full(client, token) is True

    _pay(client, headers, order_id, '1.00')
    assert _paid_in_full(client, token) is False


def test_an_ended_order_with_money_to_give_back_does_not_read_paid(
    client: TestClient,
    headers: dict[str, str],
    syrup: ProductTemplate,
    stocked: Item,
    token: str,
) -> None:
    order_id = _confirmed(client, headers, token, syrup)
    _pay(client, headers, order_id, '10.00')
    cancelled = client.post(
        f'{SALES}/orders/{order_id}/cancel', headers=headers, json={}
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()['money']['balance_to_return'] == '10.00'

    assert _paid_in_full(client, token) is False
