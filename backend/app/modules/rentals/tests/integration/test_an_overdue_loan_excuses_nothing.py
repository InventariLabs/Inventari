"""An overdue loan's own lateness does not excuse what is decided on it.

Two racks, one lent out and now half an hour overdue, and a booking for both
racks in three days. The overdue loan holds its rack until it is returned,
so the later booking reads as short already; that must not let an extension
or a return of the same loan take the rack past the booking's start. The
loan is coming back now, so the booking still has both racks unless the
decision itself keeps one.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.modules.rentals.tests.conftest import (
    booking_payload,
    make_asset,
    make_overdue,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'


def _overdue_loan_and_a_booking_for_both(
    client: TestClient,
    auth: dict[str, str],
    db: Session,
    racks: list[Item],
    also: tuple[tuple[float, float, int], ...] = (),
) -> tuple[dict, str, dict]:
    """Answer the overdue loan, its unit, and the later booking of both racks.

    ``also`` are more rack bookings (first day, last day, how many), made
    while the loan is still on time.
    """
    now = datetime.now(UTC)
    loan = client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(
            item_id=racks[0].id,
            starts_at=now - timedelta(days=1),
            ends_at=now + timedelta(hours=1),
        ),
    )
    assert loan.status_code == 201, loan.text
    picked = client.post(
        f'{RENTALS}/bookings/{loan.json()["id"]}/pickup',
        headers=auth,
        json={'item_ids': [str(racks[0].id)]},
    )
    assert picked.status_code == 200, picked.text
    later = client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(
            model='Rack 42U',
            quantity=2,
            name='Teatr Mały',
            starts_at=now + timedelta(days=3),
            ends_at=now + timedelta(days=4),
        ),
    )
    assert later.status_code == 201, later.text
    for starts, ends, quantity in also:
        made = client.post(
            f'{RENTALS}/bookings',
            headers=auth,
            json=booking_payload(
                model='Rack 42U',
                quantity=quantity,
                starts_at=now + timedelta(days=starts),
                ends_at=now + timedelta(days=ends),
            ),
        )
        assert made.status_code == 201, made.text
    make_overdue(db, loan.json()['id'], now - timedelta(minutes=30))
    return loan.json(), picked.json()['lines'][0]['units'][0]['id'], later.json()


def _extend(client: TestClient, auth: dict[str, str], loan: dict, days: int):
    return client.post(
        f'{RENTALS}/bookings/{loan["id"]}/extend',
        headers=auth,
        json={'ends_at': (datetime.now(UTC) + timedelta(days=days)).isoformat()},
    )


def _return(client: TestClient, auth: dict[str, str], loan: dict, unit_id: str, **unit):
    return client.post(
        f'{RENTALS}/bookings/{loan["id"]}/return',
        headers=auth,
        json={'units': [{'unit_id': unit_id, **unit}]},
    )


def _repair_until(days: int) -> dict:
    return {
        'condition': 'NEEDS_REPAIR',
        'service_reason': 'Bent rail',
        'service_until': (datetime.now(UTC) + timedelta(days=days)).isoformat(),
    }


def test_extending_an_overdue_loan_over_the_booking_is_refused(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    racks: list[Item],
) -> None:
    loan, _unit, later = _overdue_loan_and_a_booking_for_both(
        client, rental_auth, db_session, racks
    )

    refused = _extend(client, rental_auth, loan, days=5)

    assert refused.status_code == 409, refused.text
    assert later['id'] in {
        conflict['booking_id'] for conflict in refused.json()['detail']['conflicts']
    }


def test_extending_an_overdue_loan_to_before_the_booking_is_accepted(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    racks: list[Item],
) -> None:
    loan, _unit, _later = _overdue_loan_and_a_booking_for_both(
        client, rental_auth, db_session, racks
    )

    extended = _extend(client, rental_auth, loan, days=2)

    assert extended.status_code == 200, extended.text


def test_a_late_repair_return_over_the_booking_names_it(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    racks: list[Item],
) -> None:
    loan, unit_id, later = _overdue_loan_and_a_booking_for_both(
        client, rental_auth, db_session, racks
    )

    refused = _return(client, rental_auth, loan, unit_id, **_repair_until(5))

    assert refused.status_code == 409, refused.text
    [conflict] = refused.json()['detail']['conflicts']
    assert conflict['booking_id'] == later['id']


def test_a_late_repair_return_ending_before_the_booking_is_accepted(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    racks: list[Item],
) -> None:
    loan, unit_id, _later = _overdue_loan_and_a_booking_for_both(
        client, rental_auth, db_session, racks
    )

    returned = _return(client, rental_auth, loan, unit_id, **_repair_until(1))

    assert returned.status_code == 200, returned.text
    assert returned.json()['status'] == 'RETURNED'


def test_a_late_damaged_return_names_the_booking(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    racks: list[Item],
) -> None:
    loan, unit_id, later = _overdue_loan_and_a_booking_for_both(
        client, rental_auth, db_session, racks
    )

    refused = _return(client, rental_auth, loan, unit_id, condition='DAMAGED')

    assert refused.status_code == 409, refused.text
    [conflict] = refused.json()['detail']['conflicts']
    assert conflict['booking_id'] == later['id']


def test_a_late_good_return_is_accepted(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    racks: list[Item],
) -> None:
    loan, unit_id, _later = _overdue_loan_and_a_booking_for_both(
        client, rental_auth, db_session, racks
    )

    returned = _return(client, rental_auth, loan, unit_id, condition='GOOD')

    assert returned.status_code == 200, returned.text


@pytest.mark.parametrize('decision', ['extend', 'repair'])
def test_a_late_decision_that_keeps_every_booking_whole_is_accepted(
    client: TestClient,
    rental_auth: dict[str, str],
    db_session: Session,
    racks: list[Item],
    rental_org: Organization,
    rental_place: StorageLocation,
    rental_category: Category,
    decision: str,
) -> None:
    """A third rack goes into repair, so the racks booked on day three are short.

    One rack is booked from day one and a half to a little past day three,
    when the booking of two racks starts, and a third rack's repair leaves
    that booking one rack short there. The loan comes back by day two, so
    the rest of it keeps its racks and the short stretch is no shorter.
    """
    third = make_asset(
        db_session,
        rental_org,
        rental_place,
        rental_category,
        'Rack 42U #3',
        model='Rack 42U',
        serial='RACK-3',
    )
    loan, unit_id, _later = _overdue_loan_and_a_booking_for_both(
        client, rental_auth, db_session, racks, also=((0.5, 0.8, 1), (1.5, 3.2, 1))
    )
    assert third.meta_data is not None
    third.meta_data['equipment']['equipment_status'] = 'MAINTENANCE'
    flag_modified(third, 'meta_data')
    db_session.commit()

    if decision == 'extend':
        answer = _extend(client, rental_auth, loan, days=2)
    else:
        answer = _return(client, rental_auth, loan, unit_id, **_repair_until(1))

    assert answer.status_code == 200, answer.text
