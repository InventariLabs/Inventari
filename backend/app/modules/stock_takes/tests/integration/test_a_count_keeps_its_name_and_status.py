"""A stock count's name and status sent as ``null`` are refused by name."""

from __future__ import annotations

import pytest
from fastapi import status
from starlette.testclient import TestClient

from app.models.storage_location import StorageLocation

pytestmark = pytest.mark.integration

COUNTS = '/api/v1/stock-takes'


@pytest.mark.parametrize('field', ['name', 'status'])
def test_a_count_keeps_its_required_field(
    client: TestClient,
    auth_headers: dict[str, str],
    test_storage_location: StorageLocation,
    field: str,
) -> None:
    created = client.post(
        COUNTS,
        headers=auth_headers,
        json={'name': 'Monthly', 'location_id': str(test_storage_location.id)},
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text

    response = client.put(
        f'{COUNTS}/{created.json()["id"]}', headers=auth_headers, json={field: None}
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'FIELD_CANNOT_BE_CLEARED'
    assert field in detail['message']
