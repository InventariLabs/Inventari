"""A location type made inside a chain keeps the fields it was given."""

from __future__ import annotations

from uuid import UUID

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType

pytestmark = pytest.mark.integration


def test_the_new_type_and_its_location_carry_the_field(
    client: TestClient, db_session: Session, auth_headers: dict[str, str]
) -> None:
    response = client.post(
        '/api/v1/locations/hierarchy',
        headers=auth_headers,
        json={
            'steps': [{'name': 'Cellar'}],
            'location_type': {
                'name': 'Rack',
                'field_definitions': [
                    {'key': 'row', 'label': 'Row', 'type': 'text'},
                ],
            },
        },
    )

    assert response.status_code == status.HTTP_201_CREATED, response.text
    location = db_session.get(StorageLocation, UUID(response.json()['id']))
    assert location is not None
    location_type = db_session.get(StorageType, location.storage_type_id)
    assert location_type is not None
    assert [field['key'] for field in location_type.field_definitions] == ['row']
    assert [field['key'] for field in location.field_definitions] == ['row']
