"""An order is priced once, reserves through a WZ it confirms, and reads the WZ back."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

API = '/api/v1/sales'

pytestmark = pytest.mark.integration


def _create(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    syrup: ProductTemplate,
    quantity: str = '30',
    **extra: Any,
) -> dict[str, Any]:
    body = {
        'partner_id': str(customer.id),
        'lines': [
            {
                'product_template_id': str(syrup.id),
                'quantity': quantity,
                'discount_percent': '7',
                'tax_rate': '23',
            }
        ],
        **extra,
    }
    resp = client.post(f'{API}/orders', headers=headers, json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


class TestAnOrderHoldsItsGoodsThroughAWz:
    def test_a_discount_rounds_the_line_and_not_the_price_of_one(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        order = _create(client, headers, customer, syrup)
        line = order['lines'][0]
        assert line['list_price'] == '11.500000'
        assert line['price_source'] == 'base'
        assert line['unit_price'] == '10.695'
        assert line['line_net'] == '320.85'
        assert order['status'] == 'CONFIRMED'
        assert order['number'].startswith('SO/')

    def test_confirming_creates_a_wz_that_holds_the_record(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = _create(client, headers, customer, syrup)
        assert len(order['documents']) == 1
        assert order['documents'][0]['state'] == 'reserved'
        assert order['lines'][0]['quantity_reserved'] == '30.000'
        assert order['lines'][0]['reserve_state'] == 'full'
