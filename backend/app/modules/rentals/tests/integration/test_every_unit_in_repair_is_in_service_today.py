"""Today's *In service* lists every unit the register holds in repair.

A return marked damaged opens a repair in the register with no date it is
back. The calendar draws that repair to the end of the span and the equipment
list filters the unit as in maintenance, so Today names the same units: a unit
covered by a running block by its block, and one without a block on its own.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.modules.rentals.tests.conftest import booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'
ASSETS = '/api/v1/equipment/assets'


def _return_one(
    client: TestClient,
    auth: dict[str, str],
    item_id,
    condition: str,
    **service,
) -> None:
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
    ).json()
    unit = picked['lines'][0]['units'][0]
    returned = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/return',
        headers=auth,
        json={'units': [{'unit_id': unit['id'], 'condition': condition, **service}]},
    )
    assert returned.status_code == 200, returned.text


def test_today_lists_every_unit_in_repair_and_agrees_with_the_other_screens(
    client: TestClient, rental_auth: dict[str, str], projectors
) -> None:
    now = datetime.now(UTC)
    _return_one(client, rental_auth, projectors[0].id, 'GOOD')
    _return_one(client, rental_auth, projectors[1].id, 'DAMAGED')
    _return_one(
        client,
        rental_auth,
        projectors[2].id,
        'NEEDS_REPAIR',
        service_reason='cracked lens',
        service_until=(now + timedelta(days=2)).isoformat(),
    )

    today = client.get(f'{RENTALS}/today', headers=rental_auth)
    assert today.status_code == 200, today.text
    body = today.json()
    listed = {row['item_id'] for row in body['in_service']}
    listed |= {row['item_id'] for row in body['in_repair']}
    expected = {str(projectors[1].id), str(projectors[2].id)}
    assert listed == expected
    assert str(projectors[0].id) not in listed
    # The unit sent to service keeps its block and its date; the damaged one
    # has no block and is listed as a repair with no return date.
    assert {row['item_id'] for row in body['in_service']} == {str(projectors[2].id)}
    assert {row['item_id'] for row in body['in_repair']} == {str(projectors[1].id)}

    calendar = client.get(
        f'{RENTALS}/calendar',
        headers=rental_auth,
        params={
            'starts_at': now.isoformat(),
            'ends_at': (now + timedelta(days=7)).isoformat(),
        },
    )
    assert calendar.status_code == 200, calendar.text
    calendar_body = calendar.json()
    serviced = {
        unit['item_id']
        for group in calendar_body['groups']
        for unit in group['units']
        if any(bar['kind'] in ('block', 'maintenance') for bar in unit['bars'])
    }
    assert serviced == expected
    assert sum(group['service_units'] for group in calendar_body['groups']) == len(
        expected
    )

    register = client.get(ASSETS, headers=rental_auth, params={'status': 'MAINTENANCE'})
    assert register.status_code == 200, register.text
    assert register.json()['total'] == len(expected)
    in_repair = {row['id'] for row in register.json()['items']}
    assert in_repair == expected
