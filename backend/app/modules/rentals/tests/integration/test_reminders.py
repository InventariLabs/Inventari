"""Reminders: once before the end, once per organization-local day when late."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import Session

from app.core.public_api import core_api
from app.modules.equipment.equipment_api import equipment_api
from app.modules.rentals._reminders import check_organization_reminders
from app.modules.rentals.models import RentalBooking
from app.modules.rentals.tests.conftest import booking_payload, make_overdue

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'


class MailSpy:
    def __init__(self, configured: bool = True) -> None:
        self.configured = configured
        self.sent: list[dict] = []

    async def can_send(self, _db, _org_id) -> bool:
        return self.configured

    async def send(self, to_email, subject, html, *_args, **_kwargs) -> bool:
        self.sent.append({'to': to_email, 'subject': subject, 'html': html})
        return True


@pytest.fixture
def mail(monkeypatch) -> MailSpy:
    spy = MailSpy()
    monkeypatch.setattr(core_api.email, 'can_send_async', spy.can_send)
    monkeypatch.setattr(core_api.email, 'send_async', spy.send)
    return spy


def _create(client: TestClient, auth: dict[str, str], **kwargs):
    return client.post(
        f'{RENTALS}/bookings', headers=auth, json=booking_payload(**kwargs)
    )


def _picked_up(client: TestClient, auth: dict[str, str], item_id, **kwargs) -> dict:
    booking = _create(client, auth, item_id=item_id, **kwargs)
    assert booking.status_code == 201, booking.text
    response = client.post(
        f'{RENTALS}/bookings/{booking.json()["id"]}/pickup',
        headers=auth,
        json={'item_ids': [str(item_id)]},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _run(engine, org_id, now: datetime) -> tuple[int, int]:
    """Run the worker on its own async session, as the scheduler does."""

    async def run() -> tuple[int, int]:
        factory = async_sessionmaker(
            engine, class_=AsyncSession, expire_on_commit=False
        )
        async with factory() as db:
            result = await check_organization_reminders(db, org_id, now)
            await db.commit()
            return result

    return asyncio.run(run())


def test_the_end_reminder_goes_once_inside_the_last_day(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    borrower,
    rental_org,
    mail: MailSpy,
    db_session: Session,
    async_engine_fixture,
) -> None:
    now = datetime.now(UTC)
    booking = _picked_up(
        client,
        rental_auth,
        projectors[0].id,
        partner_id=borrower.id,
        starts_at=now + timedelta(hours=1),
        ends_at=now + timedelta(hours=12),
    )

    sent, late = _run(async_engine_fixture, rental_org.id, now)
    assert (sent, late) == (1, 0)
    assert len(mail.sent) == 1
    assert mail.sent[0]['to'] == borrower.email
    assert mail.sent[0]['subject']

    # The worker may run every few minutes; the borrower hears once.
    sent, late = _run(async_engine_fixture, rental_org.id, now + timedelta(minutes=15))
    assert (sent, late) == (0, 0)
    assert len(mail.sent) == 1

    db_session.expire_all()
    stored = db_session.get(RentalBooking, booking['id'])
    assert stored is not None
    assert stored.end_reminder_sent_at is not None


def test_a_booking_further_than_a_day_away_waits(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    borrower,
    rental_org,
    mail: MailSpy,
    async_engine_fixture,
) -> None:
    now = datetime.now(UTC)
    _picked_up(
        client,
        rental_auth,
        projectors[0].id,
        partner_id=borrower.id,
        starts_at=now + timedelta(hours=1),
        ends_at=now + timedelta(hours=48),
    )
    sent, late = _run(async_engine_fixture, rental_org.id, now)
    assert (sent, late) == (0, 0)
    assert mail.sent == []


def test_the_late_reminder_is_daily_in_the_organization_day(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    borrower,
    rental_org,
    mail: MailSpy,
    db_session: Session,
    async_engine_fixture,
) -> None:
    now = datetime.now(UTC)
    booking = _picked_up(
        client,
        rental_auth,
        projectors[0].id,
        partner_id=borrower.id,
        starts_at=now + timedelta(hours=1),
        ends_at=now + timedelta(hours=12),
    )
    make_overdue(db_session, booking['id'], now - timedelta(days=2))
    db_session.expire_all()

    sent, late = _run(async_engine_fixture, rental_org.id, now)
    assert (sent, late) == (0, 1)
    assert len(mail.sent) == 1
    assert mail.sent[0]['subject']

    # A later pass the same organization day sends nothing, whatever the hour
    # the suite happens to run at: the second moment stays inside today.
    same_day_later = now.replace(hour=23, minute=59, second=59, microsecond=0)
    if same_day_later <= now:
        same_day_later = now
    sent, late = _run(async_engine_fixture, rental_org.id, same_day_later)
    assert (sent, late) == (0, 0)
    assert len(mail.sent) == 1

    # Tomorrow's pass nudges again; a booking still out a month later is not
    # forgotten.
    stored = db_session.get(RentalBooking, booking['id'])
    assert stored is not None
    stored.late_reminder_sent_on = (now - timedelta(days=1)).date()
    db_session.commit()
    sent, late = _run(async_engine_fixture, rental_org.id, now)
    assert (sent, late) == (0, 1)
    assert len(mail.sent) == 2


def test_no_mail_is_marked_sent_when_the_organization_cannot_send(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    borrower,
    rental_org,
    mail: MailSpy,
    db_session: Session,
    async_engine_fixture,
) -> None:
    mail.configured = False
    now = datetime.now(UTC)
    booking = _picked_up(
        client,
        rental_auth,
        projectors[0].id,
        partner_id=borrower.id,
        starts_at=now + timedelta(hours=1),
        ends_at=now + timedelta(hours=12),
    )
    sent, late = _run(async_engine_fixture, rental_org.id, now)
    assert (sent, late) == (0, 0)
    assert mail.sent == []
    db_session.expire_all()
    stored = db_session.get(RentalBooking, booking['id'])
    assert stored is not None
    assert stored.end_reminder_sent_at is None


def test_the_reminder_names_the_units_still_to_bring_back(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    borrower,
    rental_org,
    mail: MailSpy,
    async_engine_fixture,
) -> None:
    now = datetime.now(UTC)
    payload = booking_payload(
        partner_id=borrower.id,
        starts_at=now + timedelta(hours=1),
        ends_at=now + timedelta(hours=12),
    )
    payload['lines'] = [{'item_id': str(item.id)} for item in projectors[:2]]
    booking = client.post(
        f'{RENTALS}/bookings', headers=rental_auth, json=payload
    ).json()
    picked = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(item.id) for item in projectors[:2]]},
    ).json()
    returned = next(
        unit
        for line in picked['lines']
        for unit in line['units']
        if unit['item_id'] == str(projectors[0].id)
    )
    response = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/return',
        headers=rental_auth,
        json={'units': [{'unit_id': returned['id'], 'condition': 'GOOD'}]},
    )
    assert response.status_code == 200, response.text

    assert _run(async_engine_fixture, rental_org.id, now) == (1, 0)
    html = mail.sent[0]['html']
    assert projectors[1].name in html
    assert projectors[0].name not in html


def test_the_reminder_reads_only_the_units_it_names(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    borrower,
    rental_org,
    mail: MailSpy,
    async_engine_fixture,
    monkeypatch,
) -> None:
    """The pass asks the register for the units still out, not the whole fleet."""
    asked: list[set | None] = []
    listed = equipment_api.list_bookable_assets_async

    async def spy(db, org_id, **kwargs):
        asked.append(kwargs.get('item_ids'))
        return await listed(db, org_id, **kwargs)

    monkeypatch.setattr(equipment_api, 'list_bookable_assets_async', spy)
    now = datetime.now(UTC)
    _picked_up(
        client,
        rental_auth,
        projectors[0].id,
        partner_id=borrower.id,
        starts_at=now + timedelta(hours=1),
        ends_at=now + timedelta(hours=12),
    )
    asked.clear()

    assert _run(async_engine_fixture, rental_org.id, now) == (1, 0)
    assert asked == [{projectors[0].id}]
    assert projectors[0].name in mail.sent[0]['html']


@pytest.mark.parametrize(
    ('language', 'subject', 'minutes', 'hours', 'days'),
    [
        ('en', 'Your rental is overdue', '9 minutes', '5 hours', '3 days'),
        ('pl', 'Twoje wypożyczenie jest spóźnione', '9 minut', '5 godz.', '3 dni'),
        ('de', 'Ihre Ausleihe ist überfällig', '9 Minuten', '5 Stunden', '3 Tage'),
        ('fr', 'Votre location est en retard', '9 minutes', '5 heures', '3 jours'),
        ('es', 'Su alquiler está atrasado', '9 minutos', '5 horas', '3 días'),
        ('pt', 'O seu aluguer está atrasado', '9 minutos', '5 horas', '3 dias'),
    ],
)
def test_the_late_reminder_reads_minutes_hours_or_days(
    client: TestClient,
    rental_auth: dict[str, str],
    rental_user,
    projectors,
    borrower,
    rental_org,
    mail: MailSpy,
    db_session: Session,
    async_engine_fixture,
    language: str,
    subject: str,
    minutes: str,
    hours: str,
    days: str,
) -> None:
    rental_user.preferred_language = language
    db_session.commit()
    now = datetime.now(UTC)
    booking = _picked_up(
        client,
        rental_auth,
        projectors[0].id,
        partner_id=borrower.id,
        starts_at=now + timedelta(hours=1),
        ends_at=now + timedelta(hours=12),
    )

    for lateness, expected in (
        (timedelta(minutes=9), minutes),
        (timedelta(hours=5), hours),
        (timedelta(days=3), days),
    ):
        make_overdue(db_session, booking['id'], now - lateness)
        db_session.expire_all()
        stored = db_session.get(RentalBooking, booking['id'])
        assert stored is not None
        stored.late_reminder_sent_on = None
        db_session.commit()
        assert _run(async_engine_fixture, rental_org.id, now) == (0, 1)
        sent = mail.sent[-1]
        assert sent['subject'] == subject
        assert f'<b>{expected}</b>' in sent['html'], sent['html']
        assert rental_org.name in sent['html']


def test_the_late_reminder_says_overdue_and_whom_to_answer(
    client: TestClient,
    rental_auth: dict[str, str],
    rental_user,
    projectors,
    borrower,
    rental_org,
    mail: MailSpy,
    db_session: Session,
    async_engine_fixture,
) -> None:
    """Polish says spóźnione, names the organization and how to reach it."""
    rental_user.preferred_language = 'pl'
    db_session.commit()
    now = datetime.now(UTC)
    booking = _picked_up(
        client,
        rental_auth,
        projectors[0].id,
        partner_id=borrower.id,
        starts_at=now + timedelta(hours=1),
        ends_at=now + timedelta(hours=12),
    )
    make_overdue(db_session, booking['id'], now - timedelta(minutes=9))
    db_session.expire_all()

    assert _run(async_engine_fixture, rental_org.id, now) == (0, 1)
    sent = mail.sent[-1]
    assert sent['subject'] == 'Twoje wypożyczenie jest spóźnione'
    assert '<b>9 minut</b>' in sent['html']
    assert 'Spóźnione wypożyczenie' in sent['html']
    assert rental_org.name in sent['html']
    assert 'Odpowiedz na tę wiadomość' in sent['html']
    assert 'przeterminowane' not in sent['html'].lower()


def test_the_reminder_speaks_the_borrowers_language_first(
    client: TestClient,
    rental_auth: dict[str, str],
    rental_user,
    h,
    projectors,
    rental_org,
    mail: MailSpy,
    db_session: Session,
    async_engine_fixture,
) -> None:
    """A member who borrows is answered in their language, not the booker's."""
    borrower_user = h.create_user(rental_org, email='borrower@example.com')
    borrower_user.preferred_language = 'de'
    rental_user.preferred_language = 'pl'
    db_session.commit()
    now = datetime.now(UTC)

    payload = booking_payload(
        item_id=projectors[0].id,
        starts_at=now + timedelta(hours=1),
        ends_at=now + timedelta(hours=12),
    )
    payload.pop('borrower_name')
    payload['borrower_user_id'] = str(borrower_user.id)
    response = client.post(f'{RENTALS}/bookings', headers=rental_auth, json=payload)
    assert response.status_code == 201, response.text
    booking = response.json()
    picked = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(projectors[0].id)]},
    )
    assert picked.status_code == 200, picked.text
    make_overdue(db_session, booking['id'], now - timedelta(minutes=9))
    db_session.expire_all()

    assert _run(async_engine_fixture, rental_org.id, now) == (0, 1)
    assert mail.sent[-1]['subject'] == 'Ihre Ausleihe ist überfällig'
    assert '<b>9 Minuten</b>' in mail.sent[-1]['html']


def test_an_extended_loan_is_reminded_before_its_new_end(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    borrower,
    rental_org,
    mail: MailSpy,
    async_engine_fixture,
) -> None:
    now = datetime.now(UTC)
    booking = _picked_up(
        client,
        rental_auth,
        projectors[0].id,
        partner_id=borrower.id,
        starts_at=now + timedelta(hours=1),
        ends_at=now + timedelta(hours=12),
    )
    assert _run(async_engine_fixture, rental_org.id, now) == (1, 0)

    new_end = now + timedelta(days=3)
    extended = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/extend',
        headers=rental_auth,
        json={'ends_at': new_end.isoformat()},
    )
    assert extended.status_code == 200, extended.text

    before_new_end = new_end - timedelta(hours=2)
    assert _run(async_engine_fixture, rental_org.id, before_new_end) == (1, 0)
    assert len(mail.sent) == 2
