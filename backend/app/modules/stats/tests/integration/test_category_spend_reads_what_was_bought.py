"""A category's spend is what was bought into it, whatever happened next.

The cost analysis reads it off the records: a record bought in the window
counts with the quantity it was born with, wherever it stands and however
little of it is left, and goods a rescan adds to a record count on the day of
the rescan. A number typed over a record's quantity is not a purchase.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.module_scope import get_claimed_context_tags
from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.storage_location import StorageLocation

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

URL = '/api/v1/stats/cost-analysis'


def _buy(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    category: Category,
    **fields: Any,
) -> str:
    """Four bottles at 30.00 each, entered by hand."""
    response = client.post(
        '/api/v1/items',
        headers=headers,
        json={
            'name': 'Olive oil',
            'quantity': 4,
            'purchase_price': '30.00',
            'location_id': str(shelf.id),
            'category_id': str(category.id),
            **fields,
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    item_id: str = response.json()['id']
    return item_id


def _change(
    client: TestClient, headers: dict[str, str], item_id: str, verb: str, qty: int
) -> None:
    response = client.patch(
        f'/api/v1/items/{item_id}/{verb}', headers=headers, json={'quantity': qty}
    )
    assert response.status_code == status.HTTP_200_OK, response.text


def _row(
    client: TestClient, headers: dict[str, str], category: Category
) -> dict[str, Any]:
    response = client.get(URL, headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    rows = {r['category_name']: r for r in response.json()['top_expensive_categories']}
    row: dict[str, Any] = rows.get(category.name, {})
    return row


def test_opening_using_and_using_up_a_purchase_leave_its_spend(
    client: TestClient,
    auth_headers: dict[str, str],
    test_storage_location: StorageLocation,
    test_category: Category,
) -> None:
    item_id = _buy(client, auth_headers, test_storage_location, test_category)

    _change(client, auth_headers, item_id, 'consume', 1)
    after_use = _row(client, auth_headers, test_category)
    opened = client.post(
        f'/api/v1/items/{item_id}/use-partially', headers=auth_headers, json={}
    )
    assert opened.status_code == status.HTTP_200_OK, opened.text
    after_opening = _row(client, auth_headers, test_category)
    _change(client, auth_headers, item_id, 'consume', 2)
    used_up = _row(client, auth_headers, test_category)

    for row in (after_use, after_opening, used_up):
        assert row['total_spent'] == 120.0
        # The opened unit is a record of its own, and no second purchase.
        assert row['items_count'] == 1


def test_a_number_typed_over_the_quantity_is_no_purchase(
    client: TestClient,
    auth_headers: dict[str, str],
    test_storage_location: StorageLocation,
    test_category: Category,
) -> None:
    """A raise typed over the quantity is a correction, not a purchase.

    The category and the total keep what was bought: the receipt layer a raise
    posts is internal, and typing the number back down changes neither figure.
    """
    item_id = _buy(client, auth_headers, test_storage_location, test_category)

    _change(client, auth_headers, item_id, 'quantity', 10)
    # An edit writes a history row too, one that holds no numbers to add up.
    renamed = client.put(
        f'/api/v1/items/{item_id}', headers=auth_headers, json={'name': 'Oil'}
    )
    assert renamed.status_code == status.HTTP_200_OK, renamed.text

    assert _row(client, auth_headers, test_category)['total_spent'] == 120.0
    summary = client.get(URL, headers=auth_headers)
    assert summary.status_code == status.HTTP_200_OK, summary.text
    assert summary.json()['total_spent'] == 120.0

    _change(client, auth_headers, item_id, 'quantity', 2)

    assert _row(client, auth_headers, test_category)['total_spent'] == 120.0
    summary = client.get(URL, headers=auth_headers)
    assert summary.status_code == status.HTTP_200_OK, summary.text
    assert summary.json()['total_spent'] == 120.0


def test_a_rescan_counts_on_its_own_day(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_storage_location: StorageLocation,
    test_category: Category,
) -> None:
    """Bought before the window and scanned in again inside it: only the
    scanned units are the window's spend."""
    barcode = '5901234123457'
    item_id = _buy(
        client, auth_headers, test_storage_location, test_category, barcode=barcode
    )
    record = db_session.get(Item, UUID(item_id))
    assert record is not None
    record.created_at = datetime.now(UTC) - timedelta(days=40)
    db_session.commit()
    assert _row(client, auth_headers, test_category) == {}

    scanned = client.post(
        f'/api/v1/labels/scan/{barcode}/assign',
        headers=auth_headers,
        json={
            'name': 'Olive oil',
            'location_id': str(test_storage_location.id),
            'quantity': 2,
        },
    )
    assert scanned.status_code == status.HTTP_200_OK, scanned.text
    assert scanned.json()['id'] == item_id

    row = _row(client, auth_headers, test_category)
    assert row['total_spent'] == 60.0
    assert row['items_count'] == 1


def test_another_organization_and_a_hidden_modules_place_stay_out(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_storage_location: StorageLocation,
    test_category: Category,
) -> None:
    _buy(client, auth_headers, test_storage_location, test_category)
    neighbour = Organization(name='Neighbour', currency='USD')
    db_session.add(neighbour)
    db_session.flush()
    rack = StorageLocation(
        name='Rack',
        organization_id=test_storage_location.organization_id,
        storage_type_id=test_storage_location.storage_type_id,
        created_by=test_storage_location.created_by,
        context_tag=sorted(get_claimed_context_tags())[0],
    )
    db_session.add(rack)
    db_session.flush()
    for organization_id, place in (
        (neighbour.id, test_storage_location),
        (test_storage_location.organization_id, rack),
    ):
        db_session.add(
            Item(
                name='Not ours to count',
                organization_id=organization_id,
                storage_location_id=place.id,
                category_id=test_category.id,
                quantity=Decimal('1'),
                purchase_price=Decimal('500'),
            )
        )
    db_session.commit()

    row = _row(client, auth_headers, test_category)

    assert row['total_spent'] == 120.0
    assert row['items_count'] == 1


def test_a_deleted_record_keeps_its_spend_in_its_category(
    client: TestClient,
    auth_headers: dict[str, str],
    test_storage_location: StorageLocation,
    test_category: Category,
) -> None:
    """Deleting a record archives it; the money it cost was still spent.

    The total and the trend read the ledger, whose receipt layer survives the
    deletion. The category breakdown reads records, and has to keep the
    archived row for the two figures to add up on one screen.
    """
    _buy(client, auth_headers, test_storage_location, test_category)
    second = _buy(
        client,
        auth_headers,
        test_storage_location,
        test_category,
        quantity=1,
        purchase_price='40.00',
    )
    deleted = client.delete(f'/api/v1/items/{second}', headers=auth_headers)
    assert deleted.status_code == status.HTTP_204_NO_CONTENT, deleted.text

    summary = client.get(URL, headers=auth_headers)
    assert summary.status_code == status.HTTP_200_OK, summary.text
    assert summary.json()['total_spent'] == 160.0

    row = _row(client, auth_headers, test_category)
    assert row['total_spent'] == 160.0
    assert row['items_count'] == 2
