"""A sheet makes orders that wait for the seller, refuses by row, and answers once."""

from __future__ import annotations

import base64
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.public_api import core_api
from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API

pytestmark = pytest.mark.integration


def _upload(
    client: TestClient, headers: dict[str, str], sheet: str, mapping: str = '{}'
) -> Any:
    return client.post(
        f'{API}/orders/import',
        headers=headers,
        files={'file': ('orders.csv', sheet.encode('utf-8'), 'text/csv')},
        data={'mapping': mapping},
    )


SHEET = (
    'customer,customer_order_number,sku,quantity,unit_price,promised_date\n'
    'Café Aroma,PO-1,SYR-1,"2,5",,15.11.2026\n'
    '  café   aroma ,PO-1,SYR-1,1,10.00,28.11.2026\n'
    'Café Aroma,PO-2,SYR-1,3,,\n'
    'Nobody Ltd,PO-3,SYR-1,1,,\n'
    'Café Aroma,PO-4,SYR-1,1,,\n'
    'Café Aroma,PO-4,NOPE-9,1,,\n'
)


class TestASheetOfOrdersIsAnsweredOnce:
    def test_each_readable_order_waits_for_the_seller_and_the_rest_is_refused_by_row(
        self,
        client: TestClient,
        headers: dict[str, str],
        monkeypatch: pytest.MonkeyPatch,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        mailed: list[Any] = []

        async def _mail(**kwargs: Any) -> None:
            mailed.append(kwargs)

        monkeypatch.setattr(core_api.email, 'send_with_attachment_async', _mail)
        response = _upload(client, headers, SHEET)
        assert response.status_code == 200, response.text
        body = response.json()
        assert body['created'] == 2
        assert [e['row'] for e in body['errors']] == [4, 5, 6]
        assert 'Nobody Ltd' in body['errors'][0]['error']
        assert 'NOPE-9' in body['errors'][2]['error']
        assert 'row 6' in body['errors'][1]['error']
        assert body['refused_file']['filename'] == 'orders-refused.csv'
        raw = base64.b64decode(body['refused_file']['content_base64']).decode('utf-8')
        assert raw.count('\n') == 4
        assert mailed == []

        orders = client.get(f'{API}/orders', headers=headers).json()['items']
        assert len(orders) == 2
        assert {o['status'] for o in orders} == {'AWAITING'}
        assert {o['origin'] for o in orders} == {'imported'}
        by_reference = {o['customer_reference']: o for o in orders}
        first = client.get(
            f'{API}/orders/{by_reference["PO-1"]["id"]}', headers=headers
        ).json()
        assert [ln['quantity'] for ln in first['lines']] == ['2.500', '1.000']
        assert first['lines'][1]['price_source'] == 'typed'
        assert first['lines'][1]['unit_price'] == '10.00'
        assert first['promised_date'] == '2026-11-15'

    def test_each_imported_order_is_counted_and_waits_in_to_do(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        response = _upload(client, headers, SHEET)
        assert response.status_code == 200, response.text
        orders = client.get(f'{API}/orders', headers=headers).json()['items']
        ids = {order['id'] for order in orders}
        assert len(ids) == 2

        start = client.get(f'{API}/start', headers=headers).json()
        assert start['counts']['to_confirm'] == 2
        waiting = [row for row in start['todo'] if row['kind'] == 'confirm']
        assert {row['order_id'] for row in waiting} == ids
        by_reference = {order['customer_reference']: order['id'] for order in orders}
        first = next(row for row in waiting if row['order_id'] == by_reference['PO-1'])
        assert first['wanted_date'] == '2026-11-15'
        assert first['line_count'] == 2

    def test_a_dot_in_a_column_of_decimal_commas_is_thousands_not_a_decimal(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        sheet = (
            'customer,customer_order_number,sku,quantity\n'
            'Café Aroma,PO-1,SYR-1,"1.250"\n'
            'Café Aroma,PO-2,SYR-1,"2,5"\n'
        )
        response = _upload(client, headers, sheet)
        assert response.status_code == 200, response.text
        orders = client.get(f'{API}/orders', headers=headers).json()['items']
        quantities = {}
        for row in orders:
            order = client.get(f'{API}/orders/{row["id"]}', headers=headers).json()
            quantities[row['customer_reference']] = order['lines'][0]['quantity']
        assert quantities == {'PO-1': '1250.000', 'PO-2': '2.500'}

    def test_the_mapping_names_the_columns_of_a_sheet_that_uses_other_headers(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        sheet = 'Kto,Nr,Kod,Ile\nCafé Aroma,Z-9,SYR-1,4\n'
        mapping = (
            '{"customer": "Kto", "customer_order_number": "Nr", '
            '"sku": "Kod", "quantity": "Ile"}'
        )
        response = _upload(client, headers, sheet, mapping)
        assert response.status_code == 200, response.text
        assert response.json()['created'] == 1
        analyzed = client.post(
            f'{API}/orders/import/analyze',
            headers=headers,
            files={'file': ('orders.csv', sheet.encode('utf-8'), 'text/csv')},
        )
        assert analyzed.status_code == 200, analyzed.text
        assert analyzed.json()['headers'] == ['Kto', 'Nr', 'Kod', 'Ile']

    def test_a_mislabelled_xlsx_is_refused_with_a_next_step(
        self, client: TestClient, headers: dict[str, str]
    ) -> None:
        response = client.post(
            f'{API}/orders/import/analyze',
            headers={**headers, 'Accept-Language': 'pl'},
            files={
                'file': (
                    'orders.xlsx',
                    b'not a zip file',
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                )
            },
        )

        assert response.status_code == 400
        detail = response.json()['detail']
        assert detail['code'] == 'SHEET_UNREADABLE'
        assert 'Sprawdź' in detail['message']
