"""A unit with no model has no other unit to stand in for it.

Units without a model are unrelated things (a ladder, a mixer), so when a
return takes one away from a later booking, no other model-less unit is
offered or accepted as the unit that booking moves to.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.modules.rentals.tests.conftest import booking_payload, make_asset

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'


@pytest.fixture
def unrelated(
    db_session: Session,
    rental_org: Organization,
    rental_place: StorageLocation,
    rental_category: Category,
) -> list[Item]:
    return [
        make_asset(
            db_session, rental_org, rental_place, rental_category, name, model=''
        )
        for name in ('Drabina', 'Mikser')
    ]


def _lent_with_a_later_booking(
    client: TestClient, auth: dict[str, str], item: Item
) -> tuple[str, str, dict]:
    now = datetime.now(UTC)
    loan = client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(
            item_id=item.id,
            starts_at=now - timedelta(hours=2),
            ends_at=now + timedelta(hours=1),
        ),
    ).json()
    picked = client.post(
        f'{RENTALS}/bookings/{loan["id"]}/pickup',
        headers=auth,
        json={'item_ids': [str(item.id)]},
    )
    assert picked.status_code == 200, picked.text
    later = client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(
            item_id=item.id,
            name='Studio Foto',
            starts_at=now + timedelta(days=3),
            ends_at=now + timedelta(days=4),
        ),
    )
    assert later.status_code == 201, later.text
    return loan['id'], picked.json()['lines'][0]['units'][0]['id'], later.json()


@pytest.mark.parametrize('condition', ['DAMAGED', 'NEEDS_REPAIR'])
def test_no_other_model_less_unit_is_offered(
    client: TestClient,
    rental_auth: dict[str, str],
    unrelated: list[Item],
    condition: str,
) -> None:
    loan_id, unit_id, later = _lent_with_a_later_booking(
        client, rental_auth, unrelated[0]
    )
    unit: dict = {'unit_id': unit_id, 'condition': condition}
    if condition == 'NEEDS_REPAIR':
        unit['service_reason'] = 'Loose rung'
        unit['service_until'] = (datetime.now(UTC) + timedelta(days=5)).isoformat()

    refused = client.post(
        f'{RENTALS}/bookings/{loan_id}/return',
        headers=rental_auth,
        json={'units': [unit]},
    )

    assert refused.status_code == 409, refused.text
    [conflict] = refused.json()['detail']['conflicts']
    assert conflict['booking_id'] == later['id']
    assert conflict['free_units'] == []


def test_a_move_onto_another_model_less_unit_is_refused(
    client: TestClient, rental_auth: dict[str, str], unrelated: list[Item]
) -> None:
    loan_id, unit_id, later = _lent_with_a_later_booking(
        client, rental_auth, unrelated[0]
    )

    refused = client.post(
        f'{RENTALS}/bookings/{loan_id}/return',
        headers=rental_auth,
        json={
            'units': [{'unit_id': unit_id, 'condition': 'DAMAGED'}],
            'moves': [
                {
                    'line_id': later['lines'][0]['id'],
                    'from_item_id': str(unrelated[0].id),
                    'to_item_id': str(unrelated[1].id),
                }
            ],
        },
    )

    assert refused.status_code != 200, refused.text
    stays = client.get(f'{RENTALS}/bookings/{later["id"]}', headers=rental_auth)
    assert stays.json()['lines'][0]['item_id'] == str(unrelated[0].id)
