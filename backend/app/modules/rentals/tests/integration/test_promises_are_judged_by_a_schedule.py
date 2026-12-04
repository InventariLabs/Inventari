"""A model promise is judged by a schedule of units, not by adding counts.

A promise of "some unit" for a window is kept when every promise of the model
can be given a unit of its own that is free for its whole window. Units busy
on one day and promises on other days never meet, so they do not add up; a
unit busy on any day of a promise's window cannot carry that promise, however
many units are free at each moment.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.category import Category
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.modules.rentals.tests.conftest import booking_payload, make_asset

pytestmark = [pytest.mark.integration]

RENTALS = '/api/v1/rentals'
#: A Monday no clock reaches.
MONDAY = datetime(2099, 3, 2, tzinfo=UTC)


def _at(day: int, hour: int) -> datetime:
    return MONDAY + timedelta(days=day, hours=hour)


def _book(client: TestClient, auth: dict[str, str], starts_at, ends_at, **line):
    return client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(starts_at=starts_at, ends_at=ends_at, **line),
    )


def _block(client: TestClient, auth: dict[str, str], item_id, starts_at, ends_at):
    response = client.post(
        f'{RENTALS}/blocks',
        headers=auth,
        json={
            'item_id': str(item_id),
            'starts_at': starts_at.isoformat(),
            'ends_at': ends_at.isoformat(),
            'reason': 'Firmware update',
        },
    )
    assert response.status_code == 201, response.text


def test_a_week_of_one_unit_fits_beside_day_promises_and_a_busy_tuesday(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    rental_org: Organization,
    rental_place: StorageLocation,
    rental_category: Category,
) -> None:
    tablets = [
        make_asset(
            db_session,
            rental_org,
            rental_place,
            rental_category,
            f'iPad Air M2 {letter}',
            model='iPad Air M2',
        )
        for letter in 'ABCDE'
    ]
    unit_a, unit_b, unit_c = tablets[:3]
    tuesday = (_at(1, 9), _at(1, 17))
    assert _book(client, rental_auth, *tuesday, item_id=unit_a.id).status_code == 201
    _block(client, rental_auth, unit_b.id, *tuesday)
    week = (_at(0, 8), _at(4, 18))
    assert _book(client, rental_auth, *week, model='iPad Air M2').status_code == 201
    for day in (0, 2, 4):
        for _twice in range(2):
            day_promise = _book(
                client, rental_auth, _at(day, 9), _at(day, 17), model='iPad Air M2'
            )
            assert day_promise.status_code == 201, day_promise.text

    # C for the week, D for the week's promise, A and B for the days.
    whole_week = _book(client, rental_auth, *week, item_id=unit_c.id)

    assert whole_week.status_code == 201, whole_week.text
    # E is the one unit left on Wednesday: a third promise takes it, a
    # fourth finds none.
    third = _book(client, rental_auth, _at(2, 9), _at(2, 17), model='iPad Air M2')
    fourth = _book(client, rental_auth, _at(2, 9), _at(2, 17), model='iPad Air M2')
    assert third.status_code == 201, third.text
    assert fourth.status_code == 409, fourth.text


def test_a_unit_promised_through_a_chain_of_promises_is_not_given_away(
    client: TestClient, rental_auth: dict[str, str], racks
) -> None:
    rack_x, _rack_y = racks
    _block(client, rental_auth, rack_x.id, _at(0, 10), _at(0, 12))
    # The later promise can only stand on Y (X is blocked inside it), so the
    # earlier one, which overlaps it, can only stand on X.
    early = _book(client, rental_auth, _at(0, 5), _at(0, 10), model='Rack 42U')
    late = _book(client, rental_auth, _at(0, 9), _at(0, 11), model='Rack 42U')
    assert early.status_code == 201, early.text
    assert late.status_code == 201, late.text

    # X before the early promise ends: it does not overlap the late promise,
    # yet taking X leaves the early promise nowhere to stand.
    taken = _book(client, rental_auth, _at(0, 0), _at(0, 6), item_id=rack_x.id)

    assert taken.status_code == 409, taken.text
    assert taken.json()['detail']['code'] == 'RENTAL_BOOKING_CONFLICT'
