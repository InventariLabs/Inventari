"""A return marked damaged names the later bookings of the unit it takes.

The register holds a unit returned damaged for repair, with no date it is
back, so a later booking of that unit could only fail at the counter. The
return is refused once with those bookings and the units each could move to;
the operator moves them, or returns anyway knowing which bookings are left
on a unit in repair. The override is for the damaged unit alone: a service
block keeps its own way out, ending before the booking.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.modules.rentals.tests.conftest import booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'


def _out(client: TestClient, auth: dict[str, str], item_id) -> tuple[str, str]:
    """Hand a unit out now; answer the booking and its unit."""
    now = datetime.now(UTC)
    booking = client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(
            item_id=item_id,
            starts_at=now - timedelta(hours=2),
            ends_at=now + timedelta(hours=1),
        ),
    ).json()
    picked = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/pickup',
        headers=auth,
        json={'item_ids': [str(item_id)]},
    )
    assert picked.status_code == 200, picked.text
    return booking['id'], picked.json()['lines'][0]['units'][0]['id']


def _later(client: TestClient, auth: dict[str, str], item_id, name: str) -> dict:
    now = datetime.now(UTC)
    created = client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(
            item_id=item_id,
            name=name,
            starts_at=now + timedelta(days=3),
            ends_at=now + timedelta(days=4),
        ),
    )
    assert created.status_code == 201, created.text
    return created.json()


def _return(
    client: TestClient,
    auth: dict[str, str],
    booking_id: str,
    unit_id: str,
    condition: str = 'DAMAGED',
    **extra,
):
    return client.post(
        f'{RENTALS}/bookings/{booking_id}/return',
        headers=auth,
        json={'units': [{'unit_id': unit_id, 'condition': condition}], **extra},
    )


def test_a_damaged_return_names_the_later_booking_and_its_free_units(
    client: TestClient, rental_auth: dict[str, str], projectors
) -> None:
    booking_id, unit_id = _out(client, rental_auth, projectors[0].id)
    later = _later(client, rental_auth, projectors[0].id, 'Studio Foto')

    refused = _return(client, rental_auth, booking_id, unit_id)

    assert refused.status_code == 409, refused.text
    detail = refused.json()['detail']
    assert detail['code'] == 'RENTAL_SERVICE_BLOCK_CONFLICT'
    [conflict] = detail['conflicts']
    assert conflict['booking_id'] == later['id']
    assert conflict['item_id'] == str(projectors[0].id)
    # The repair has no end the return could pull back before the booking.
    assert conflict['suggested_until'] is None
    assert {unit['item_id'] for unit in conflict['free_units']} == {
        str(projectors[1].id),
        str(projectors[2].id),
    }


def test_a_damaged_return_moves_the_later_booking_to_a_free_unit(
    client: TestClient, rental_auth: dict[str, str], projectors
) -> None:
    booking_id, unit_id = _out(client, rental_auth, projectors[0].id)
    later = _later(client, rental_auth, projectors[0].id, 'Studio Foto')

    returned = _return(
        client,
        rental_auth,
        booking_id,
        unit_id,
        moves=[
            {
                'line_id': later['lines'][0]['id'],
                'from_item_id': str(projectors[0].id),
                'to_item_id': str(projectors[1].id),
            }
        ],
    )

    assert returned.status_code == 200, returned.text
    moved = client.get(f'{RENTALS}/bookings/{later["id"]}', headers=rental_auth).json()
    assert moved['lines'][0]['item_id'] == str(projectors[1].id)


def test_a_damaged_return_goes_through_when_told_to_leave_the_later_booking(
    client: TestClient, rental_auth: dict[str, str], projectors
) -> None:
    booking_id, unit_id = _out(client, rental_auth, projectors[0].id)
    later = _later(client, rental_auth, projectors[0].id, 'Studio Foto')
    for other in projectors[1:]:
        _later(client, rental_auth, other.id, 'Teatr Mały')

    refused = _return(client, rental_auth, booking_id, unit_id)
    assert refused.status_code == 409, refused.text
    assert refused.json()['detail']['conflicts'][0]['free_units'] == []

    returned = _return(
        client, rental_auth, booking_id, unit_id, leave_later_bookings=True
    )

    assert returned.status_code == 200, returned.text
    assert returned.json()['status'] == 'RETURNED'
    stays = client.get(f'{RENTALS}/bookings/{later["id"]}', headers=rental_auth).json()
    assert stays['lines'][0]['item_id'] == str(projectors[0].id)
    # Left on the unit, the booking is refused at the counter with the reason.
    handed = client.post(
        f'{RENTALS}/bookings/{later["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(projectors[0].id)]},
    )
    assert handed.status_code == 409, handed.text
    reasons = handed.json()['detail']['units'][0]['reasons']
    assert [(r['kind'], r['ends_at']) for r in reasons] == [('maintenance', None)]


def test_leaving_the_later_bookings_does_not_pass_a_service_block(
    client: TestClient, rental_auth: dict[str, str], projectors
) -> None:
    booking_id, unit_id = _out(client, rental_auth, projectors[0].id)
    _later(client, rental_auth, projectors[0].id, 'Studio Foto')

    refused = client.post(
        f'{RENTALS}/bookings/{booking_id}/return',
        headers=rental_auth,
        json={
            'units': [
                {
                    'unit_id': unit_id,
                    'condition': 'NEEDS_REPAIR',
                    'service_reason': 'cracked lens',
                    'service_until': (
                        datetime.now(UTC) + timedelta(days=5)
                    ).isoformat(),
                }
            ],
            'leave_later_bookings': True,
        },
    )

    assert refused.status_code == 409, refused.text
    [conflict] = refused.json()['detail']['conflicts']
    assert conflict['suggested_until'] is not None


def test_a_good_return_leaves_the_later_booking_alone(
    client: TestClient, rental_auth: dict[str, str], projectors
) -> None:
    booking_id, unit_id = _out(client, rental_auth, projectors[0].id)
    _later(client, rental_auth, projectors[0].id, 'Studio Foto')

    assert _return(client, rental_auth, booking_id, unit_id, 'GOOD').status_code == 200
