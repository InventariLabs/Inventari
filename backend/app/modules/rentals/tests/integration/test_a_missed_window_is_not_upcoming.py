"""A reservation whose window ended unhanded is past, not upcoming.

Past its window it cannot be handed out, so it must not stand before the
next pickup on a partner's or an asset's card. A loan still out past its
end stays upcoming: the borrower holds the unit.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.modules.rentals.models import RentalBooking
from app.modules.rentals.tests.conftest import booking_payload, make_overdue

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'


def _book(client: TestClient, auth: dict[str, str], item_id, partner_id, starts_at):
    created = client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(
            item_id=item_id,
            partner_id=partner_id,
            starts_at=starts_at,
            ends_at=starts_at + timedelta(days=1),
        ),
    )
    assert created.status_code == 201, created.text
    return created.json()


def test_a_reservation_whose_window_passed_is_listed_as_past(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    borrower,
    db_session: Session,
) -> None:
    now = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    missed = _book(
        client, rental_auth, projectors[0].id, borrower.id, now + timedelta(days=1)
    )
    stored = db_session.get(RentalBooking, UUID(missed['id']))
    assert stored is not None
    stored.starts_at = now - timedelta(days=3)
    stored.ends_at = now - timedelta(days=2)
    db_session.commit()
    late = _book(
        client, rental_auth, projectors[1].id, borrower.id, now - timedelta(hours=1)
    )
    handed = client.post(
        f'{RENTALS}/bookings/{late["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(projectors[1].id)]},
    )
    assert handed.status_code == 200, handed.text
    make_overdue(db_session, late['id'], now - timedelta(hours=1))
    next_one = _book(
        client, rental_auth, projectors[2].id, borrower.id, now + timedelta(days=9)
    )

    def read(when: str) -> list[str]:
        page = client.get(
            f'{RENTALS}/bookings',
            headers=rental_auth,
            params={'partner_id': str(borrower.id), 'when': when, 'limit': 5},
        )
        assert page.status_code == 200, page.text
        return [row['id'] for row in page.json()['items']]

    assert read('upcoming') == [late['id'], next_one['id']]
    assert read('past') == [missed['id']]
