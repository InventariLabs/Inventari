"""A required field sent as ``null`` is refused by name, and nothing changes."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization

pytestmark = pytest.mark.integration


def _assert_refused_by_name(response: Any, field: str) -> None:
    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'FIELD_CANNOT_BE_CLEARED'
    assert field in detail['message']


@pytest.mark.parametrize('field', ['name', 'quantity', 'location_id'])
def test_an_item_keeps_its_required_field(
    client: TestClient,
    db_session: Session,
    test_item: Item,
    auth_headers: dict[str, str],
    field: str,
) -> None:
    url = f'/api/v1/items/{test_item.id}'
    before = client.get(url, headers=auth_headers).json()

    response = client.put(url, headers=auth_headers, json={field: None})

    _assert_refused_by_name(response, field)
    assert client.get(url, headers=auth_headers).json() == before


@pytest.mark.parametrize('field', ['name', 'sort_order', 'is_active'])
def test_a_category_keeps_its_required_field(
    client: TestClient, auth_headers: dict[str, str], field: str
) -> None:
    created = client.post(
        '/api/v1/categories', headers=auth_headers, json={'name': 'Tools'}
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    url = f'/api/v1/categories/{created.json()["id"]}'

    response = client.put(url, headers=auth_headers, json={field: None})

    _assert_refused_by_name(response, field)
    renamed = client.put(url, headers=auth_headers, json={'icon': '🔧'})
    assert renamed.status_code == status.HTTP_200_OK, renamed.text
    assert renamed.json()[field] == created.json()[field]


@pytest.mark.parametrize(
    'field', ['name', 'behavior_mode', 'context_schema', 'field_definitions']
)
def test_a_location_type_keeps_its_required_field(
    client: TestClient,
    h: ModuleTestHelper,
    test_household: Organization,
    auth_headers: dict[str, str],
    field: str,
) -> None:
    location_type = h.create_storage_type(
        'Shelf', 'SHELF_OF_OURS', organization_id=test_household.id
    )
    url = f'/api/v1/location-types/{location_type.id}'

    response = client.put(url, headers=auth_headers, json={field: None})

    _assert_refused_by_name(response, field)
    kept = client.put(url, headers=auth_headers, json={'icon': 'Box'})
    assert kept.status_code == status.HTTP_200_OK, kept.text
    assert kept.json()[field] == getattr(location_type, field)
