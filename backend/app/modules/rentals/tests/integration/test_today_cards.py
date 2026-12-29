"""What a card on Today's counter board carries: things, money and the phone."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
import time_machine
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.user import User
from app.modules.rentals.models import RentalBooking
from app.modules.rentals.tests.conftest import booking_payload, make_overdue
from tests.integration._query_count import statements_of

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'
MODEL = 'Projektor 4K'


@pytest.fixture(autouse=True)
def midday(frozen_clock: time_machine.Traveller) -> None:
    """Noon, so a booking that ends within the hour still ends today."""
    frozen_clock.move_to(datetime.now(UTC).replace(hour=12, minute=0, second=0))


def _price(client: TestClient, auth: dict[str, str], **rule: Any) -> None:
    body = {'model': MODEL, 'day': '100.00', **rule}
    response = client.put(f'{RENTALS}/price-rules', headers=auth, json=body)
    assert response.status_code == 200, response.text


def _book(client: TestClient, auth: dict[str, str], **kwargs: Any) -> dict:
    """A booking that starts and ends within the hour, so it is on today's board."""
    now = datetime.now(UTC)
    kwargs.setdefault('starts_at', now)
    kwargs.setdefault('ends_at', now + timedelta(minutes=30))
    response = client.post(
        f'{RENTALS}/bookings', headers=auth, json=booking_payload(**kwargs)
    )
    assert response.status_code == 201, response.text
    return response.json()


def _act(
    client: TestClient, auth: dict[str, str], booking_id: str, path: str, **body: object
) -> None:
    response = client.post(
        f'{RENTALS}/bookings/{booking_id}/{path}', headers=auth, json=body or None
    )
    assert response.status_code == 200, response.text


def _today(client: TestClient, auth: dict[str, str]) -> dict:
    response = client.get(f'{RENTALS}/today', headers=auth)
    assert response.status_code == 200, response.text
    return response.json()


def _late(
    client: TestClient,
    auth: dict[str, str],
    db: Session,
    item_id: UUID,
    **kwargs: Any,
) -> str:
    """A booking handed out and due a day and an hour ago."""
    booking = _book(client, auth, item_id=item_id, **kwargs)
    _act(client, auth, booking['id'], 'pickup', item_ids=[str(item_id)])
    row = db.get(RentalBooking, UUID(booking['id']))
    assert row is not None
    row.starts_at = datetime.now(UTC) - timedelta(days=2)
    db.commit()
    make_overdue(db, booking['id'], datetime.now(UTC) - timedelta(days=1, hours=1))
    return booking['id']


def _with_phone(
    h: ModuleTestHelper,
    org: Organization,
    user: User,
    name: str,
    phone: str | None,
) -> Partner:
    partner = h.create_partner(org, user, name=name, type='CUSTOMER')
    partner.phone = phone
    h.db.commit()
    return partner


class TestTheOrder:
    def test_what_goes_out_first_stands_first(
        self, client: TestClient, rental_auth: dict[str, str], projectors
    ) -> None:
        now = datetime.now(UTC)
        later, sooner = (
            _book(
                client,
                rental_auth,
                model=MODEL,
                starts_at=now + timedelta(hours=hours),
                ends_at=now + timedelta(days=1),
            )['id']
            for hours in (3, 1)
        )

        cards = _today(client, rental_auth)['pickups']

        assert [card['booking_id'] for card in cards] == [sooner, later]

    def test_the_longest_late_stands_first(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        db_session: Session,
        projectors,
    ) -> None:
        shorter = _late(client, rental_auth, db_session, projectors[0].id)
        longer = _late(client, rental_auth, db_session, projectors[1].id)
        make_overdue(db_session, longer, datetime.now(UTC) - timedelta(days=1, hours=9))

        cards = _today(client, rental_auth)['late']

        assert [card['booking_id'] for card in cards] == [longer, shorter]


class TestAPricedCard:
    def test_a_pickup_says_what_to_take_and_that_nothing_is_confirmed(
        self, client: TestClient, rental_auth: dict[str, str], projectors
    ) -> None:
        _price(client, rental_auth, deposit_amount='50.00')
        _book(client, rental_auth, model=MODEL, quantity=2)

        [card] = _today(client, rental_auth)['pickups']

        assert card['money'] == {
            'currency': card['money']['currency'],
            'due': '200.00',
            'paid': False,
            'late_fee': None,
            'deposit_to_take': '100.00',
            'deposit_held': None,
            'agreement_confirmed': False,
        }

    def test_a_paid_booking_that_holds_a_deposit_says_so_until_it_goes_back(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        projectors,
    ) -> None:
        _price(client, rental_auth, deposit_amount='50.00')
        booking = _book(client, rental_auth, item_id=projectors[0].id)
        _act(client, rental_auth, booking['id'], 'paid')
        _act(client, rental_auth, booking['id'], 'deposit')
        _act(
            client,
            rental_auth,
            booking['id'],
            'pickup',
            item_ids=[str(projectors[0].id)],
        )

        [card] = _today(client, rental_auth)['returns']
        assert card['money']['paid'] is True
        assert card['money']['deposit_to_take'] is None
        assert card['money']['deposit_held'] == '50.00'

        _act(client, rental_auth, booking['id'], 'deposit/return', amount='50.00')

        [card] = _today(client, rental_auth)['returns']
        assert card['money']['deposit_to_take'] is None
        assert card['money']['deposit_held'] is None

    def test_a_late_return_owes_the_fee_too(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        db_session: Session,
        projectors,
    ) -> None:
        _price(client, rental_auth, late_fee='30.00')
        _late(client, rental_auth, db_session, projectors[0].id)

        [card] = _today(client, rental_auth)['late']

        # A day and an hour past the end is two started days.
        assert card['money']['late_fee'] == '60.00'
        assert card['money']['due'] == '160.00'

    def test_a_booking_without_prices_shows_no_money(
        self, client: TestClient, rental_auth: dict[str, str], projectors
    ) -> None:
        _book(client, rental_auth, model=MODEL)

        [card] = _today(client, rental_auth)['pickups']

        assert card['money'] is None


class TestTheThingsAndThePhone:
    def test_each_unit_has_its_picture_and_the_rest_are_counted(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        db_session: Session,
        projectors,
        screen,
    ) -> None:
        screen.image_url = '/uploads/screen.jpg'
        db_session.commit()
        now = datetime.now(UTC)
        payload = booking_payload(starts_at=now, ends_at=now + timedelta(minutes=30))
        payload['lines'] = [
            {'item_id': str(screen.id)},
            {'model': MODEL, 'quantity': 2},
        ]
        response = client.post(f'{RENTALS}/bookings', headers=rental_auth, json=payload)
        assert response.status_code == 201, response.text

        [card] = _today(client, rental_auth)['pickups']

        assert card['units_count'] == 3
        assert card['pictures'] == ['/uploads/screen.jpg', None, None]

    def test_many_things_send_only_the_first_pictures(
        self, client: TestClient, rental_auth: dict[str, str], projectors, screen
    ) -> None:
        now = datetime.now(UTC)
        payload = booking_payload(starts_at=now, ends_at=now + timedelta(minutes=30))
        payload['lines'] = [{'item_id': str(item.id)} for item in [*projectors, screen]]
        response = client.post(f'{RENTALS}/bookings', headers=rental_auth, json=payload)
        assert response.status_code == 201, response.text

        [card] = _today(client, rental_auth)['pickups']

        assert card['units_count'] == 4
        assert len(card['pictures']) == 3

    def test_a_late_return_carries_the_phone_on_the_clients_card(
        self,
        h: ModuleTestHelper,
        client: TestClient,
        rental_auth: dict[str, str],
        rental_org: Organization,
        rental_user: User,
        db_session: Session,
        projectors,
    ) -> None:
        with_phone = _with_phone(h, rental_org, rental_user, 'Kowalski', '44 646 12 30')
        without = _with_phone(h, rental_org, rental_user, 'Nowak', None)
        _late(
            client,
            rental_auth,
            db_session,
            projectors[0].id,
            partner_id=with_phone.id,
        )
        _late(client, rental_auth, db_session, projectors[1].id, partner_id=without.id)

        cards = _today(client, rental_auth)['late']

        assert {card['borrower_name']: card['phone'] for card in cards} == {
            'Kowalski': '44 646 12 30',
            'Nowak': None,
        }


def test_more_bookings_cost_no_more_statements(
    h: ModuleTestHelper,
    client: TestClient,
    rental_auth: dict[str, str],
    rental_org: Organization,
    rental_user: User,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    projectors,
) -> None:
    _price(client, rental_auth, late_fee='30.00', deposit_amount='50.00')

    def one_more(index: int) -> None:
        partner = _with_phone(h, rental_org, rental_user, f'Client {index}', str(index))
        _late(
            client,
            rental_auth,
            db_session,
            projectors[index].id,
            partner_id=partner.id,
        )

    def cost() -> int:
        with statements_of(async_engine_fixture) as statements:
            _today(client, rental_auth)
        return len(statements)

    one_more(0)
    one = cost()
    one_more(1)
    one_more(2)

    assert len(_today(client, rental_auth)['late']) == 3
    assert cost() == one
