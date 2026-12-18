"""Goods received on a warehouse receipt are purchases in the purchase patterns.

The record a receipt opens is born with the reason ``document_execution`` and
the document type ``IN``. Purchase patterns leave out the records that were
born some other way than a purchase (an opened package, a transfer remainder),
and a receipt must not be among them: it is how a warehouse buys.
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


def _open_a_lot(
    client: TestClient,
    headers: dict[str, str],
    shelf: Any,
    template: Any,
    quantity: str,
    price: str,
) -> None:
    """Stock already on the shelf before the receipts arrive, entered by hand."""
    response = client.post(
        '/api/v1/items',
        headers=headers,
        json={
            'name': template.name,
            'template_id': str(template.id),
            'quantity': quantity,
            'purchase_price': price,
            'location_id': str(shelf.id),
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text


def _receive(
    client: TestClient,
    headers: dict[str, str],
    partner: Any,
    target: Any,
    template: Any,
    price: str,
    quantity: str = '1',
) -> None:
    created = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(target.id),
            'lines': [
                {
                    'product_template_id': str(template.id),
                    'expected_quantity': quantity,
                    'unit_price': price,
                }
            ],
        },
    )
    confirm_document(client, headers, created['id'])
    complete_document(client, headers, created['id'])


def test_two_receipts_of_a_product_are_two_purchases(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Any,
    doc_target_location: Any,
    doc_source_location: Any,
    doc_template: Any,
) -> None:
    # A receipt into a place that already holds the product tops that record
    # up, so two purchases are two records in two places.
    for shelf, price in (
        (doc_target_location, '20.00'),
        (doc_source_location, '24.00'),
    ):
        _receive(
            client,
            doc_auth_headers,
            doc_partner,
            shelf,
            doc_template,
            price,
        )

    response = client.get('/api/v1/stats/purchase-patterns', headers=doc_auth_headers)

    assert response.status_code == status.HTTP_200_OK, response.text
    rows = {r['name']: r for r in response.json()['top_recurring_products']}
    assert doc_template.name in rows
    assert rows[doc_template.name]['total_purchases_last_6_months'] == 2


def test_two_receipts_onto_one_record_are_two_purchases(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Any,
    doc_target_location: Any,
    doc_template: Any,
) -> None:
    """A second delivery tops up the record the first one opened.

    It is still a purchase somebody paid for: three units at 20.00 and two
    more at the same price make five, and 100.00 spent in two deliveries —
    not the 60.00 of the first one alone.
    """
    _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        '20.00',
        quantity='3',
    )
    _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        '20.00',
        quantity='2',
    )

    response = client.get('/api/v1/stats/purchase-patterns', headers=doc_auth_headers)

    assert response.status_code == status.HTTP_200_OK, response.text
    rows = {r['name']: r for r in response.json()['top_recurring_products']}
    row = rows[doc_template.name]
    assert row['total_purchases_last_6_months'] == 2
    assert row['total_spent'] == 100.0
    assert row['avg_quantity'] == 2.5


def test_a_second_delivery_is_valued_at_the_price_it_arrived_at(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Any,
    doc_target_location: Any,
    doc_template: Any,
) -> None:
    """The record keeps the first delivery's price, so the top-up needs its own.

    Ten units at 4.00 and six more at 5.00 were paid for on two receipts:
    70.00 in two purchases, not sixteen units at the first delivery's 4.00.
    The average price is what a unit cost — 70.00 over sixteen units, 4.38 —
    not the 35.00 of one purchase.
    """
    _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        '4.00',
        quantity='10',
    )
    _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        '5.00',
        quantity='6',
    )

    response = client.get('/api/v1/stats/purchase-patterns', headers=doc_auth_headers)

    assert response.status_code == status.HTTP_200_OK, response.text
    rows = {r['name']: r for r in response.json()['top_recurring_products']}
    row = rows[doc_template.name]
    assert row['total_purchases_last_6_months'] == 2
    assert row['total_spent'] == 70.0
    assert row['avg_price'] == 4.38


def test_an_opening_lot_and_two_receipts_reach_the_hand_sum(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Any,
    doc_target_location: Any,
    doc_source_location: Any,
    doc_template: Any,
) -> None:
    """A lot that stood already and a delivery topped up later are all purchases.

    One unit at 79.40 stood on the shelf, three arrived at 79.40 and two more
    at 80.00 onto the record the first receipt opened: 477.60 in three
    purchases. The record keeps the first delivery's price, so the top-up is
    worth what its own receipt cost, and the lot and the received record are
    one product row.
    """
    _open_a_lot(
        client,
        doc_auth_headers,
        doc_source_location,
        doc_template,
        '1',
        '79.40',
    )
    _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        '79.40',
        quantity='3',
    )
    _receive(
        client,
        doc_auth_headers,
        doc_partner,
        doc_target_location,
        doc_template,
        '80.00',
        quantity='2',
    )

    response = client.get('/api/v1/stats/purchase-patterns', headers=doc_auth_headers)

    assert response.status_code == status.HTTP_200_OK, response.text
    rows = {r['name']: r for r in response.json()['top_recurring_products']}
    row = rows[doc_template.name]
    assert row['total_spent'] == 477.6
    assert row['total_purchases_last_6_months'] == 3
    assert row['avg_quantity'] == 2.0
    assert row['avg_price'] == 79.6
