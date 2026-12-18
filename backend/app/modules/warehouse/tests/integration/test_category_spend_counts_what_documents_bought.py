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

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.modules.warehouse.tests.integration._documents import (
    DOCUMENTS,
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
    price: str = '30.00',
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
                    'unit_price': price,
                }
            ],
        },
    )


def _correct(
    client: TestClient, headers: dict[str, str], document: dict[str, Any], delta: int
) -> None:
    correction = client.post(
        '/api/v1/warehouse/corrections',
        headers=headers,
        json={
            'corrects_document_id': document['id'],
            'reason_code': 'DATA_ENTRY_ERROR',
            'lines': [{'original_line_number': 1, 'quantity_delta': delta}],
        },
    )
    assert correction.status_code == status.HTTP_201_CREATED, correction.text
    confirm_document(client, headers, correction.json()['id'])
    complete_document(client, headers, correction.json()['id'])


def _draft_a_return(
    client: TestClient,
    headers: dict[str, str],
    partner: Any,
    shelf: Any,
    template: Any,
    sold: int,
) -> dict[str, Any]:
    """Four received, *sold* of them dispatched, two of those on a return draft."""
    received = _receive(client, headers, partner, shelf, template, 4)
    issue = _run(
        client,
        headers,
        {
            'type': 'OUT',
            'partner_id': str(partner.id),
            'source_location_id': str(shelf.id),
            'lines': [
                {
                    'item_id': received['lines'][0]['item_id'],
                    'expected_quantity': sold,
                }
            ],
        },
    )
    returned = client.post(
        f'{DOCUMENTS}/{issue["id"]}/return',
        headers=headers,
        json={
            'reason_code': 'DAMAGED',
            'lines': [{'original_line_number': 1, 'return_quantity': 2}],
        },
    )
    assert returned.status_code == status.HTTP_201_CREATED, returned.text
    draft: dict[str, Any] = returned.json()
    return draft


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


def test_a_second_receipt_at_another_price_is_valued_at_its_own(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Any,
    doc_target_location: Any,
    doc_template: Any,
) -> None:
    """Four at 30.00 and six at 40.00: 360.00, not ten at the first price.

    The category rows and the forecast read the same sum as the cost
    analysis's total, so the record's first price cannot price the top-up.
    """
    _receive(
        client, doc_auth_headers, doc_partner, doc_target_location, doc_template, 4
    )
    _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        6,
        price='40.00',
    )

    assert _spent(client, doc_auth_headers) == (360.0, 360.0)
    forecast = client.get('/api/v1/stats/expense-forecast', headers=doc_auth_headers)
    assert forecast.status_code == status.HTTP_200_OK, forecast.text
    assert forecast.json()['top_cost_drivers'][0]['total_spent'] == 360.0


@pytest.mark.parametrize(
    ('delta', 'spent'),
    [
        pytest.param(2, 180.0, id='upwards counts the added goods'),
        # The total keeps what the receipt posted, and so do the categories.
        pytest.param(-2, 120.0, id='downwards leaves both figures'),
    ],
)
def test_a_corrected_receipt_reads_the_same_in_both_figures(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Any,
    doc_target_location: Any,
    doc_template: Any,
    delta: int,
    spent: float,
) -> None:
    receipt = _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        4,
    )

    _correct(client, doc_auth_headers, receipt, delta)

    assert _spent(client, doc_auth_headers) == (spent, spent)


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
    returned = _draft_a_return(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        sold,
    )
    confirm_document(client, doc_auth_headers, returned['id'])
    complete_document(client, doc_auth_headers, returned['id'])

    assert _spent(client, doc_auth_headers) == (120.0, 120.0)
    patterns = client.get('/api/v1/stats/purchase-patterns', headers=doc_auth_headers)
    assert patterns.status_code == status.HTTP_200_OK, patterns.text
    # One receipt is one purchase; the return beside it is not a second.
    assert patterns.json()['top_recurring_products'] == []


def test_a_line_added_to_a_return_by_hand_buys_nothing(
    h: ModuleTestHelper,
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Any,
    doc_target_location: Any,
    doc_template: Any,
) -> None:
    returned = _draft_a_return(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        2,
    )
    extra = h.create_template(doc_org, name='Gift wrap')
    line = returned['lines'][0]
    edited = client.put(
        f'{DOCUMENTS}/{returned["id"]}',
        headers=doc_auth_headers,
        json={
            'lines': [
                {
                    'item_id': line['item_id'],
                    'product_template_id': line['product_template_id'],
                    'expected_quantity': 2,
                },
                {
                    'product_template_id': str(extra.id),
                    'expected_quantity': 1,
                    'unit_price': '50.00',
                },
            ]
        },
    )
    assert edited.status_code == status.HTTP_200_OK, edited.text
    confirm_document(client, doc_auth_headers, returned['id'])
    complete_document(client, doc_auth_headers, returned['id'])

    assert _spent(client, doc_auth_headers) == (120.0, 120.0)


def test_a_return_corrected_upwards_buys_nothing(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Any,
    doc_target_location: Any,
    doc_template: Any,
) -> None:
    returned = _draft_a_return(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        2,
    )
    confirm_document(client, doc_auth_headers, returned['id'])
    completed = complete_document(client, doc_auth_headers, returned['id'])

    _correct(client, doc_auth_headers, completed, 1)

    assert _spent(client, doc_auth_headers) == (120.0, 120.0)
