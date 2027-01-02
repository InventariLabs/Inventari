"""A supplier's price per gram is stored to the six places an order line keeps.

12.99 a kilogram is 0.01299 a gram, so four places would change what the
supplier asks.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi import status
from starlette.testclient import TestClient

PRICELIST_URL = '/api/v1/purchase-orders/pricelist'


@pytest.mark.integration
class TestASupplierPriceKeepsSixPlaces:
    def test_a_rate_per_gram_reads_back_as_sent(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        po_partner: Any,
        po_template: Any,
    ) -> None:
        created = client.post(
            PRICELIST_URL,
            headers=po_auth_headers,
            json={
                'partner_id': str(po_partner.id),
                'product_template_id': str(po_template.id),
                'unit_price': 0.01299,
                'valid_from': '2026-01-01',
            },
        )
        assert created.status_code == status.HTTP_201_CREATED, created.text
        url = f'{PRICELIST_URL}/{created.json()["id"]}'
        stored = client.get(url, headers=po_auth_headers).json()['unit_price']
        assert Decimal(stored) == Decimal('0.01299')

        patched = client.patch(
            url, headers=po_auth_headers, json={'unit_price': 0.00004}
        )
        assert patched.status_code == status.HTTP_200_OK, patched.text
        stored = client.get(url, headers=po_auth_headers).json()['unit_price']
        assert Decimal(stored) == Decimal('0.00004')

    @pytest.mark.parametrize('price', ['0.0000001', '100000000', '0'])
    def test_a_price_the_column_cannot_keep_is_refused(
        self,
        price: str,
        client: TestClient,
        po_auth_headers: dict[str, str],
        po_partner: Any,
        po_template: Any,
    ) -> None:
        response = client.post(
            PRICELIST_URL,
            headers=po_auth_headers,
            json={
                'partner_id': str(po_partner.id),
                'product_template_id': str(po_template.id),
                'unit_price': price,
                'valid_from': '2026-01-01',
            },
        )
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
        assert any('unit_price' in e['loc'] for e in response.json()['detail'])
