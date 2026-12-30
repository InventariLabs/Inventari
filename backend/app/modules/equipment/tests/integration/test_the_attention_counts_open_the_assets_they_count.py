"""Each count of the overview's attention strip is the list its chip opens."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.equipment.models import EquipmentAssignment

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.fixture
def fleet(
    db_session: Session,
    eq_org: Organization,
    eq_user: User,
    eq_storage_location: StorageLocation,
    eq_category: Category,
) -> dict[str, Item]:
    today = datetime.now(UTC).date()
    past = (today - timedelta(days=40)).isoformat()
    soon = (today + timedelta(days=10)).isoformat()

    def asset(name: str, status: str = 'AVAILABLE', warranty: str = '') -> Item:
        namespace: dict[str, str] = {'equipment_status': status}
        if warranty:
            namespace['warranty_until'] = warranty
        item = Item(
            name=name,
            organization_id=eq_org.id,
            storage_location_id=eq_storage_location.id,
            category_id=eq_category.id,
            quantity=1,
            meta_data={'equipment': namespace},
        )
        db_session.add(item)
        return item

    assets = {
        # Two causes at once: in both of its lists, once in the total.
        'late': asset('Late and lapsed', 'DEPLOYED', past),
        'lapsed': asset('Lapsed', warranty=past),
        'ending': asset('Ending', warranty=soon),
        'service': asset('In service', 'MAINTENANCE'),
        # Out of the fleet: nothing to act on.
        'retired': asset('Retired', 'RETIRED', past),
        'fine': asset('Fine'),
    }
    db_session.flush()
    db_session.add(
        EquipmentAssignment(
            organization_id=eq_org.id,
            item_id=assets['late'].id,
            assigned_to_name='Alice',
            checked_out_by=eq_user.id,
            checked_out_at=datetime.now(UTC) - timedelta(days=9),
            expected_return_at=datetime.now(UTC) - timedelta(days=2),
        )
    )
    db_session.commit()
    return assets


EXPECTED = {
    'any': {'late', 'lapsed', 'ending', 'service'},
    'overdue': {'late'},
    'warranty_expired': {'late', 'lapsed'},
    'warranty_ending': {'ending'},
    'in_service': {'service'},
}


@pytest.mark.parametrize('cause', EXPECTED)
def test_a_count_is_the_length_of_its_list(
    client: TestClient,
    eq_auth_headers: dict[str, str],
    fleet: dict[str, Item],
    cause: str,
) -> None:
    dashboard = client.get('/api/v1/equipment/dashboard', headers=eq_auth_headers)
    listed = client.get(
        f'/api/v1/equipment/assets?attention={cause}', headers=eq_auth_headers
    )

    assert listed.status_code == 200, listed.text
    ids = {row['id'] for row in listed.json()['items']}
    assert ids == {str(fleet[key].id) for key in EXPECTED[cause]}
    counts = dashboard.json()['attention']
    assert counts['total' if cause == 'any' else cause] == len(ids)
    assert listed.json()['total'] == len(ids)


def test_a_whole_filter_action_stays_inside_the_narrowed_list(
    client: TestClient,
    eq_auth_headers: dict[str, str],
    fleet: dict[str, Item],
    db_session: Session,
) -> None:
    resp = client.post(
        '/api/v1/equipment/assets/matching/retire',
        headers=eq_auth_headers,
        json={'attention': 'warranty_ending'},
    )

    assert resp.status_code == 200, resp.text
    db_session.expire_all()
    retired = {
        key
        for key, item in fleet.items()
        if (item.meta_data or {})['equipment']['equipment_status'] == 'RETIRED'
    }
    assert retired == {'retired', 'ending'}
