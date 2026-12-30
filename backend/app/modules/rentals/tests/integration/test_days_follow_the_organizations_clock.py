"""A rental day is a day on the organization's clock, whatever the clocks did in it.

Every door gives the same days and the same money: the check while booking, the
booking, the client's agreement page, the shop page and the late fee.
"""

from __future__ import annotations

import re
from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.public_api import core_api
from app.models.organization import Organization
from app.models.partner import Partner
from app.modules.rentals.models import RentalBooking
from app.modules.rentals.tests.conftest import booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'
SHOP = '/public/rentals/catalogue'
MODEL = 'Projektor 4K'

#: The organization's stored zone: one that changes its clocks, one that never does,
#: and nothing set.
ZONES = ['Europe/Warsaw', 'Asia/Dubai', '']


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    bodies: list[str] = []

    async def _can_send(db: object, organization_id: object) -> bool:
        return True

    async def _send(to: str, subject: str, body: str, **_: object) -> bool:
        bodies.append(body)
        return True

    monkeypatch.setattr(core_api.email, 'can_send_async', _can_send)
    monkeypatch.setattr(core_api.email, 'send_async', _send)
    return bodies


@pytest.fixture
def printed(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    pages: list[str] = []

    async def _render(db: object, organization_id: object, html: str) -> bytes:
        pages.append(html)
        return b'%PDF-'

    monkeypatch.setattr(core_api.pdf, 'render_document_pdf_async', _render)
    return pages


@pytest.fixture(params=ZONES)
def clock(
    request: pytest.FixtureRequest, db_session: Session, rental_org: Organization
) -> ZoneInfo:
    rental_org.timezone = request.param
    db_session.commit()
    return ZoneInfo(request.param or 'UTC')


@pytest.fixture
def priced(client: TestClient, rental_auth: dict[str, str], projectors) -> None:
    rule = {'model': MODEL, 'day': '50.00', 'extra_day': '30.00', 'late_fee': '10.00'}
    saved = client.put(f'{RENTALS}/price-rules', headers=rental_auth, json=rule)
    assert saved.status_code == 200, saved.text


def _last_sunday(year: int, month: int) -> date:
    """When Europe changes its clocks, for *month* March or October."""
    last = date(year, month, 31)
    return last - timedelta(days=(last.weekday() + 1) % 7)


def _at(clock: ZoneInfo, day: date, hour: int) -> datetime:
    return datetime.combine(day, time(hour), clock)


def _book(
    client: TestClient,
    auth: dict[str, str],
    starts_at: datetime,
    ends_at: datetime,
    partner_id: UUID | None = None,
) -> dict:
    payload = booking_payload(
        model=MODEL, starts_at=starts_at, ends_at=ends_at, partner_id=partner_id
    )
    made = client.post(f'{RENTALS}/bookings', headers=auth, json=payload)
    assert made.status_code == 201, made.text
    return made.json()


def _agreement_page(
    client: TestClient, auth: dict[str, str], booking_id: str, outbox: list[str]
) -> dict:
    sent = client.post(
        f'{RENTALS}/bookings/{booking_id}/agreement/link',
        headers=auth,
    )
    assert sent.status_code == 200, sent.text
    token = re.search(r'/public/rentals#([\w.\-]+)', outbox[-1])
    assert token, outbox[-1]
    page = client.get(
        '/public/rentals/agreement', headers={'X-Public-Link': token.group(1)}
    )
    assert page.status_code == 200, page.text
    return page.json()


def _shop_estimate(
    client: TestClient, auth: dict[str, str], first: date, last: date
) -> dict:
    shown = {'keys': [f'm:{MODEL}'], 'shown': True}
    saved = client.put(f'{RENTALS}/catalogue/things', headers=auth, json=shown)
    assert saved.status_code == 200, saved.text
    made = client.post(f'{RENTALS}/catalogue/public-link', headers=auth)
    assert made.status_code == 200, made.text
    link = {'X-Public-Link': made.json()['url'].partition('#')[2]}
    thing = client.get(SHOP, headers=link).json()['things'][0]['id']
    body = {
        'lines': [{'thing_id': thing, 'quantity': 1}],
        'start_date': first.isoformat(),
        'end_date': last.isoformat(),
    }
    answer = client.post(f'{SHOP}/estimate', headers=link, json=body)
    assert answer.status_code == 200, answer.text
    return answer.json()


@pytest.mark.usefixtures('priced')
class TestAWeekendOverAChangeOfClocks:
    @pytest.mark.parametrize(
        ('month', 'back_at_hour', 'days', 'total'),
        [(10, 16, 2, '80.00'), (3, 16, 2, '80.00'), (3, 17, 3, '110.00')],
        ids=['autumn', 'spring', 'spring-an-hour-over'],
    )
    def test_friday_to_sunday_counts_the_days_the_clock_shows(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        clock: ZoneInfo,
        month: int,
        back_at_hour: int,
        days: int,
        total: str,
    ) -> None:
        sunday = _last_sunday(datetime.now(UTC).year + 1, month)
        starts_at = _at(clock, sunday - timedelta(days=2), 16)
        ends_at = _at(clock, sunday, back_at_hour)

        checked = client.post(
            f'{RENTALS}/bookings/check',
            headers=rental_auth,
            json=booking_payload(model=MODEL, starts_at=starts_at, ends_at=ends_at),
        ).json()['prices']
        booked = _book(client, rental_auth, starts_at, ends_at)['charges']

        assert (checked['days'], checked['total']) == (days, total)
        assert (booked['days'], booked['total']) == (days, total)

    @pytest.mark.parametrize('month', [10, 3], ids=['autumn', 'spring'])
    def test_the_agreement_page_and_the_shop_say_the_same(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        clock: ZoneInfo,
        outbox: list[str],
        printed: list[str],
        borrower: Partner,
        month: int,
    ) -> None:
        sunday = _last_sunday(datetime.now(UTC).year + 1, month)
        friday = sunday - timedelta(days=2)
        estimate = _shop_estimate(client, rental_auth, friday, sunday)
        booking = _book(
            client,
            rental_auth,
            _at(clock, friday, 16),
            _at(clock, sunday, 16),
            partner_id=borrower.id,
        )

        page = _agreement_page(client, rental_auth, booking['id'], outbox)

        assert (estimate['days'], estimate['total']) == (2, '80.00')
        assert page['total'] == '80.00'
        paper = client.get(
            f'{RENTALS}/bookings/{booking["id"]}/agreement', headers=rental_auth
        )
        assert paper.status_code == 200, paper.text
        assert '(2 days)' in printed[-1]


@pytest.mark.usefixtures('priced')
class TestALateReturnOverAChangeOfClocks:
    @pytest.mark.parametrize(
        ('month', 'back_at_hour', 'days'),
        [(10, 16, 1), (3, 17, 2)],
        ids=['autumn', 'spring'],
    )
    def test_the_fee_counts_the_days_the_clock_shows(
        self,
        client: TestClient,
        db_session: Session,
        rental_auth: dict[str, str],
        projectors,
        clock: ZoneInfo,
        month: int,
        back_at_hour: int,
        days: int,
    ) -> None:
        sunday = _last_sunday(datetime.now(UTC).year - 1, month)
        booking = _book(
            client,
            rental_auth,
            datetime.now(UTC) + timedelta(days=1),
            datetime.now(UTC) + timedelta(days=2),
        )
        path = f'{RENTALS}/bookings/{booking["id"]}'
        out = client.post(
            f'{path}/pickup',
            headers=rental_auth,
            json={'item_ids': [str(projectors[0].id)]},
        )
        assert out.status_code == 200, out.text
        row = db_session.get(RentalBooking, UUID(booking['id']))
        assert row is not None
        row.starts_at = _at(clock, sunday - timedelta(days=2), 16)
        row.ends_at = _at(clock, sunday - timedelta(days=1), 16)
        row.units[0].returned_at = _at(clock, sunday, back_at_hour)
        db_session.commit()

        late = client.get(path, headers=rental_auth).json()['charges']['late_fee']

        assert (late['days'], late['amount']) == (days, f'{days * 10}.00')
