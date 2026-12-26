"""The seller's tab says when a customer's page offers nothing to order."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.order_link.tests.conftest import API, issue

from ._page import read

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _offer_empty(client: TestClient, headers: dict[str, str], partner: Partner) -> bool:
    answer = client.get(f'{API}/partners/{partner.id}/link', headers=headers)
    assert answer.status_code == 200, answer.text
    return answer.json()['offer_empty']


class TestAnEmptyOffer:
    def test_is_told_before_and_after_issuing_until_a_price_is_set(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        outbox: list[dict[str, Any]],
    ) -> None:
        other = h.create_partner(
            sales_org, sales_user, name='Corner Deli', type='CUSTOMER'
        )
        assert _offer_empty(client, headers, customer) is True

        token = issue(client, headers, customer)
        assert _offer_empty(client, headers, customer) is True
        assert read(client, token)['content']['products'] == []

        # A price of this customer's own fills their offer and nobody else's.
        own = client.put(
            f'/api/v1/sales/prices/customers/{customer.id}/{syrup.id}',
            headers=headers,
            json={'price': '90.00'},
        )
        assert own.status_code in (200, 201), own.text
        assert _offer_empty(client, headers, customer) is False
        assert _offer_empty(client, headers, other) is True
        assert len(read(client, token)['content']['products']) == 1
