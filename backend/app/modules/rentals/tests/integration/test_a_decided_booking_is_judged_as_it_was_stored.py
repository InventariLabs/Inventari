"""A hand-out or a return is judged against the booking as it was stored.

Two model promises overlap and one of two units goes into repair, so the
later promise is already short behind the earlier one. Handing the working
unit to the earlier borrower, on time or early, and taking it back for a
service that ends before the loan was due, leave the later promise exactly
as short as it was: both are accepted. Taking the unit from a promise that
still had it is refused.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.models.item import Item
from app.modules.rentals.tests.conftest import booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'
MODEL = 'Projektor 4K'


def _book(client: TestClient, auth: dict[str, str], starts_at, ends_at) -> dict:
    made = client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(starts_at=starts_at, ends_at=ends_at, model=MODEL),
    )
    assert made.status_code == 201, made.text
    return made.json()


def _into_repair(db: Session, *items: Item) -> None:
    for item in items:
        assert item.meta_data is not None
        item.meta_data['equipment']['equipment_status'] = 'MAINTENANCE'
        flag_modified(item, 'meta_data')
    db.commit()


def _hand_out(client: TestClient, auth: dict[str, str], booking: dict, item: Item):
    return client.post(
        f'{RENTALS}/bookings/{booking["id"]}/pickup',
        headers=auth,
        json={'item_ids': [str(item.id)]},
    )


def _two_promises_one_unit(
    client: TestClient,
    auth: dict[str, str],
    db: Session,
    projectors: list[Item],
    first_starts_at: datetime,
) -> tuple[dict, dict]:
    """An earlier and a later promise that overlap, with one working unit left."""
    earlier = _book(client, auth, first_starts_at, first_starts_at + timedelta(days=2))
    later = _book(
        client,
        auth,
        first_starts_at + timedelta(days=1),
        first_starts_at + timedelta(days=3),
    )
    _into_repair(db, projectors[1], projectors[2])
    return earlier, later


@pytest.mark.parametrize('when', ['on time', 'early'])
def test_the_earlier_borrower_gets_the_working_unit(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    projectors: list[Item],
    when: str,
) -> None:
    now = datetime.now(UTC)
    starts_at = (
        now - timedelta(hours=1) if when == 'on time' else now + timedelta(hours=6)
    )
    earlier, _later = _two_promises_one_unit(
        client, rental_auth, db_session, projectors, starts_at
    )

    handed = _hand_out(client, rental_auth, earlier, projectors[0])

    assert handed.status_code == 200, handed.text
    assert handed.json()['status'] == 'PICKED_UP'


def test_a_service_ending_before_the_loan_was_due_is_accepted(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    projectors: list[Item],
) -> None:
    now = datetime.now(UTC)
    earlier, _later = _two_promises_one_unit(
        client, rental_auth, db_session, projectors, now - timedelta(hours=1)
    )
    handed = _hand_out(client, rental_auth, earlier, projectors[0])
    assert handed.status_code == 200, handed.text
    unit = handed.json()['lines'][0]['units'][0]

    returned = client.post(
        f'{RENTALS}/bookings/{earlier["id"]}/return',
        headers=rental_auth,
        json={
            'units': [
                {
                    'unit_id': unit['id'],
                    'condition': 'NEEDS_REPAIR',
                    'service_reason': 'Lamp flickers',
                    # Before the loan's own end, which the later promise was
                    # already waiting behind.
                    'service_until': (now + timedelta(days=1)).isoformat(),
                }
            ]
        },
    )

    assert returned.status_code == 200, returned.text
    assert returned.json()['status'] == 'RETURNED'


def test_the_unit_a_promise_still_has_is_not_handed_to_a_later_one(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    projectors: list[Item],
) -> None:
    now = datetime.now(UTC)
    # The promise that starts first holds the working unit; the one that
    # starts after it, though made first, is the short one.
    second_in_line = _book(
        client, rental_auth, now + timedelta(days=1), now + timedelta(days=3)
    )
    first_in_line = _book(
        client, rental_auth, now - timedelta(hours=1), now + timedelta(days=2)
    )
    _into_repair(db_session, projectors[1], projectors[2])

    handed = _hand_out(client, rental_auth, second_in_line, projectors[0])

    assert handed.status_code == 409, handed.text
    assert first_in_line['id'] in handed.text
