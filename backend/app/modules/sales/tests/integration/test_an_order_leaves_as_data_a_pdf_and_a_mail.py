"""An order leaves as a copy and a plain CSV built from the order, a PDF and an e-mail."""

from __future__ import annotations

import csv
import io
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.public_api import core_api
from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.sales._invoice import CSV_COLUMNS

from ._scene import API, order_of, read, ship, stock_line

pytestmark = pytest.mark.integration


class TestAnOrderLeavesAsDataAPdfAndAMail:
    def test_the_csv_is_built_from_the_order_and_has_the_documented_columns(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '30', discount_percent='7')],
            customer_reference='PO-77',
        )
        ship(client, headers, order, quantity='12')
        response = client.get(
            f'{API}/orders/{order["id"]}/invoice-data.csv', headers=headers
        )
        assert response.status_code == 200, response.text
        assert response.headers['content-type'].startswith('text/csv')
        rows = list(csv.DictReader(io.StringIO(response.text)))
        assert list(rows[0].keys()) == list(CSV_COLUMNS)
        row = rows[0]
        assert row['customer_order_number'] == 'PO-77'
        assert row['customer_name'] == 'Café Aroma'
        assert row['customer_tax_id'] == 'PL5252525252'
        assert row['quantity_ordered'] == '30.000'
        assert row['quantity_shipped'] == '12.000'
        assert row['unit_price_net'] == '10.70'
        assert row['line_net'] == '321.00'
        assert row['tax_rate_percent'] == '23.00'

    def test_the_external_invoice_number_is_kept_on_the_order(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        ship(client, headers, order)
        saved = client.patch(
            f'{API}/orders/{order["id"]}',
            headers=headers,
            json={
                'version': order['version'],
                'external_invoice_number': 'FV 12/2026',
            },
        )
        assert saved.status_code == 200, saved.text
        data = client.get(
            f'{API}/orders/{order["id"]}/invoice-data', headers=headers
        ).json()
        assert data['external_invoice_number'] == 'FV 12/2026'
        assert read(client, headers, order['id'])['external_invoice_number'] == (
            'FV 12/2026'
        )

    def test_the_confirmation_is_a_pdf(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        response = client.get(f'{API}/orders/{order["id"]}/pdf', headers=headers)
        assert response.status_code == 200, response.text
        assert response.headers['content-type'] == 'application/pdf'
        assert response.content.startswith(b'%PDF')

    def test_sending_mails_the_pdf_to_the_customer(
        self,
        client: TestClient,
        headers: dict[str, str],
        monkeypatch: pytest.MonkeyPatch,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        sent: list[dict[str, Any]] = []

        async def _send(**kwargs: Any) -> None:
            sent.append(kwargs)

        monkeypatch.setattr(core_api.email, 'send_with_attachment_async', _send)
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        response = client.post(f'{API}/orders/{order["id"]}/send', headers=headers)
        assert response.status_code == 204, response.text
        assert sent[0]['to_email'] == 'cafe@example.com'
        assert sent[0]['attachment_bytes'].startswith(b'%PDF')
        assert order['number'].replace('/', '-') in sent[0]['attachment_filename']

    def test_a_customer_without_an_address_to_mail_is_told_so(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Any,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        customer.email = None
        db_session.commit()
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        response = client.post(f'{API}/orders/{order["id"]}/send', headers=headers)
        assert response.status_code == 400, response.text
        assert response.json()['detail']['code'] == 'PARTNER_HAS_NO_EMAIL'
