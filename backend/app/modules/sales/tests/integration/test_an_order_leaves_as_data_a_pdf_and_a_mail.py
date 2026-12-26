"""An order leaves as a PDF and an e-mail; what it ships leaves as invoice records."""

from __future__ import annotations

import re
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.public_api import core_api
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.sales import _documents

from ._scene import API, order_of, stock_line

pytestmark = pytest.mark.integration


class TestAnOrderLeavesAsDataAPdfAndAMail:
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

    @pytest.mark.parametrize(
        ('language', 'printed', 'foreign'),
        [
            ('pl', ('90,00', '10,00', '23,00', '180,00', '221,40 EUR'), '.'),
            ('en', ('90.00', '10.00', '23.00', '180.00', '221.40 EUR'), ','),
        ],
    )
    def test_the_confirmation_writes_amounts_the_way_its_language_does(
        self,
        client: TestClient,
        headers: dict[str, str],
        monkeypatch: pytest.MonkeyPatch,
        db_session: Any,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        language: str,
        printed: tuple[str, ...],
        foreign: str,
    ) -> None:
        sales_org.settings = {**(sales_org.settings or {}), 'language': language}
        db_session.commit()
        pages: list[str] = []

        def _capture(page: str) -> bytes:
            pages.append(page)
            return b'%PDF'

        monkeypatch.setattr(_documents._svc, 'render_to_pdf', _capture)
        line = {
            **stock_line(syrup, '2'),
            'unit_price': '100',
            'discount_percent': '10',
        }
        order = order_of(client, headers, customer, [line])
        response = client.get(f'{API}/orders/{order["id"]}/pdf', headers=headers)
        assert response.status_code == 200, response.text
        cells = re.findall(r'<td class="right">([^<]*)</td>', pages[0])
        assert set(printed) <= set(cells), cells
        assert not [cell for cell in cells if foreign in cell]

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
        detail = response.json()['detail']
        assert detail['code'] == 'PARTNER_HAS_NO_EMAIL'
        assert 'customer' in detail['message'].casefold()
