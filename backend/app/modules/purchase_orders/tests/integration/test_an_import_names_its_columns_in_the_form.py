"""The column names of an imported sheet arrive as JSON text in the form."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from starlette.testclient import TestClient

pytestmark = pytest.mark.integration

ORDERS = '/api/v1/purchase-orders'
SHEET = b'Product,Count\nTest Product,3\n'


@pytest.fixture
def order_url(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_partner: Any,
    po_template: Any,
) -> str:
    created = client.post(
        ORDERS,
        headers=po_auth_headers,
        json={
            'partner_id': str(po_partner.id),
            'lines': [
                {'product_template_id': str(po_template.id), 'quantity_ordered': 1}
            ],
        },
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    return f'{ORDERS}/{created.json()["id"]}'


def _upload(client: TestClient, headers: dict[str, str], url: str, mapping: str) -> Any:
    return client.post(
        f'{url}/import-lines',
        headers=headers,
        files={'file': ('lines.csv', SHEET, 'text/csv')},
        data={'column_mapping': mapping},
    )


def test_the_columns_named_in_the_form_are_read(
    client: TestClient,
    po_auth_headers: dict[str, str],
    order_url: str,
) -> None:
    response = _upload(
        client,
        po_auth_headers,
        order_url,
        '{"name": "Product", "quantity_ordered": "Count"}',
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    lines = client.get(order_url, headers=po_auth_headers).json()['lines']
    assert [line['quantity_ordered'] for line in lines] == ['1.000', '3.000']


@pytest.mark.parametrize('mapping', ['{name', '[1, 2]', '"name"'])
def test_a_mapping_that_is_no_object_is_refused(
    client: TestClient,
    po_auth_headers: dict[str, str],
    order_url: str,
    mapping: str,
) -> None:
    response = _upload(client, po_auth_headers, order_url, mapping)

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert response.json()['detail']['code'] == 'INVALID_MAPPING_JSON'
