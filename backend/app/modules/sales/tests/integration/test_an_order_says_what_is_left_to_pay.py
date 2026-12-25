"""What is left to pay on the whole order, beside what is owed for goods handed over.

A deposit on goods not made yet leaves nothing owed now and the rest of the price still
to come. The two figures meet once everything is handed over, and an ended order asks
for nothing beyond what left on it.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.warehouse.tests.integration._documents import complete_document

from ._scene import API, order_of, read, ship, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _money(
    client: TestClient, headers: dict[str, str], order: dict[str, Any]
) -> tuple[str, str]:
    """``(left to pay on the order, owed now)``."""
    money = read(client, headers, order['id'])['money']
    return money['left_to_pay'], money['owed_now']


def _pay(
    client: TestClient, headers: dict[str, str], order: dict[str, Any], amount: str
) -> None:
    paid = client.post(
        f'{API}/orders/{order["id"]}/payments',
        headers=headers,
        json={'amount': amount, 'method': 'cash'},
    )
    assert paid.status_code == 201, paid.text


def _end(
    client: TestClient, headers: dict[str, str], order: dict[str, Any], how: str
) -> None:
    ended = client.post(f'{API}/orders/{order["id"]}/{how}', headers=headers, json={})
    assert ended.status_code == 200, ended.text


@pytest.fixture
def order(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    syrup: ProductTemplate,
    stocked: Item,
    trading: dict[str, Any],
) -> dict[str, Any]:
    """Ten at 20.00 with no tax: 200.00, all of it on the shelf."""
    return order_of(
        client,
        headers,
        customer,
        [stock_line(syrup, '10', unit_price='20.00', tax_rate='0')],
    )


class TestWhatIsLeftToPay:
    def test_a_deposit_leaves_the_rest_until_the_goods_are_handed_over(
        self, client: TestClient, headers: dict[str, str], order: dict[str, Any]
    ) -> None:
        assert _money(client, headers, order) == ('200.00', '0.00')
        _pay(client, headers, order, '50')
        assert _money(client, headers, order) == ('150.00', '0.00')

        ship(client, headers, order)

        assert _money(client, headers, order) == ('150.00', '150.00')
        _pay(client, headers, order, '150')
        assert _money(client, headers, order) == ('0.00', '0.00')

    def test_part_of_the_goods_handed_over_still_leaves_the_whole_rest(
        self, client: TestClient, headers: dict[str, str], order: dict[str, Any]
    ) -> None:
        _pay(client, headers, order, '50')
        ship(client, headers, order, quantity='4')
        assert _money(client, headers, order) == ('150.00', '30.00')

    def test_returned_goods_and_a_refund_move_what_is_left(
        self, client: TestClient, headers: dict[str, str], order: dict[str, Any]
    ) -> None:
        _pay(client, headers, order, '50')
        ship(client, headers, order)
        shipped = read(client, headers, order['id'])
        back = client.post(
            f'{API}/orders/{order["id"]}/returns',
            headers=headers,
            json={
                'version': shipped['version'],
                'reason_code': 'WRONG_ITEM',
                'lines': [{'line_id': shipped['lines'][0]['id'], 'quantity': '4'}],
            },
        )
        assert back.status_code == 201, back.text
        [waiting] = [
            d for d in back.json()['documents'] if d['state'] == 'return_expected'
        ]
        complete_document(client, headers, waiting['document_id'])
        assert _money(client, headers, order) == ('70.00', '70.00')

        _pay(client, headers, order, '-20')
        assert _money(client, headers, order) == ('90.00', '90.00')

    def test_an_order_cancelled_before_anything_left_asks_for_nothing(
        self, client: TestClient, headers: dict[str, str], order: dict[str, Any]
    ) -> None:
        _pay(client, headers, order, '50')
        _end(client, headers, order, 'cancel')
        assert _money(client, headers, order) == ('0.00', '0.00')
        money = read(client, headers, order['id'])['money']
        assert money['balance_to_return'] == '50.00'

    @pytest.mark.parametrize('how', ['cancel', 'close'])
    def test_an_order_ended_after_a_part_asks_only_for_that_part(
        self,
        client: TestClient,
        headers: dict[str, str],
        order: dict[str, Any],
        how: str,
    ) -> None:
        _pay(client, headers, order, '50')
        ship(client, headers, order, quantity='4')
        _end(client, headers, order, how)
        assert _money(client, headers, order) == ('30.00', '30.00')

    def test_services_are_left_to_pay_before_the_order_closes(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        priced: dict[str, Any],
    ) -> None:
        lesson = order_of(
            client,
            headers,
            customer,
            [
                {
                    'name': 'Lesson',
                    'is_stock': False,
                    'quantity': '1',
                    'unit_price': '15.00',
                    'tax_rate': '0',
                }
            ],
        )
        assert _money(client, headers, lesson) == ('15.00', '0.00')
        _end(client, headers, lesson, 'close')
        assert _money(client, headers, lesson) == ('15.00', '15.00')
