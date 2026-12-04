"""A promise already left short does not refuse what is still free.

When a unit goes into repair, or a loan is not returned, a promise made
earlier can be left with no unit for part of its window. Other days of the
same model still have free units. A new booking there is judged by whether
it takes a unit from a promise that has one, not by whether the whole chain
of overlapping promises could be scheduled. A double booking is still
refused once the free units are gone.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.models.item import Item
from app.modules.rentals.tests.conftest import booking_payload, make_overdue

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'
MODEL = 'Projektor 4K'


def _book(client: TestClient, auth: dict[str, str], starts_at, ends_at, **line):
    return client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(starts_at=starts_at, ends_at=ends_at, **line),
    )


def _into_repair(db: Session, item: Item) -> None:
    assert item.meta_data is not None
    item.meta_data['equipment']['equipment_status'] = 'MAINTENANCE'
    flag_modified(item, 'meta_data')
    db.commit()


def _late_loan(client: TestClient, auth: dict[str, str], db: Session, item: Item):
    now = datetime.now(UTC)
    loan = _book(
        client, auth, now - timedelta(days=1), now + timedelta(hours=1), item_id=item.id
    )
    assert loan.status_code == 201, loan.text
    picked = client.post(
        f'{RENTALS}/bookings/{loan.json()["id"]}/pickup',
        headers=auth,
        json={'item_ids': [str(item.id)]},
    )
    assert picked.status_code == 200, picked.text
    make_overdue(db, loan.json()['id'], now - timedelta(minutes=30))


@pytest.mark.parametrize('lost_by', ['repair', 'late loan'])
def test_a_free_day_in_a_short_chain_is_still_bookable(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    projectors,
    lost_by: str,
) -> None:
    day = datetime.now(UTC).replace(minute=0, second=0, microsecond=0) + timedelta(
        days=3
    )
    # Three units: two for the first promise, the third for the second while
    # they overlap on day 2.
    first = _book(
        client, rental_auth, day, day + timedelta(days=2), model=MODEL, quantity=2
    )
    second = _book(
        client,
        rental_auth,
        day + timedelta(days=1, hours=12),
        day + timedelta(days=6),
        model=MODEL,
    )
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    if lost_by == 'repair':
        _into_repair(db_session, projectors[0])
    else:
        _late_loan(client, rental_auth, db_session, projectors[0])
    # Two units are left, so on day 2 one promise is short. On days 4 to 6
    # only the second promise holds a unit, and the other one is free.
    late_days = (day + timedelta(days=4), day + timedelta(days=5))

    checked = client.post(
        f'{RENTALS}/bookings/check',
        headers=rental_auth,
        json=booking_payload(starts_at=late_days[0], ends_at=late_days[1], model=MODEL),
    )
    booked = _book(client, rental_auth, *late_days, model=MODEL)

    assert checked.status_code == 200, checked.text
    assert checked.json()['lines'][0]['available'] == 1, checked.text
    assert booked.status_code == 201, booked.text
    again = _book(client, rental_auth, *late_days, model=MODEL)
    assert again.status_code == 409, again.text
    pinned = _book(client, rental_auth, *late_days, item_id=projectors[2].id)
    assert pinned.status_code == 409, pinned.text


def test_a_block_on_a_free_day_of_a_short_chain_is_accepted(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    projectors,
) -> None:
    day = datetime.now(UTC).replace(minute=0, second=0, microsecond=0) + timedelta(
        days=3
    )
    for starts_at, ends_at, quantity in (
        (day, day + timedelta(days=2), 2),
        (day + timedelta(days=1, hours=12), day + timedelta(days=6), 1),
    ):
        made = _book(
            client, rental_auth, starts_at, ends_at, model=MODEL, quantity=quantity
        )
        assert made.status_code == 201, made.text
    _into_repair(db_session, projectors[0])

    def block(item: Item):
        return client.post(
            f'{RENTALS}/blocks',
            headers=rental_auth,
            json={
                'item_id': str(item.id),
                'starts_at': (day + timedelta(days=4)).isoformat(),
                'ends_at': (day + timedelta(days=5)).isoformat(),
                'reason': 'Firmware update',
            },
        )

    # Days 4 to 6 owe one unit and two are left: one may be blocked, the
    # second would leave the promise nothing.
    assert block(projectors[1]).status_code == 201
    assert block(projectors[2]).status_code == 409
