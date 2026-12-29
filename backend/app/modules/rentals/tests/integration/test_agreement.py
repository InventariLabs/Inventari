"""The quote, the rental agreement and the link a client confirms it through."""

from __future__ import annotations

import re
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.public_api import core_api
from app.models.organization import Organization
from app.models.partner import Partner
from app.modules.rentals.tests.conftest import booking_payload

pytestmark = pytest.mark.integration

RENTALS = '/api/v1/rentals'
PAGE = '/public/rentals/agreement'
MODEL = 'Projektor 4K'


@pytest.fixture
def printed(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """The HTML of every document sent to the PDF renderer."""
    pages: list[str] = []

    async def _render(db: object, organization_id: object, html: str) -> bytes:
        pages.append(html)
        return b'%PDF-'

    monkeypatch.setattr(core_api.pdf, 'render_document_pdf_async', _render)
    return pages


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    mails: list[dict[str, Any]] = []

    async def _can_send(db: object, organization_id: object) -> bool:
        return True

    async def _send(to: str, subject: str, body: str, **_: object) -> bool:
        mails.append({'to': to, 'subject': subject, 'body': body})
        return True

    monkeypatch.setattr(core_api.email, 'can_send_async', _can_send)
    monkeypatch.setattr(core_api.email, 'send_async', _send)
    return mails


@pytest.fixture
def booking(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    borrower: Partner,
    db_session: Session,
) -> dict:
    borrower.tax_id = '5260001246'
    borrower.phone = '600 100 200'
    borrower.address = {
        'street': 'Szkolna 1',
        'postal_code': '00-001',
        'city': 'Warszawa',
    }
    db_session.commit()
    priced = client.put(
        f'{RENTALS}/price-rules',
        headers=rental_auth,
        json={'model': MODEL, 'day': '100.00', 'late_fee': '40.00'},
    )
    assert priced.status_code == 200, priced.text
    made = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(model=MODEL, partner_id=borrower.id),
    )
    assert made.status_code == 201, made.text
    return made.json()


def _set_terms(client: TestClient, auth: dict[str, str], body: str) -> str:
    saved = client.put(f'{RENTALS}/terms', headers=auth, json={'body': body})
    assert saved.status_code == 200, saved.text
    return saved.json()['body']


def _token(
    client: TestClient,
    auth: dict[str, str],
    booking_id: str,
    outbox: list[dict[str, Any]],
) -> str:
    sent = client.post(f'{RENTALS}/bookings/{booking_id}/agreement/link', headers=auth)
    assert sent.status_code == 200, sent.text
    found = re.search(r'/public/rentals#([\w.\-]+)', outbox[-1]['body'])
    assert found, outbox[-1]['body']
    return found.group(1)


def _link_headers(token: str) -> dict[str, str]:
    return {'X-Public-Link': token}


class TestTerms:
    def test_the_sample_is_offered_until_the_company_saves_its_own(
        self, client: TestClient, rental_auth: dict[str, str]
    ) -> None:
        first = client.get(f'{RENTALS}/terms', headers=rental_auth).json()
        assert first['is_sample'] is True
        assert first['body'].startswith('<ol><li>')

        _set_terms(client, rental_auth, '<p>Ours</p>')

        now = client.get(f'{RENTALS}/terms', headers=rental_auth).json()
        assert now == {'body': '<p>Ours</p>', 'is_sample': False}

    def test_only_the_formatting_of_the_editor_survives(
        self, client: TestClient, rental_auth: dict[str, str]
    ) -> None:
        stored = _set_terms(
            client,
            rental_auth,
            '<h3 style="x">Rules</h3><script>alert(1)</script>'
            '<img src="http://x/y.png"><a href="javascript:1">no</a>'
            '<ul><li><strong>One</strong></li></ul>'
            # A template tag must not carry markup past the cleaner.
            '<p>{{ "<img src=x onerror=alert(2)>" }}</p>',
        )

        assert stored.startswith('<h3>Rules</h3>')
        assert '<ul><li><strong>One</strong></li></ul>' in stored
        for dropped in ('script', 'alert', 'onerror', '<img', '<a', 'style'):
            assert dropped not in stored

    def test_marks_with_no_words_are_nothing(
        self, client: TestClient, rental_auth: dict[str, str]
    ) -> None:
        assert _set_terms(client, rental_auth, '<p><br></p>') == ''


class TestPapers:
    def test_the_agreement_names_the_client_terms_and_added_points(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        booking: dict,
        printed: list[str],
    ) -> None:
        _set_terms(client, rental_auth, '<ol><li>Bring it back clean</li></ol>')
        added = client.put(
            f'{RENTALS}/bookings/{booking["id"]}/additional-terms',
            headers=rental_auth,
            json={'body': '<ul><li>Delivery at 8</li></ul>'},
        )
        assert added.status_code == 200, added.text

        path = f'{RENTALS}/bookings/{booking["id"]}/agreement'
        response = client.get(path, headers=rental_auth, params={'lang': 'en'})

        assert response.status_code == 200, response.text
        assert response.headers['content-type'] == 'application/pdf'
        page = printed[-1]
        for text in (
            booking['charges']['agreement_number'],
            'Szkolna 1, 00-001 Warszawa',
            '600 100 200',
            '5260001246',
            'Bring it back clean',
            'Delivery at 8',
            '300.00',
        ):
            assert text in page

    @pytest.mark.parametrize(
        ('address', 'row'),
        [
            (None, None),
            ({'street': None, 'postal_code': '', 'city': None}, None),
            ({'city': 'Gdynia'}, 'Gdynia, Poland'),
        ],
    )
    def test_the_shop_has_an_address_row_only_with_an_address(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        booking: dict,
        printed: list[str],
        rental_org: Organization,
        db_session: Session,
        address: dict | None,
        row: str | None,
    ) -> None:
        rental_org.country = 'PL'
        rental_org.address = address
        db_session.commit()

        path = f'{RENTALS}/bookings/{booking["id"]}/agreement'
        response = client.get(path, headers=rental_auth, params={'lang': 'en'})

        assert response.status_code == 200, response.text
        lessor = printed[-1].split('Lessor', 1)[1].split('Hirer', 1)[0]
        if row is None:
            assert 'Address' not in lessor
            assert 'Poland' not in lessor
        else:
            assert row in lessor

    def test_the_quote_carries_its_own_number(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        booking: dict,
        printed: list[str],
    ) -> None:
        path = f'{RENTALS}/bookings/{booking["id"]}/quote'
        response = client.get(path, headers=rental_auth)

        assert response.status_code == 200, response.text
        assert booking['charges']['quote_number'] in printed[-1]


class TestClientLink:
    def test_a_confirmed_agreement_keeps_its_text(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        booking: dict,
        outbox: list[dict[str, Any]],
    ) -> None:
        _set_terms(client, rental_auth, '<p>First terms</p>')
        token = _token(client, rental_auth, booking['id'], outbox)
        assert outbox[-1]['to'] == 'szkola@example.com'

        page = client.get(PAGE, headers=_link_headers(token))
        assert page.status_code == 200, page.text
        assert page.json()['terms'] == '<p>First terms</p>'
        assert page.json()['total'] == '300.00'
        assert page.json()['late_fee_per_day'] == '40.00'

        confirmed = client.post(f'{PAGE}/confirm', headers=_link_headers(token))
        assert confirmed.status_code == 200, confirmed.text
        assert confirmed.json()['confirmed_at']
        _set_terms(client, rental_auth, '<p>Second terms</p>')

        kept = client.get(PAGE, headers=_link_headers(token)).json()
        assert kept['terms'] == '<p>First terms</p>'
        read = client.get(
            f'{RENTALS}/bookings/{booking["id"]}', headers=rental_auth
        ).json()
        assert read['charges']['confirmed_at']
        assert read['status'] == 'RESERVED'
        assert 'AGREEMENT_CONFIRMED' in [e['kind'] for e in read['money_events']]
        late_points = client.put(
            f'{RENTALS}/bookings/{booking["id"]}/additional-terms',
            headers=rental_auth,
            json={'body': '<p>One more</p>'},
        )
        assert late_points.status_code == 400, late_points.text

    def test_a_reported_problem_reaches_the_booking(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        booking: dict,
        outbox: list[dict[str, Any]],
    ) -> None:
        token = _token(client, rental_auth, booking['id'], outbox)

        reported = client.post(
            f'{PAGE}/problem',
            headers=_link_headers(token),
            json={'message': 'Wrong date'},
        )

        assert reported.status_code == 200, reported.text
        read = client.get(
            f'{RENTALS}/bookings/{booking["id"]}', headers=rental_auth
        ).json()
        assert read['charges']['problem_message'] == 'Wrong date'
        notices = client.get('/api/v1/notifications', headers=rental_auth)
        assert booking['charges']['agreement_number'] in notices.text

    def test_the_client_never_reads_the_document_number(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        booking: dict,
        projectors,
        outbox: list[dict[str, Any]],
        printed: list[str],
    ) -> None:
        token = _token(client, rental_auth, booking['id'], outbox)
        picked = client.post(
            f'{RENTALS}/bookings/{booking["id"]}/pickup',
            headers=rental_auth,
            json={
                'item_ids': [str(projectors[0].id)],
                'document_number': 'XYZ 987654',
            },
        )
        assert picked.status_code == 200, picked.text

        staff = client.get(
            f'{RENTALS}/bookings/{booking["id"]}/agreement', headers=rental_auth
        )
        assert staff.status_code == 200, staff.text
        assert 'XYZ 987654' in printed[-1]

        theirs = client.get(f'{PAGE}/pdf', headers=_link_headers(token))
        assert theirs.status_code == 200, theirs.text
        assert 'XYZ 987654' not in printed[-1]
        assert 'XYZ 987654' not in client.get(PAGE, headers=_link_headers(token)).text

    @pytest.mark.parametrize(
        ('method', 'path', 'payload'),
        [
            ('GET', PAGE, None),
            ('GET', f'{PAGE}/pdf', None),
            ('POST', f'{PAGE}/confirm', None),
            ('POST', f'{PAGE}/problem', {'message': 'Wrong date'}),
        ],
    )
    @pytest.mark.parametrize('headers', [{}, _link_headers('made.up')])
    def test_without_the_link_nothing_is_reached(
        self,
        client: TestClient,
        booking: dict,
        method: str,
        path: str,
        payload: dict[str, str] | None,
        headers: dict[str, str],
    ) -> None:
        refused = client.request(method, path, headers=headers, json=payload)

        assert refused.status_code == 404, refused.text
        assert refused.json()['detail']['code'] == 'PUBLIC_LINK_UNKNOWN'

    def test_a_cancelled_booking_reads_as_an_unknown_link(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        booking: dict,
        outbox: list[dict[str, Any]],
    ) -> None:
        token = _token(client, rental_auth, booking['id'], outbox)
        cancelled = client.post(
            f'{RENTALS}/bookings/{booking["id"]}/cancel', headers=rental_auth
        )
        assert cancelled.status_code == 200, cancelled.text

        assert client.get(PAGE, headers=_link_headers(token)).status_code == 404
