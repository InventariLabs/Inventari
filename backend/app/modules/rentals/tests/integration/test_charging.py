"""Prices on a booking: what it costs, what is recorded by hand, what stays secret."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.audit_log import AuditLog
from app.models.organization import Organization
from app.models.role import Role, UserRole
from app.modules.rentals.models import RentalBooking, RentalCharge
from app.modules.rentals.tests.conftest import END, START, booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'
MODEL = 'Projektor 4K'


def _price(client: TestClient, auth: dict[str, str], **rule: Any):
    body = {'model': MODEL, 'day': '100.00', **rule}
    return client.put(f'{RENTALS}/price-rules', headers=auth, json=body)


def _book(client: TestClient, auth: dict[str, str], **kwargs: Any):
    extra = {
        name: kwargs.pop(name)
        for name in ('manual_total', 'manual_reason')
        if name in kwargs
    }
    payload = booking_payload(**{'model': MODEL, **kwargs}) | extra
    return client.post(f'{RENTALS}/bookings', headers=auth, json=payload)


def _act(client: TestClient, auth: dict[str, str], booking_id: str, path: str, **body):
    return client.post(
        f'{RENTALS}/bookings/{booking_id}/{path}', headers=auth, json=body or None
    )


def _read(client: TestClient, auth: dict[str, str], booking_id: str) -> dict:
    return client.get(f'{RENTALS}/bookings/{booking_id}', headers=auth).json()


def _pickup(
    client: TestClient,
    auth: dict[str, str],
    booking_id: str,
    item_id: UUID,
    **extra: object,
):
    return _act(client, auth, booking_id, 'pickup', item_ids=[str(item_id)], **extra)


def _return_all(client: TestClient, auth: dict[str, str], booking: dict):
    units = [
        {'unit_id': unit['id'], 'condition': 'GOOD'}
        for line in booking['lines']
        for unit in line['units']
    ]
    return _act(client, auth, booking['id'], 'return', units=units)


def _move_end(db: Session, booking_id: str, ends_at: datetime) -> None:
    """Give a handed-out booking a window that has already ended."""
    booking = db.get(RentalBooking, UUID(booking_id))
    assert booking is not None
    booking.starts_at = ends_at - timedelta(days=1)
    booking.ends_at = ends_at
    db.commit()


def _kept_number(db: Session, booking_id: str) -> str | None:
    db.expire_all()
    return db.scalars(
        select(RentalCharge.document_number).where(
            RentalCharge.booking_id == UUID(booking_id)
        )
    ).one()


class TestPrices:
    def test_a_booking_keeps_the_prices_it_was_made_with(
        self, client: TestClient, rental_auth: dict[str, str], projectors
    ) -> None:
        assert _price(client, rental_auth, extra_day='80.00').status_code == 200
        booked = _book(client, rental_auth, quantity=2)
        assert booked.status_code == 201, booked.text
        booking = booked.json()

        assert _price(client, rental_auth, day='500.00').status_code == 200

        charges = _read(client, rental_auth, booking['id'])['charges']
        # Three started days: 100 + 2 x 80, for two units.
        assert charges['total'] == '520.00'
        assert charges['days'] == 3
        assert charges['lines'][0]['counted']['further'] is True
        assert charges['lines'][0]['periods'] == [
            {'unit': 'day', 'count': 1, 'price': '200.00'},
            {'unit': 'further_day', 'count': 2, 'price': '160.00'},
        ]
        assert charges['quote_number'].endswith('/0001')
        assert charges['agreement_number'].endswith('/0001')

    def test_a_category_price_applies_where_the_model_has_none(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        rental_category,
        projectors,
        screen,
    ) -> None:
        set_price = client.put(
            f'{RENTALS}/price-rules',
            headers=rental_auth,
            json={'category_id': str(rental_category.id), 'day': '10.00'},
        )
        assert set_price.status_code == 200, set_price.text
        assert _price(client, rental_auth).status_code == 200

        check = client.post(
            f'{RENTALS}/bookings/check',
            headers=rental_auth,
            json={
                'starts_at': START.isoformat(),
                'ends_at': END.isoformat(),
                'lines': [{'model': MODEL}, {'item_id': str(screen.id)}],
            },
        ).json()

        assert [line['amount'] for line in check['prices']['lines']] == [
            '300.00',
            '30.00',
        ]
        assert check['prices']['total'] == '330.00'

    @pytest.mark.parametrize(
        'rule',
        [
            {'category_id': '00000000-0000-0000-0000-000000000001'},
            {'day': None},
            {'deposit_amount': '1.00', 'deposit_percent': '10'},
            {'day': None, 'extra_day': '5.00'},
        ],
    )
    def test_a_price_that_means_nothing_is_refused(
        self, client: TestClient, rental_auth: dict[str, str], rule: dict
    ) -> None:
        response = _price(client, rental_auth, **rule)
        assert response.status_code == 422, response.text

    def test_without_prices_a_booking_says_nothing_about_money(
        self, client: TestClient, rental_auth: dict[str, str], projectors
    ) -> None:
        booking = _book(client, rental_auth).json()
        assert booking['charges'] is None

        refused = _pickup(
            client,
            rental_auth,
            booking['id'],
            projectors[0].id,
            document_number='ABC 123',
        )

        assert refused.status_code == 400, refused.text
        assert _read(client, rental_auth, booking['id'])['status'] == 'RESERVED'

    def test_a_hand_price_says_why_and_goes_when_the_window_grows(
        self, client: TestClient, rental_auth: dict[str, str], projectors
    ) -> None:
        _price(client, rental_auth)
        assert _book(client, rental_auth, manual_total='50.00').status_code == 422

        booking = _book(
            client, rental_auth, manual_total='50.00', manual_reason='Regular client'
        ).json()
        assert booking['charges']['total'] == '50.00'
        assert booking['charges']['computed_total'] == '300.00'

        extended = _act(
            client,
            rental_auth,
            booking['id'],
            'extend',
            ends_at=(END + timedelta(days=1)).isoformat(),
        ).json()

        assert extended['charges']['manual_total'] is None
        assert extended['charges']['total'] == '400.00'
        # The history says which hand price the longer window put aside.
        assert [
            (event['kind'], event['previous'], event['amount'])
            for event in extended['money_events']
        ] == [('PRICE', '50.00', '400.00')]

    def test_a_paid_booking_that_grows_is_unpaid_again(
        self, client: TestClient, rental_auth: dict[str, str], projectors
    ) -> None:
        _price(client, rental_auth)
        booking = _book(client, rental_auth).json()
        paid = _act(client, rental_auth, booking['id'], 'paid').json()
        assert paid['charges']['paid'] is True
        assert paid['charges']['paid_by_name']

        extended = _act(
            client,
            rental_auth,
            booking['id'],
            'extend',
            ends_at=(END + timedelta(days=1)).isoformat(),
        ).json()

        assert extended['charges']['paid'] is False
        assert [event['kind'] for event in extended['money_events']] == ['PAID']


class TestDeposit:
    def test_a_share_is_held_and_given_back_in_part_with_a_reason(
        self, client: TestClient, rental_auth: dict[str, str], projectors
    ) -> None:
        _price(client, rental_auth, deposit_percent='30')
        booking = _book(client, rental_auth).json()
        assert booking['charges']['deposit']['expected'] == '90.00'

        held = _act(client, rental_auth, booking['id'], 'deposit').json()
        assert held['charges']['deposit']['held'] == '90.00'
        again = _act(client, rental_auth, booking['id'], 'deposit')
        assert again.status_code == 400, again.text

        path = 'deposit/return'
        silent = _act(client, rental_auth, booking['id'], path, amount='60.00')
        assert silent.status_code == 400, silent.text
        too_much = _act(client, rental_auth, booking['id'], path, amount='90.01')
        assert too_much.status_code == 400, too_much.text
        back = _act(
            client,
            rental_auth,
            booking['id'],
            path,
            amount='60.00',
            reason='Scratched lens',
        ).json()

        state = back['charges']['deposit']
        assert state['returned'] == '60.00'
        assert state['kept_reason'] == 'Scratched lens'


class TestLateFee:
    def _overdue(
        self,
        client: TestClient,
        auth: dict[str, str],
        item_id: UUID,
        db: Session,
    ) -> str:
        _price(client, auth, late_fee='40.00')
        now = datetime.now(UTC)
        booking = _book(
            client, auth, starts_at=now, ends_at=now + timedelta(days=1)
        ).json()
        picked = _pickup(client, auth, booking['id'], item_id)
        assert picked.status_code == 200, picked.text
        # Into the third day past the end.
        _move_end(db, booking['id'], now - timedelta(days=2, hours=1))
        return booking['id']

    def test_the_fee_is_shown_before_the_return_and_stays_after_it(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        projectors,
        db_session: Session,
    ) -> None:
        booking_id = self._overdue(client, rental_auth, projectors[0].id, db_session)
        before = _read(client, rental_auth, booking_id)
        assert before['charges']['late_fee']['days'] == 3
        assert before['charges']['late_fee']['amount'] == '120.00'
        assert [unit['line_id'] for unit in before['charges']['late_fee']['units']] == [
            before['lines'][0]['id']
        ]

        returned = _return_all(client, rental_auth, before)

        assert returned.status_code == 200, returned.text
        charges = returned.json()['charges']
        assert charges['late_fee']['amount'] == '120.00'
        assert charges['due'] == '220.00'

    def test_only_an_administrator_cancels_it_and_says_why(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        rental_org: Organization,
        rental_auth: dict[str, str],
        projectors,
        db_session: Session,
    ) -> None:
        booking_id = self._overdue(client, rental_auth, projectors[0].id, db_session)
        clerk = h.get_auth_headers(
            h.create_user(rental_org, email='clerk@example.com', role='manager')
        )
        path = 'late-fee/cancel'

        refused = _act(client, clerk, booking_id, path, reason='Car broke down')
        assert refused.status_code == 403, refused.text
        blank = _act(client, rental_auth, booking_id, path, reason='  ')
        assert blank.status_code == 422, blank.text
        cancelled = _act(
            client, rental_auth, booking_id, path, reason='Car broke down'
        ).json()

        fee = cancelled['charges']['late_fee']
        assert fee['cancel_reason'] == 'Car broke down'
        assert fee['cancelled_by_name']
        assert cancelled['charges']['due'] == cancelled['charges']['total']


class TestDocumentNumber:
    def test_it_is_told_to_nobody_and_erased_once_all_is_settled(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        projectors,
        db_session: Session,
    ) -> None:
        _price(client, rental_auth, deposit_amount='50.00')
        now = datetime.now(UTC)
        booking = _book(
            client, rental_auth, starts_at=now, ends_at=now + timedelta(days=1)
        ).json()
        picked = _pickup(
            client,
            rental_auth,
            booking['id'],
            projectors[0].id,
            document_number='XYZ 987654',
        )
        assert picked.status_code == 200, picked.text
        assert 'XYZ 987654' not in picked.text
        assert _kept_number(db_session, booking['id']) == 'XYZ 987654'

        _act(client, rental_auth, booking['id'], 'deposit')
        _act(client, rental_auth, booking['id'], 'paid')
        returned = _return_all(client, rental_auth, picked.json())
        assert returned.status_code == 200, returned.text
        # The deposit is still held.
        assert _kept_number(db_session, booking['id']) == 'XYZ 987654'

        _act(client, rental_auth, booking['id'], 'deposit/return', amount='50.00')

        assert _kept_number(db_session, booking['id']) is None
        history = db_session.scalars(
            select(AuditLog.snapshot).where(AuditLog.target_id == UUID(booking['id']))
        ).all()
        assert history
        assert 'XYZ 987654' not in str(history)


class TestClients:
    def test_whoever_books_may_add_the_client_without_the_partner_right(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        rental_org: Organization,
    ) -> None:
        desk = h.create_user(rental_org, email='desk@example.com', role='viewer')
        role = Role(
            name='Rental desk',
            permissions=['rentals:write'],
            organization_id=rental_org.id,
        )
        h.db.add(role)
        h.db.flush()
        h.db.add(UserRole(user_id=desk.id, role_id=role.id))
        h.db.commit()
        member = h.get_auth_headers(desk)
        direct = client.post(
            '/api/v1/partners',
            headers=member,
            json={'name': 'Anna Nowak', 'type': 'CUSTOMER'},
        )
        assert direct.status_code == 403, direct.text

        added = client.post(
            f'{RENTALS}/clients', headers=member, json={'name': 'Anna Nowak'}
        )

        assert added.status_code == 201, added.text
        assert added.json()['name'] == 'Anna Nowak'
        blank = client.post(f'{RENTALS}/clients', headers=member, json={'name': ' '})
        assert blank.status_code == 422, blank.text
