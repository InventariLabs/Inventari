"""A location's and a bulk item edit's required fields sent as ``null`` are refused."""

from __future__ import annotations

import pytest
from fastapi import status
from starlette.testclient import TestClient

from app.models.item import Item
from app.models.storage_location import StorageLocation

pytestmark = pytest.mark.integration


@pytest.mark.parametrize('field', ['name', 'context_schema', 'field_definitions'])
def test_a_location_keeps_its_required_field(
    client: TestClient,
    auth_headers: dict[str, str],
    test_storage_location: StorageLocation,
    field: str,
) -> None:
    response = client.put(
        f'/api/v1/locations/{test_storage_location.id}',
        headers=auth_headers,
        json={field: None},
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'FIELD_CANNOT_BE_CLEARED'
    assert field in detail['message']


@pytest.mark.parametrize('field', ['name', 'quantity', 'location_id'])
def test_a_bulk_edit_keeps_an_items_required_field(
    client: TestClient,
    auth_headers: dict[str, str],
    test_item: Item,
    field: str,
) -> None:
    response = client.patch(
        '/api/v1/items/bulk',
        headers=auth_headers,
        json={'item_ids': [str(test_item.id)], 'update_data': {field: None}},
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'FIELD_CANNOT_BE_CLEARED'
    assert field in detail['message']
