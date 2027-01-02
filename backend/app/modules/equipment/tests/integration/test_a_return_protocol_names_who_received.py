"""The return protocol is signed by whoever took the asset back.

One person hands an asset out and another may take it back. The document
somebody signs for the return names the second one.
"""

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.user import User

from ...models import EquipmentAssignment


@pytest.mark.integration
def test_the_receiving_signature_names_who_checked_the_asset_in(
    client: TestClient,
    db_session: Session,
    h: ModuleTestHelper,
    eq_org: Organization,
    eq_auth_headers: dict[str, str],
    eq_user: User,
    eq_item: Item,
) -> None:
    eq_user.full_name = 'Piotr Przyjmujący'
    issuer = h.create_user(eq_org, email='issuer@example.com', role='member')
    issuer.full_name = 'Wanda Wydająca'
    db_session.commit()
    created = client.post(
        '/api/v1/equipment/assignments',
        headers=eq_auth_headers,
        json={'item_id': str(eq_item.id), 'assigned_to_name': 'Jan Kowalski'},
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    assignment_id = created.json()['id']
    db_session.get_one(EquipmentAssignment, assignment_id).checked_out_by = issuer.id
    db_session.commit()
    returned = client.post(
        f'/api/v1/equipment/assignments/{assignment_id}/checkin',
        headers=eq_auth_headers,
        json={'checkin_condition': 'GOOD'},
    )
    assert returned.status_code == status.HTTP_200_OK, returned.text

    rendered = client.get(
        f'/api/v1/equipment/assignments/{assignment_id}/protocol/html',
        headers=eq_auth_headers,
    )

    assert rendered.status_code == status.HTTP_200_OK, rendered.text
    assert 'Receiving Party (Piotr Przyjmujący)' in rendered.text
    assert 'Wanda Wydająca' not in rendered.text
