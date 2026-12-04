"""Days late are counted on the organization's calendar, not on UTC's.

A loan due late in the evening where the organization lives is one day late
from its own midnight on; the same instants read on UTC dates can be a day
apart from that, either way.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.modules.rentals.tests.conftest import booking_payload, make_overdue

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'


def _days(due: datetime, now: datetime, zone: ZoneInfo) -> int:
    return (now.astimezone(zone).date() - due.astimezone(zone).date()).days


def _zone_where_the_count_differs(due: datetime, now: datetime) -> ZoneInfo:
    """A fixed-offset zone whose dates put the two instants a different number of days apart."""
    utc = _days(due, now, ZoneInfo('UTC'))
    for hours in range(1, 13):
        for offset in (hours, -hours):
            # The Etc names count the other way round: Etc/GMT-3 is UTC+3.
            zone = ZoneInfo(f'Etc/GMT{"-" if offset > 0 else "+"}{abs(offset)}')
            if _days(due, now, zone) != utc:
                return zone
    raise AssertionError('no offset separates the two dates')


def test_a_loan_reads_late_by_the_days_of_its_organization(
    client: TestClient,
    rental_auth: dict[str, str],
    rental_org: Organization,
    projectors,
    db_session: Session,
) -> None:
    now = datetime.now(UTC)
    due = now - timedelta(hours=30)
    zone = _zone_where_the_count_differs(due, now)
    rental_org.timezone = zone.key
    db_session.commit()

    booking = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(
            item_id=projectors[0].id,
            starts_at=now - timedelta(days=3),
            ends_at=now + timedelta(hours=1),
        ),
    ).json()
    picked = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(projectors[0].id)]},
    )
    assert picked.status_code == 200, picked.text
    make_overdue(db_session, booking['id'], due)
    expected = max(1, _days(due, now, zone))

    detail = client.get(f'{RENTALS}/bookings/{booking["id"]}', headers=rental_auth)
    rows = client.get(f'{RENTALS}/bookings', headers=rental_auth)
    today = client.get(f'{RENTALS}/today', headers=rental_auth)

    assert detail.json()['late_days'] == expected
    assert rows.json()['items'][0]['late_days'] == expected
    assert today.json()['late'][0]['late_days'] == expected
