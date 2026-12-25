"""An order says which address it keeps: the customer's own, or none.

A save that leaves the address out takes the customer's. One that says there
is none, as an order collected in person does, is saved without it, so no
address appears on the order that the person writing it never saw.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API, order_of, stock_line

pytestmark = pytest.mark.integration


class TestACollectedOrderMayNameNoAddress:
    @pytest.mark.parametrize('from_terms', [True, False])
    def test_only_a_save_without_the_key_takes_the_customers_address(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        from_terms: bool,
    ) -> None:
        if from_terms:
            saved = client.put(
                f'{API}/partners/{customer.id}/terms',
                headers=headers,
                json={'delivery_address': 'Back door'},
            )
            assert saved.status_code == 200, saved.text
        lines = [stock_line(syrup, '1')]

        left_out = order_of(client, headers, customer, lines, fulfillment='pickup')
        assert ('Back door' if from_terms else 'Kawowa 1') in left_out[
            'delivery_address'
        ]

        none = order_of(
            client,
            headers,
            customer,
            lines,
            fulfillment='pickup',
            delivery_address=None,
        )
        assert none['delivery_address'] is None
