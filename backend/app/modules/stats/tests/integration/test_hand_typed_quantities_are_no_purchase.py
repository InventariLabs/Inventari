"""A quantity typed by hand corrects the shelf; it never buys anything.

The cost analysis reads what the period's receipts cost. A number typed over a
record, a step added to it or a batch edit changes how much the shelf holds,
and the receipt layer it posts is internal: raising the number does not raise
what was spent, and lowering it does not lower it.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from starlette.testclient import TestClient

from app.models.category import Category
from app.models.storage_location import StorageLocation

pytestmark = pytest.mark.integration

URL = '/api/v1/stats/cost-analysis'


def _buy(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    category: Category,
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
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    item_id: str = response.json()['id']
    return item_id


def _request(
    client: TestClient,
    headers: dict[str, str],
    method: str,
    url: str,
    payload: dict[str, Any],
) -> None:
    response = getattr(client, method)(url, headers=headers, json=payload)
    assert response.status_code == status.HTTP_200_OK, response.text


def _spent(
    client: TestClient, headers: dict[str, str], category: Category
) -> tuple[float, float, float]:
    """``(the total, the trend's total, the category's)``."""
    response = client.get(URL, headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    data = response.json()
    row = next(
        r
        for r in data['top_expensive_categories']
        if r['category_name'] == category.name
    )
    return (
        data['total_spent'],
        sum(month['spent'] for month in data['monthly_trend']),
        row['total_spent'],
    )


def test_every_hand_typed_door_leaves_the_purchase_where_it_was(
    client: TestClient,
    auth_headers: dict[str, str],
    test_storage_location: StorageLocation,
    test_category: Category,
) -> None:
    item_id = _buy(client, auth_headers, test_storage_location, test_category)
    bought = (120.0, 120.0, 120.0)
    assert _spent(client, auth_headers, test_category) == bought

    # The number under the edit form, raised and then lowered.
    _request(
        client,
        auth_headers,
        'patch',
        f'/api/v1/items/{item_id}/quantity',
        {'quantity': 10},
    )
    assert _spent(client, auth_headers, test_category) == bought
    _request(
        client,
        auth_headers,
        'patch',
        f'/api/v1/items/{item_id}/quantity',
        {'quantity': 2},
    )
    assert _spent(client, auth_headers, test_category) == bought

    # A step added from the record's row.
    _request(
        client, auth_headers, 'patch', f'/api/v1/items/{item_id}/add', {'quantity': 3}
    )
    assert _spent(client, auth_headers, test_category) == bought

    # The whole edit form.
    _request(client, auth_headers, 'put', f'/api/v1/items/{item_id}', {'quantity': 8})
    assert _spent(client, auth_headers, test_category) == bought

    # A batch edit over the selected records.
    _request(
        client,
        auth_headers,
        'patch',
        '/api/v1/items/bulk',
        {'item_ids': [item_id], 'update_data': {'quantity': 6}},
    )
    assert _spent(client, auth_headers, test_category) == bought
