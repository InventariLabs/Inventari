"""A borrower and an asset both carry their booking history."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.partner import Partner
from app.modules.rentals.tests.conftest import booking_payload

pytestmark = pytest.mark.integration

RENTALS = '/api/v1/rentals'


def test_the_partner_history_is_only_that_partner(
    client: TestClient, rental_auth: dict[str, str], projectors, borrower
) -> None:
    for partner_id, name, item in (
        (borrower.id, None, projectors[0]),
        (None, 'Someone Else', projectors[1]),
    ):
        payload = booking_payload(item_id=item.id, partner_id=partner_id, name=name)
        created = client.post(f'{RENTALS}/bookings', headers=rental_auth, json=payload)
        assert created.status_code == 201, created.text

    rows = client.get(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        params={'partner_id': str(borrower.id)},
    ).json()
    assert rows['total'] == 1
    assert rows['items'][0]['borrower_name'] == borrower.name
    assert rows['items'][0]['borrower_partner_id'] == str(borrower.id)


def test_the_asset_history_names_both_pinned_and_resolved_units(
    client: TestClient, rental_auth: dict[str, str], projectors, screen
) -> None:
    pinned = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(item_id=projectors[0].id),
    )
    assert pinned.status_code == 201, pinned.text
    model = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(model='Projektor 4K', quantity=1),
    )
    assert model.status_code == 201, model.text
    picked = client.post(
        f'{RENTALS}/bookings/{model.json()["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(projectors[1].id)]},
    )
    assert picked.status_code == 200, picked.text
    other = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(item_id=screen.id),
    )
    assert other.status_code == 201, other.text

    rows = client.get(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        params={'item_id': str(projectors[1].id)},
    ).json()
    assert rows['total'] == 1
    assert rows['items'][0]['id'] == model.json()['id']

    pinned_rows = client.get(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        params={'item_id': str(projectors[0].id)},
    ).json()
    assert pinned_rows['total'] == 1
    assert pinned_rows['items'][0]['id'] == pinned.json()['id']


def _book_for(client: TestClient, auth: dict[str, str], item_id, name, email) -> dict:
    payload = booking_payload(item_id=item_id, name=name)
    payload['borrower_email'] = email
    response = client.post(f'{RENTALS}/bookings', headers=auth, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_a_name_and_an_email_become_one_partner_profile(
    client: TestClient, rental_auth: dict[str, str], projectors, db_session
) -> None:
    first = _book_for(
        client, rental_auth, projectors[0].id, 'Anna Nowak', 'anna@example.com'
    )
    # The address names the person in any casing: no second profile.
    second = _book_for(
        client, rental_auth, projectors[1].id, 'Anna N.', 'Anna@Example.com'
    )

    assert first['borrower_kind'] == 'partner'
    assert second['borrower_partner_id'] == first['borrower_partner_id']
    assert second['borrower_name'] == 'Anna N.'
    partner = db_session.get(Partner, UUID(first['borrower_partner_id']))
    assert partner is not None
    assert (partner.name, partner.type, partner.email) == (
        'Anna Nowak',
        'CUSTOMER',
        'anna@example.com',
    )
    history = client.get(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        params={'partner_id': first['borrower_partner_id']},
    ).json()
    assert history['total'] == 2


def test_a_namesake_with_another_address_gets_a_profile_of_their_own(
    client: TestClient, rental_auth: dict[str, str], projectors, db_session
) -> None:
    first = _book_for(
        client, rental_auth, projectors[0].id, 'Jan Kowal', 'jan@one.example.com'
    )
    second = _book_for(
        client, rental_auth, projectors[1].id, 'Jan Kowal', 'jan@two.example.com'
    )

    assert second['borrower_partner_id'] != first['borrower_partner_id']
    partner = db_session.get(Partner, UUID(second['borrower_partner_id']))
    assert partner is not None
    assert partner.name == 'Jan Kowal (jan@two.example.com)'


def test_a_name_without_an_email_stays_on_the_booking(
    client: TestClient, rental_auth: dict[str, str], projectors, db_session
) -> None:
    created = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(item_id=projectors[0].id, name='Passer-by'),
    ).json()

    assert created['borrower_kind'] == 'external'
    assert db_session.query(Partner).count() == 0


def test_without_the_right_to_add_partners_no_profile_is_created(
    client: TestClient,
    h: ModuleTestHelper,
    rental_org,
    projectors,
    db_session,
) -> None:
    desk = h.create_user(rental_org, email='desk@example.com', role='user')
    h.grant_permissions(desk, ['rentals:read', 'rentals:write'])

    created = _book_for(
        client,
        h.get_auth_headers(desk),
        projectors[0].id,
        'Anna Nowak',
        'anna@example.com',
    )

    assert created['borrower_kind'] == 'external'
    assert created['borrower_email'] == 'anna@example.com'
    assert db_session.query(Partner).count() == 0


@pytest.mark.usefixtures('frozen_clock')
def test_the_next_booking_leads_the_upcoming_list_however_many_follow(
    client: TestClient, rental_auth: dict[str, str], projectors, borrower
) -> None:
    now = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    starts = [now + timedelta(days=days) for days in (20, 2, 30, 9, 40, 50, 60)]
    for starts_at in starts:
        created = client.post(
            f'{RENTALS}/bookings',
            headers=rental_auth,
            json=booking_payload(
                item_id=projectors[0].id,
                partner_id=borrower.id,
                starts_at=starts_at,
                ends_at=starts_at + timedelta(days=1),
            ),
        )
        assert created.status_code == 201, created.text
    cancelled = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(
            item_id=projectors[1].id,
            partner_id=borrower.id,
            starts_at=now + timedelta(days=1),
            ends_at=now + timedelta(days=2),
        ),
    ).json()
    client.post(f'{RENTALS}/bookings/{cancelled["id"]}/cancel', headers=rental_auth)

    def read(when: str) -> list[str]:
        page = client.get(
            f'{RENTALS}/bookings',
            headers=rental_auth,
            params={'partner_id': str(borrower.id), 'when': when, 'limit': 5},
        )
        assert page.status_code == 200, page.text
        return [row['starts_at'] for row in page.json()['items']]

    upcoming = read('upcoming')
    assert [datetime.fromisoformat(at) for at in upcoming] == sorted(starts)[:5]
    assert read('past') == [
        (now + timedelta(days=1)).isoformat().replace('+00:00', 'Z')
    ]


def test_a_unit_offered_to_a_booking_carries_its_printed_label(
    client: TestClient, rental_auth: dict[str, str], db_session: Session, screen: Item
) -> None:
    screen.label_code = 'QR-7K2M'
    db_session.commit()

    units = client.get(f'{RENTALS}/assets', headers=rental_auth)

    assert units.status_code == 200, units.text
    assert [unit['label_code'] for unit in units.json()] == ['QR-7K2M']
