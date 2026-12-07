"""Days late are counted on the organization's calendar, not on UTC's.

A loan due late in the evening where the organization lives is one day late
from its own midnight on; the same instants read on UTC dates can be a day
apart from that, either way. The screens and the late reminder count alike.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import Session

from app.core.public_api import core_api
from app.models.organization import Organization
from app.modules.rentals._reminders import check_organization_reminders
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


def _late_loan(
    client: TestClient,
    rental_auth: dict[str, str],
    rental_org: Organization,
    db_session: Session,
    item_id,
    **borrower,
) -> tuple[dict, int]:
    """A loan whose days late differ between UTC and its organization's zone."""
    now = datetime.now(UTC)
    due = now - timedelta(hours=30)
    zone = _zone_where_the_count_differs(due, now)
    rental_org.timezone = zone.key
    db_session.commit()

    booking = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(
            item_id=item_id,
            starts_at=now - timedelta(days=3),
            ends_at=now + timedelta(hours=1),
            **borrower,
        ),
    ).json()
    picked = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(item_id)]},
    )
    assert picked.status_code == 200, picked.text
    make_overdue(db_session, booking['id'], due)
    return booking, max(1, _days(due, now, zone))


def test_a_loan_reads_late_by_the_days_of_its_organization(
    client: TestClient,
    rental_auth: dict[str, str],
    rental_org: Organization,
    projectors,
    db_session: Session,
) -> None:
    booking, expected = _late_loan(
        client, rental_auth, rental_org, db_session, projectors[0].id
    )

    detail = client.get(f'{RENTALS}/bookings/{booking["id"]}', headers=rental_auth)
    rows = client.get(f'{RENTALS}/bookings', headers=rental_auth)
    today = client.get(f'{RENTALS}/today', headers=rental_auth)

    assert detail.json()['late_days'] == expected
    assert rows.json()['items'][0]['late_days'] == expected
    assert today.json()['late'][0]['late_days'] == expected


def test_the_late_reminder_counts_the_days_of_its_organization(
    client: TestClient,
    rental_auth: dict[str, str],
    rental_org: Organization,
    projectors,
    borrower,
    db_session: Session,
    async_engine_fixture,
    monkeypatch,
) -> None:
    sent: list[str] = []

    async def can_send(_db, _org_id) -> bool:
        return True

    async def send(_to, _subject, html, *_args, **_kwargs) -> bool:
        sent.append(html)
        return True

    monkeypatch.setattr(core_api.email, 'can_send_async', can_send)
    monkeypatch.setattr(core_api.email, 'send_async', send)
    _booking, expected = _late_loan(
        client,
        rental_auth,
        rental_org,
        db_session,
        projectors[0].id,
        partner_id=borrower.id,
    )
    db_session.expire_all()

    async def run() -> tuple[int, int]:
        factory = async_sessionmaker(
            async_engine_fixture, class_=AsyncSession, expire_on_commit=False
        )
        async with factory() as db:
            result = await check_organization_reminders(
                db, rental_org.id, datetime.now(UTC)
            )
            await db.commit()
            return result

    assert asyncio.run(run()) == (0, 1)
    unit = 'day' if expected == 1 else 'days'
    assert f'<b>{expected} {unit}</b>' in sent[-1], sent[-1]
