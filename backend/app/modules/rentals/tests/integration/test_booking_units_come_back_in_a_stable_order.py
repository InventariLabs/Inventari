"""A booking's units read back in one stable order on every read.

Units order by when they were recorded and then by their id. The rows here
enter the table in the reverse of that order -- the place an updated row can
come to sit in the table -- so only the relationships' own ORDER BY returns
them in that order.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.modules.rentals.models import (
    RentalBooking,
    RentalBookingLine,
    RentalBookingUnit,
)
from app.modules.rentals.tests.conftest import (
    END,
    START,
    booking_payload,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'


def _seed_reversed_units(
    db_session: Session, rental_org, projectors
) -> tuple[UUID, UUID, UUID]:
    booking = RentalBooking(
        id=uuid4(),
        organization_id=rental_org.id,
        status='PICKED_UP',
        borrower_name='Jan Wiśniewski',
        starts_at=START,
        ends_at=END,
    )
    line = RentalBookingLine(
        id=uuid4(),
        organization_id=rental_org.id,
        booking_id=booking.id,
        model='Projektor 4K',
        quantity=2,
    )
    db_session.add_all([booking, line])
    db_session.flush()

    recorded_at = datetime(2026, 1, 1, 9, 0, tzinfo=UTC)
    newer = RentalBookingUnit(
        id=uuid4(),
        organization_id=rental_org.id,
        booking_id=booking.id,
        line_id=line.id,
        item_id=projectors[1].id,
        created_at=recorded_at + timedelta(minutes=1),
    )
    older = RentalBookingUnit(
        id=uuid4(),
        organization_id=rental_org.id,
        booking_id=booking.id,
        line_id=line.id,
        item_id=projectors[0].id,
        created_at=recorded_at,
    )
    db_session.add(newer)
    db_session.flush()
    db_session.add(older)
    db_session.flush()
    db_session.commit()
    db_session.expire_all()
    return booking.id, older.id, newer.id


def test_a_line_and_its_booking_read_units_in_recorded_order(
    db_session: Session,
    rental_org,
    projectors,
) -> None:
    booking_id, older_id, newer_id = _seed_reversed_units(
        db_session, rental_org, projectors
    )

    booking = db_session.get(RentalBooking, booking_id)
    assert booking is not None
    assert [unit.id for unit in booking.lines[0].units] == [older_id, newer_id]
    assert [unit.id for unit in booking.units] == [older_id, newer_id]


def test_the_api_answers_a_bookings_units_in_recorded_order(
    client: TestClient,
    db_session: Session,
    rental_auth: dict[str, str],
    rental_org,
    projectors,
) -> None:
    booking_id, older_id, newer_id = _seed_reversed_units(
        db_session, rental_org, projectors
    )

    response = client.get(f'{RENTALS}/bookings/{booking_id}', headers=rental_auth)
    assert response.status_code == 200, response.text
    booking = response.json()
    assert [unit['item_id'] for unit in booking['lines'][0]['units']] == [
        str(projectors[0].id),
        str(projectors[1].id),
    ]


def test_the_pickup_answer_lists_units_in_the_same_order_the_read_does(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
) -> None:
    booking = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(model='Projektor 4K', quantity=2),
    ).json()
    picked = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(projectors[0].id), str(projectors[1].id)]},
    )
    assert picked.status_code == 200, picked.text
    unit_ids = [unit['id'] for unit in picked.json()['lines'][0]['units']]
    assert unit_ids == sorted(unit_ids)

    fetched = client.get(f'{RENTALS}/bookings/{booking["id"]}', headers=rental_auth)
    assert fetched.status_code == 200, fetched.text
    assert [unit['id'] for unit in fetched.json()['lines'][0]['units']] == unit_ids
