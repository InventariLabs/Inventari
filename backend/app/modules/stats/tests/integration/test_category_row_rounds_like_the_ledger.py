"""A category row and the total beside it state one figure.

The rows read the record's purchase price, the total and the trend read the
receipt layers. Each is rounded to the grosz per product before it is summed,
so three goods bought at 13.598 each are 13.60 apiece and 40.80 together on
both the row and the total — a row that rounded the raw sum instead read
40.79 beside a total of 40.80.
"""

from __future__ import annotations

import pytest
from fastapi import status
from starlette.testclient import TestClient

from app.models.category import Category
from app.models.storage_location import StorageLocation

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

URL = '/api/v1/stats/cost-analysis'

#: Three products of half a grosz over, each worth 13.60 once rounded.
_PRICE = '13.598'


def _buy_one(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    category: Category,
) -> None:
    response = client.post(
        '/api/v1/items',
        headers=headers,
        json={
            'name': 'Saffron',
            'quantity': 1,
            'purchase_price': _PRICE,
            'location_id': str(shelf.id),
            'category_id': str(category.id),
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text


def test_the_category_row_adds_the_products_rounded_one_by_one(
    client: TestClient,
    auth_headers: dict[str, str],
    test_storage_location: StorageLocation,
    test_category: Category,
) -> None:
    for _ in range(3):
        _buy_one(client, auth_headers, test_storage_location, test_category)

    response = client.get(URL, headers=auth_headers)

    assert response.status_code == status.HTTP_200_OK, response.text
    body = response.json()
    row = next(
        r
        for r in body['top_expensive_categories']
        if r['category_name'] == test_category.name
    )
    assert row['total_spent'] == 40.8
    # The ledger's own figures, which the category row must agree with: the
    # total above it and the current month of the trend.
    assert body['total_spent'] == 40.8
    assert body['monthly_trend'][-1]['spent'] == 40.8
