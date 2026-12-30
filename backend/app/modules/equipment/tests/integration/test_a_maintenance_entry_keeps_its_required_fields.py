"""A maintenance entry's type, title and date sent as ``null`` are refused by name."""

from __future__ import annotations

from datetime import date

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.item import Item
from app.models.user import User
from app.modules.equipment.models import EquipmentMaintenanceLog

pytestmark = pytest.mark.integration


@pytest.mark.parametrize('field', ['maintenance_type', 'title', 'performed_at'])
def test_a_maintenance_entry_keeps_its_required_field(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_item: Item,
    test_user: User,
    field: str,
) -> None:
    entry = EquipmentMaintenanceLog(
        organization_id=test_item.organization_id,
        item_id=test_item.id,
        maintenance_type='REPAIR',
        title='New belt',
        performed_at=date(2026, 1, 15),
        created_by=test_user.id,
    )
    db_session.add(entry)
    db_session.commit()

    response = client.put(
        f'/api/v1/equipment/maintenance/{entry.id}',
        headers=auth_headers,
        json={field: None},
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'FIELD_CANNOT_BE_CLEARED'
    assert field in detail['message']
