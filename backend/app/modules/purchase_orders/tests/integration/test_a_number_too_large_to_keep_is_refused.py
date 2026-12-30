"""A number past what its column holds is refused at the door."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from starlette.testclient import TestClient

pytestmark = pytest.mark.integration

ORDERS = '/api/v1/purchase-orders'
RULES = f'{ORDERS}/reorder-rules'
SETTINGS = f'{ORDERS}/settings'


def test_an_approval_threshold_too_large_leaves_the_setting(
    client: TestClient, po_auth_headers: dict[str, str]
) -> None:
    before = client.get(SETTINGS, headers=po_auth_headers).json()

    response = client.put(
        SETTINGS, headers=po_auth_headers, json={'approval_threshold': '1e15'}
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, response.text
    assert client.get(SETTINGS, headers=po_auth_headers).json() == before


def test_an_order_line_too_large_is_refused(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_partner: Any,
    po_template: Any,
) -> None:
    response = client.post(
        ORDERS,
        headers=po_auth_headers,
        json={
            'partner_id': str(po_partner.id),
            'lines': [
                {
                    'product_template_id': str(po_template.id),
                    'quantity_ordered': '1e12',
                }
            ],
        },
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, response.text


@pytest.mark.parametrize('field', ['min_quantity', 'max_quantity', 'safety_stock'])
def test_a_reorder_threshold_too_large_is_refused(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_template: Any,
    po_location: Any,
    field: str,
) -> None:
    rule = {
        'product_template_id': str(po_template.id),
        'location_id': str(po_location.id),
        'min_quantity': '5',
        'max_quantity': '20',
        'safety_stock': '2',
    }

    refused = client.post(RULES, headers=po_auth_headers, json=rule | {field: '1e12'})
    assert refused.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, refused.text
    created = client.post(RULES, headers=po_auth_headers, json=rule)
    assert created.status_code == status.HTTP_201_CREATED, created.text
    url = f'{RULES}/{created.json()["id"]}'
    patched = client.patch(url, headers=po_auth_headers, json={field: '1e12'})

    assert patched.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, patched.text
    assert client.get(url, headers=po_auth_headers).json() == created.json()
