"""A unit that failed its inspection is not promised until it passes one.

The register refuses to hand such a unit out, so a booking of it could only
fail at the counter. Nobody knows when it will pass, so the refusal names the
reason and no date.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
import time_machine
from fastapi.testclient import TestClient

from app.modules.rentals.tests.conftest import booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'
INSPECTIONS = '/api/v1/equipment/inspections'


def _plan(client: TestClient, auth: dict[str, str], item_id) -> str:
    created = client.post(
        f'{INSPECTIONS}/plans',
        headers=auth,
        json={
            'name': 'Electrical test',
            'item_id': str(item_id),
            'interval_months': 12,
            'first_due_date': str(date.today()),
        },
    )
    assert created.status_code == 201, created.text
    return created.json()['id']


def _inspect(
    client: TestClient, auth: dict[str, str], plan_id: str, item_id, result: str
) -> None:
    recorded = client.post(
        f'{INSPECTIONS}/records',
        headers=auth,
        data={
            'result': result,
            'performed_at': str(date.today()),
            'record_key': str(uuid4()),
            'entries': [f'{plan_id}:{item_id}'],
        },
    )
    assert recorded.status_code == 200, recorded.text
    assert recorded.json()['errors'] == []


def _book(client: TestClient, auth: dict[str, str], **line):
    now = datetime.now(UTC)
    window = {
        'starts_at': now + timedelta(days=3),
        'ends_at': now + timedelta(days=4),
        **line,
    }
    return client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(name='Studio Foto', **window),
    )


def test_no_booking_takes_it_until_it_passes(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    frozen_clock: time_machine.Traveller,
) -> None:
    plan = _plan(client, rental_auth, projectors[0].id)
    _inspect(client, rental_auth, plan, projectors[0].id, 'FAILED')

    by_name = _book(client, rental_auth, item_id=projectors[0].id)
    by_model = _book(client, rental_auth, model='Projektor 4K', quantity=3)

    assert by_name.status_code == 409, by_name.text
    conflicts = by_name.json()['detail']['lines'][0]['conflicts']
    assert [(c['kind'], c['ends_at']) for c in conflicts] == [('out_of_use', None)]
    assert by_model.status_code == 409, by_model.text
    assert by_model.json()['detail']['lines'][0]['available'] == 2

    # Of two inspections done on one day, the one written later counts.
    frozen_clock.shift(timedelta(seconds=1))
    _inspect(client, rental_auth, plan, projectors[0].id, 'PASSED')

    assert _book(client, rental_auth, item_id=projectors[0].id).status_code == 201


def test_a_booking_made_before_the_failure_is_not_handed_out(
    client: TestClient, rental_auth: dict[str, str], projectors
) -> None:
    now = datetime.now(UTC)
    booked = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(
            item_id=projectors[0].id,
            starts_at=now - timedelta(hours=1),
            ends_at=now + timedelta(days=1),
        ),
    ).json()
    plan = _plan(client, rental_auth, projectors[0].id)
    _inspect(client, rental_auth, plan, projectors[0].id, 'FAILED')

    handed = client.post(
        f'{RENTALS}/bookings/{booked["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(projectors[0].id)]},
    )
    calendar = client.get(
        f'{RENTALS}/calendar',
        headers=rental_auth,
        params={
            'starts_at': now.isoformat(),
            'ends_at': (now + timedelta(days=7)).isoformat(),
        },
    )

    assert handed.status_code == 409, handed.text
    reasons = handed.json()['detail']['units'][0]['reasons']
    assert [(r['kind'], r['ends_at']) for r in reasons] == [('out_of_use', None)]
    assert calendar.status_code == 200, calendar.text
    group = next(
        group for group in calendar.json()['groups'] if group['model'] == 'Projektor 4K'
    )
    bars = {
        unit['item_id']: [bar['kind'] for bar in unit['bars']]
        for unit in group['units']
    }
    assert 'out_of_use' in bars[str(projectors[0].id)]
    # Out of use is a state of its own, not a unit away for service.
    assert group['service_units'] == 0
