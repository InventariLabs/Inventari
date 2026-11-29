"""A category's spend follows what the documents bought.

A receipt into a place that already holds the product tops that record up, and
a correction can raise a receipt afterwards: both are goods bought, and both
count. A customer's return is a receipt by type and buys nothing, whether it
lands on the record it left or opens a new one.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from starlette.testclient import TestClient

from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)

pytestmark = pytest.mark.integration


def _run(
    client: TestClient, headers: dict[str, str], payload: dict[str, Any]
) -> dict[str, Any]:
    created = create_document(client, headers, payload)
    confirm_document(client, headers, created['id'])
    return complete_document(client, headers, created['id'])


def _receive(
    client: TestClient,
    headers: dict[str, str],
    partner: Any,
    shelf: Any,
    template: Any,
    quantity: int,
) -> dict[str, Any]:
    return _run(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(shelf.id),
            'lines': [
                {
                    'product_template_id': str(template.id),
                    'expected_quantity': quantity,
                    'unit_price': '30.00',
                }
            ],
        },
    )


def _spent(client: TestClient, headers: dict[str, str]) -> tuple[float, float]:
    """``(the categories together, the organization's total)``."""
    response = client.get('/api/v1/stats/cost-analysis', headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    data = response.json()
    rows = data['top_expensive_categories']
    return sum(r['total_spent'] for r in rows), data['total_spent']


def test_a_second_receipt_onto_the_same_record_counts(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Any,
    doc_target_location: Any,
    doc_template: Any,
) -> None:
    for quantity in (4, 6):
        _receive(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
            quantity,
        )

    assert _spent(client, doc_auth_headers) == (300.0, 300.0)


def test_a_receipt_corrected_upwards_counts_the_added_goods(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Any,
    doc_target_location: Any,
    doc_template: Any,
) -> None:
    receipt = _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        4,
    )

    correction = client.post(
        '/api/v1/warehouse/corrections',
        headers=doc_auth_headers,
        json={
            'corrects_document_id': receipt['id'],
            'reason_code': 'DATA_ENTRY_ERROR',
            'lines': [{'original_line_number': 1, 'quantity_delta': 2}],
        },
    )
    assert correction.status_code == status.HTTP_201_CREATED, correction.text
    confirm_document(client, doc_auth_headers, correction.json()['id'])
    complete_document(client, doc_auth_headers, correction.json()['id'])

    assert _spent(client, doc_auth_headers) == (180.0, 180.0)


@pytest.mark.parametrize(
    'sold',
    [
        pytest.param(2, id='back onto the record it left'),
        pytest.param(4, id='onto a new record after the last one was sold'),
    ],
)
def test_a_customer_return_buys_nothing(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Any,
    doc_target_location: Any,
    doc_template: Any,
    sold: int,
) -> None:
    received = _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        4,
    )
    issue = _run(
        client,
        doc_auth_headers,
        {
            'type': 'OUT',
            'partner_id': str(doc_partner.id),
            'source_location_id': str(doc_target_location.id),
            'lines': [
                {
                    'item_id': received['lines'][0]['item_id'],
                    'expected_quantity': sold,
                }
            ],
        },
    )

    returned = client.post(
        f'/api/v1/warehouse/documents/{issue["id"]}/return',
        headers=doc_auth_headers,
        json={
            'reason_code': 'DAMAGED',
            'lines': [{'original_line_number': 1, 'return_quantity': 2}],
        },
    )
    assert returned.status_code == status.HTTP_201_CREATED, returned.text
    confirm_document(client, doc_auth_headers, returned.json()['id'])
    complete_document(client, doc_auth_headers, returned.json()['id'])

    assert _spent(client, doc_auth_headers) == (120.0, 120.0)
    patterns = client.get('/api/v1/stats/purchase-patterns', headers=doc_auth_headers)
    assert patterns.status_code == status.HTTP_200_OK, patterns.text
    # One receipt is one purchase; the return beside it is not a second.
    assert patterns.json()['top_recurring_products'] == []
