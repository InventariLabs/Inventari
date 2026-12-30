"""A supplier sent with a threshold change does not change how the change is judged."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from starlette.testclient import TestClient

pytestmark = pytest.mark.integration

RULES = '/api/v1/purchase-orders/reorder-rules'


@pytest.fixture
def rule_url(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_template: Any,
    po_location: Any,
) -> str:
    created = client.post(
        RULES,
        headers=po_auth_headers,
        json={
            'product_template_id': str(po_template.id),
            'location_id': str(po_location.id),
            'min_quantity': '10',
            'max_quantity': '20',
        },
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    return f'{RULES}/{created.json()["id"]}'


@pytest.mark.parametrize(
    ('change', 'code'),
    [
        ({'max_quantity': '5'}, 'REORDER_MAX_BELOW_MIN'),
        ({'min_quantity': '30'}, 'REORDER_MAX_BELOW_MIN'),
        ({'safety_stock': '-1'}, 'REORDER_SAFETY_STOCK_NEGATIVE'),
    ],
    ids=['maximum-lowered', 'minimum-raised', 'safety-stock-negative'],
)
def test_a_refused_threshold_is_named_and_nothing_is_saved(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_partner: Any,
    rule_url: str,
    change: dict[str, str],
    code: str,
) -> None:
    before = client.get(rule_url, headers=po_auth_headers).json()

    response = client.patch(
        rule_url,
        headers=po_auth_headers,
        json={**change, 'preferred_partner_id': str(po_partner.id)},
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert response.json()['detail']['code'] == code
    assert client.get(rule_url, headers=po_auth_headers).json() == before


def test_both_thresholds_and_the_supplier_save_together(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_partner: Any,
    rule_url: str,
) -> None:
    # Each new threshold is wrong against the old other one, and right together.
    response = client.patch(
        rule_url,
        headers=po_auth_headers,
        json={
            'min_quantity': '30',
            'max_quantity': '40',
            'preferred_partner_id': str(po_partner.id),
        },
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    saved = client.get(rule_url, headers=po_auth_headers).json()
    assert float(saved['min_quantity']) == 30
    assert float(saved['max_quantity']) == 40
    assert saved['preferred_partner_id'] == str(po_partner.id)
