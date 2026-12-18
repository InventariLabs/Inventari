"""A unit the register holds in maintenance is not promised to a booking.

The register refuses to hand out a unit in maintenance, so a booking of it
could only fail at the counter. Two ways lead there from a booking: a return
marked damaged (the register opens a repair at once) and a return sent to
service whose block has run out while the repair is still open. While a
service block runs, the block itself is the hold and its end is the promise.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.models.item import Item
from app.modules.rentals.models import RentalBlock
from app.modules.rentals.tests.conftest import booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'


def _returned_as(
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


def test_a_unit_returned_damaged_is_refused_for_a_later_booking(
    client: TestClient, rental_auth: dict[str, str], projectors
) -> None:
    _returned_as(client, rental_auth, projectors[0].id, 'DAMAGED')

    refused = _book(client, rental_auth, item_id=projectors[0].id)

    assert refused.status_code == 409, refused.text
    detail = refused.json()['detail']
    assert detail['code'] == 'RENTAL_BOOKING_CONFLICT'
    conflicts = detail['lines'][0]['conflicts']
    # Nobody set a date the unit is back: the refusal says it is in
    # maintenance and names no end.
    assert [(c['kind'], c['ends_at']) for c in conflicts] == [('maintenance', None)]


def test_the_calendar_and_the_hand_out_name_the_repair_without_an_end(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    db_session: Session,
) -> None:
    now = datetime.now(UTC)
    pinned = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(
            item_id=projectors[1].id,
            starts_at=now - timedelta(hours=1),
            ends_at=now + timedelta(days=1),
        ),
    ).json()
    _returned_as(client, rental_auth, projectors[0].id, 'DAMAGED')
    unit = db_session.get(Item, projectors[1].id)
    assert unit is not None and unit.meta_data is not None
    unit.meta_data['equipment']['equipment_status'] = 'MAINTENANCE'
    flag_modified(unit, 'meta_data')
    db_session.commit()

    calendar = client.get(
        f'{RENTALS}/calendar',
        headers=rental_auth,
        params={
            'starts_at': now.isoformat(),
            'ends_at': (now + timedelta(days=7)).isoformat(),
        },
    )
    handed = client.post(
        f'{RENTALS}/bookings/{pinned["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(projectors[1].id)]},
    )

    assert calendar.status_code == 200, calendar.text
    bars = {
        unit['item_id']: [bar['kind'] for bar in unit['bars']]
        for group in calendar.json()['groups']
        for unit in group['units']
    }
    assert 'maintenance' in bars[str(projectors[0].id)]
    assert handed.status_code == 409, handed.text
    reasons = handed.json()['detail']['units'][0]['reasons']
    assert [(r['kind'], r['ends_at']) for r in reasons] == [('maintenance', None)]


def test_a_model_counts_a_unit_in_maintenance_as_taken(
    client: TestClient, rental_auth: dict[str, str], projectors
) -> None:
    _returned_as(client, rental_auth, projectors[0].id, 'DAMAGED')

    refused = _book(client, rental_auth, model='Projektor 4K', quantity=3)

    assert refused.status_code == 409, refused.text
    assert refused.json()['detail']['lines'][0]['available'] == 2
    assert (
        _book(client, rental_auth, model='Projektor 4K', quantity=2).status_code == 201
    )


def test_a_unit_still_in_repair_after_its_service_block_is_refused(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    db_session: Session,
) -> None:
    service_until = datetime.now(UTC) + timedelta(days=1)
    _returned_as(
        client,
        rental_auth,
        projectors[0].id,
        'NEEDS_REPAIR',
        service_reason='cracked lens',
        service_until=service_until.isoformat(),
    )
    # While the block runs, a booking after its end stands: the block is the
    # promise of when the unit is back.
    assert _book(client, rental_auth, item_id=projectors[0].id).status_code == 201

    # The block runs out; the repair the register opened is still open.
    db_session.execute(
        update(RentalBlock).values(
            starts_at=datetime.now(UTC) - timedelta(hours=2),
            ends_at=datetime.now(UTC) - timedelta(minutes=1),
        )
    )
    db_session.commit()

    refused = _book(
        client,
        rental_auth,
        item_id=projectors[0].id,
        starts_at=datetime.now(UTC) + timedelta(days=5),
        ends_at=datetime.now(UTC) + timedelta(days=6),
    )
    assert refused.status_code == 409, refused.text
