"""An invoice record nobody has invoiced says what the customer keeps of a shipment."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.warehouse.tests.integration._documents import complete_document

from ._scene import API, order_of, read, ship, stock_line

pytestmark = pytest.mark.integration


def _shipped(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    syrup: ProductTemplate,
    *fees: dict[str, Any],
) -> dict[str, Any]:
    order = order_of(
        client,
        headers,
        customer,
        [stock_line(syrup, '10', unit_price='10.00'), *fees],
    )
    ship(client, headers, order)
    return read(client, headers, order['id'])


def _send_back(
    client: TestClient,
    headers: dict[str, str],
    order: dict[str, Any],
    quantity: str,
) -> dict[str, Any]:
    stock = next(line for line in order['lines'] if line['is_stock'])
    asked = client.post(
        f'{API}/orders/{order["id"]}/returns',
        headers=headers,
        json={
            'version': order['version'],
            'reason_code': 'WRONG_ITEM',
            'lines': [{'line_id': stock['id'], 'quantity': quantity}],
        },
    )
    assert asked.status_code == 201, asked.text
    for document in asked.json()['documents']:
        if document['state'] == 'return_expected':
            complete_document(client, headers, document['document_id'])
    return read(client, headers, order['id'])


def _report(
    client: TestClient,
    headers: dict[str, str],
    record: dict[str, Any],
    **body: Any,
) -> dict[str, Any]:
    response = client.post(
        f'{API}/invoice-records/{record["id"]}/outcome', headers=headers, json=body
    )
    assert response.status_code == 200, response.text
    answered: dict[str, Any] = response.json()
    return answered


def _billed(record: dict[str, Any]) -> tuple[list[str], str]:
    data = record['record']
    return [line['quantity'] for line in data['lines']], data['total_gross']


class TestGoodsSentBackBeforeInvoicingLeaveTheRecord:
    def test_the_record_and_what_is_owed_both_say_what_was_kept(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        order = _shipped(client, headers, customer, syrup)

        order = _send_back(client, headers, order, '4')

        [record] = order['invoice_records']
        assert _billed(record) == (['6.000'], '73.80')
        assert record['record']['lines'][0]['net'] == '60.00'
        assert '6.000' in record['text']
        assert order['money']['owed_now'] == '73.80'
        assert order['money']['shipped_gross'] == '73.80'
        assert order['money']['payment_state'] == 'unpaid'

        paid = client.post(
            f'{API}/orders/{order["id"]}/payments',
            headers=headers,
            json={'amount': '73.80', 'method': 'transfer'},
        )
        assert paid.status_code == 201, paid.text
        money = read(client, headers, order['id'])['money']
        assert (money['payment_state'], money['owed_now']) == ('paid', '0.00')
        assert money['balance_to_return'] == '0.00'

    def test_an_invoiced_record_stays_as_it_was_invoiced(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        """Holds with and without the correction: an issued invoice is never edited."""
        order = _shipped(client, headers, customer, syrup)
        _report(
            client,
            headers,
            order['invoice_records'][0],
            outcome='invoiced',
            invoice_number='FV/1',
        )

        order = _send_back(client, headers, read(client, headers, order['id']), '4')

        [record] = order['invoice_records']
        assert _billed(record) == (['10.000'], '123.00')
        assert order['money']['owed_now'] == '73.80'

    def test_a_record_reopened_after_a_return_says_what_was_kept(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        order = _shipped(client, headers, customer, syrup)
        record = order['invoice_records'][0]
        _report(client, headers, record, outcome='sent')
        order = _send_back(client, headers, read(client, headers, order['id']), '4')
        assert _billed(order['invoice_records'][0]) == (['10.000'], '123.00')

        reopened = client.post(
            f'{API}/invoice-records/{record["id"]}/reopen', headers=headers
        )

        assert reopened.status_code == 200, reopened.text
        assert _billed(reopened.json()) == (['6.000'], '73.80')
        assert read(client, headers, order['id'])['money']['owed_now'] == '73.80'

    def test_a_refusal_after_a_return_leaves_a_record_of_what_was_kept(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        order = _shipped(client, headers, customer, syrup)
        record = order['invoice_records'][0]
        _report(client, headers, record, outcome='sent')
        _send_back(client, headers, read(client, headers, order['id']), '4')

        failed = _report(
            client,
            headers,
            record,
            outcome='failed',
            reason='Unknown tax id',
            retry_may_help=True,
        )

        assert _billed(failed) == (['6.000'], '73.80')

    def test_a_shipment_sent_back_whole_leaves_nothing_to_invoice(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        order = _shipped(client, headers, customer, syrup)

        order = _send_back(client, headers, order, '10')

        assert order['invoice_records'] == []
        assert order['money']['owed_now'] == '0.00'
        waiting = client.get(f'{API}/invoice-records', headers=headers).json()
        assert waiting['items'] == []

    def test_a_fee_stays_billed_when_all_the_goods_come_back(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        order = _shipped(
            client,
            headers,
            customer,
            syrup,
            {
                'name': 'Delivery',
                'is_stock': False,
                'quantity': '1',
                'unit_price': '10.00',
                'tax_rate': '0',
            },
        )

        order = _send_back(client, headers, order, '10')

        [record] = order['invoice_records']
        assert _billed(record) == (['1.000'], '10.00')
        assert order['money']['owed_now'] == '10.00'
