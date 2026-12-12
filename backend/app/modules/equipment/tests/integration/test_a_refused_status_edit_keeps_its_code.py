"""A status edit the equipment guard refuses answers with the guard's code.

The edit form marks the status field by the code on the refusal. The items
update route translated every interceptor veto to ``INTERCEPTOR_ERROR``, so
the screen showed the sentence in a toast but left the field unmarked.
"""

from __future__ import annotations

import pytest
from fastapi import status
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.user import User


@pytest.fixture
def workstations(
    h: ModuleTestHelper,
    eq_org: Organization,
    eq_storage_type: StorageType,
    eq_user: User,
) -> StorageLocation:
    return h.create_storage_location(
        eq_org, eq_storage_type, eq_user, name='Workstations'
    )


@pytest.mark.integration
class TestARefusedStatusEditKeepsItsCode:
    def test_an_asset_checked_out_to_a_place_refuses_available_with_its_code(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
        workstations: StorageLocation,
    ) -> None:
        resp = client.post(
            '/api/v1/equipment/assignments',
            headers=eq_auth_headers,
            json={
                'item_id': str(eq_item.id),
                'checkout_location_id': str(workstations.id),
            },
        )
        assert resp.status_code == status.HTTP_201_CREATED, resp.text

        resp = client.put(
            f'/api/v1/items/{eq_item.id}',
            headers=eq_auth_headers,
            json={'metadata': {'equipment': {'equipment_status': 'AVAILABLE'}}},
        )

        assert resp.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, resp.text
        assert resp.json()['detail']['code'] == 'EQUIPMENT_ASSIGNED'
