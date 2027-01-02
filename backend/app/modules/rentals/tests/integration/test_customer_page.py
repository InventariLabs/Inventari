"""The customer page, and the requests sent through it."""

from __future__ import annotations

import asyncio
import json
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import Session

from app.core.public_api import core_api
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.modules.rentals._requests import close_and_delete_async
from app.modules.rentals.models import RentalRequest
from app.modules.rentals.tests.conftest import booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'
PAGE = '/public/rentals/catalogue'
OWN = '/public/rentals/request'
MODEL = 'Projektor 4K'
ROW = f'm:{MODEL}'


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


def _day(ahead: int) -> date:
    return datetime.now(UTC).date() + timedelta(days=ahead)


def _noon(day: date) -> datetime:
    return datetime.combine(day, time(12), UTC)


def _token_of(url: str) -> str:
    return url.partition('#')[2]


def _as(token: str) -> dict[str, str]:
    return {'X-Public-Link': token}


def _put(client: TestClient, auth: dict[str, str], path: str, body: dict) -> Any:
    answer = client.put(f'{RENTALS}{path}', headers=auth, json=body)
    assert answer.status_code == 200, answer.text
    return answer.json()


@pytest.fixture
def shop(client: TestClient, rental_auth: dict[str, str], projectors, screen) -> str:
    """A priced page showing the projectors and not the screen; its link's token."""
    _put(
        client,
        rental_auth,
        '/price-rules',
        {'model': MODEL, 'day': '100.00', 'extra_day': '60.00', 'deposit_amount': '50'},
    )
    _put(
        client,
        rental_auth,
        '/catalogue/things',
        {'keys': [ROW], 'shown': True, 'description': 'For meetings.'},
    )
    made = client.post(f'{RENTALS}/catalogue/public-link', headers=rental_auth)
    assert made.status_code == 200, made.text
    return _token_of(made.json()['url'])


def _page(client: TestClient, token: str) -> dict:
    answer = client.get(PAGE, headers=_as(token))
    assert answer.status_code == 200, answer.text
    return answer.json()


def _thing(client: TestClient, token: str) -> str:
    return _page(client, token)['things'][0]['id']


def _request_body(thing: str, quantity: int = 1, **changes: Any) -> dict:
    body = {
        'submission_id': str(uuid4()),
        'lines': [{'thing_id': thing, 'quantity': quantity}],
        'start_date': _day(10).isoformat(),
        'end_date': _day(13).isoformat(),
        'name': 'Anna Kowalska',
        'phone': '+48 600 100 200',
        'email': 'anna@example.com',
    }
    body.update(changes)
    return body


def _send(client: TestClient, token: str, body: dict) -> str:
    answer = client.post(f'{PAGE}/requests', headers=_as(token), json=body)
    assert answer.status_code == 200, answer.text
    return answer.json()['token']


def _waiting(client: TestClient, auth: dict[str, str]) -> list[dict]:
    answer = client.get(f'{RENTALS}/requests', headers=auth)
    assert answer.status_code == 200, answer.text
    return answer.json()['items']


def _book(
    client: TestClient, auth: dict[str, str], first: int, last: int, **more: Any
) -> Any:
    payload = booking_payload(
        model=MODEL,
        quantity=more.pop('quantity', 1),
        starts_at=_noon(_day(first)),
        ends_at=_noon(_day(last)),
    )
    return client.post(f'{RENTALS}/bookings', headers=auth, json=payload | more)


def _code(answer: Any) -> str:
    return json.dumps(answer.json())


class TestThePage:
    def test_it_shows_the_chosen_things_and_nothing_about_who_has_them(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        booked = _book(client, rental_auth, 0, 2)
        assert booked.status_code == 201, booked.text

        page = _page(client, shop)

        (thing,) = page['things']
        assert thing['name'] == MODEL
        assert (thing['units'], thing['free_today']) == (3, 2)
        assert thing['price_from'] == '100.00'
        shown = (
            json.dumps(page)
            + client.get(
                f'{PAGE}/things/{thing["id"]}',
                headers=_as(shop),
                params={'month': _day(0).isoformat()},
            ).text
        )
        for private in ('PRJ-1', 'Wiśniewski', 'Projektor 4K #', 'Ekran'):
            assert private not in shown

    @pytest.mark.parametrize(
        ('rule', 'one_day'),
        [
            ({'day': '70.00', 'extra_day': '45.50'}, '70.00'),
            ({'day': '70.00', 'week': '60.00'}, '60.00'),
            ({'hour': '2.00'}, '48.00'),
            ({'deposit_amount': '50'}, None),
        ],
    )
    def test_the_from_price_is_what_one_day_costs(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        shop: str,
        rule: dict[str, str],
        one_day: str | None,
    ) -> None:
        _put(client, rental_auth, '/price-rules', {'model': MODEL, **rule})
        thing = _thing(client, shop)
        body = _request_body(thing, end_date=_day(10).isoformat())

        estimate = client.post(f'{PAGE}/estimate', headers=_as(shop), json=body).json()
        listed = client.get(f'{RENTALS}/catalogue/things', headers=rental_auth).json()

        assert estimate['lines'][0]['amount'] == one_day
        assert _page(client, shop)['things'][0]['price_from'] == one_day
        row = next(row for row in listed['things'] if row['key'] == ROW)
        assert row['price_from'] == one_day

    def test_a_lent_out_thing_says_when_it_is_back_and_crosses_its_days(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        assert _book(client, rental_auth, 0, 2, quantity=3).status_code == 201

        (thing,) = _page(client, shop)['things']
        detail = client.get(
            f'{PAGE}/things/{thing["id"]}',
            headers=_as(shop),
            params={'month': _day(1).isoformat()},
        ).json()

        assert thing['free_today'] == 0
        assert thing['back_on'] == _day(3).isoformat()
        assert _day(1).isoformat() in detail['taken']
        assert _day(3).isoformat() not in detail['taken']
        assert detail['description'] == 'For meetings.'
        assert detail['prices']['day'] == '100.00'

    def test_hidden_prices_leave_no_sum_behind(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        _put(client, rental_auth, '/catalogue/settings', {'show_prices': False})
        thing = _thing(client, shop)

        estimate = client.post(
            f'{PAGE}/estimate', headers=_as(shop), json=_request_body(thing)
        ).json()
        token = _send(client, shop, _request_body(thing))
        own = client.get(OWN, headers=_as(token)).json()
        detail = client.get(
            f'{PAGE}/things/{thing}',
            headers=_as(shop),
            params={'month': _day(0).isoformat()},
        ).json()

        assert _page(client, shop)['things'][0]['price_from'] is None
        assert detail['prices'] is None
        assert (estimate['total'], estimate['deposit']) == (None, None)
        assert estimate['lines'][0]['amount'] is None
        assert (own['total'], own['deposit']) == (None, None)
        # The organization still sees what the request comes to.
        assert _waiting(client, rental_auth)[0]['total'] == '220.00'

    def test_its_settings_are_changed_only_by_who_manages_rentals(
        self, client: TestClient, rental_org: Organization, shop: str, h
    ) -> None:
        clerk = h.create_user(rental_org, email='clerk@example.com', role='user')
        h.grant_permissions(clerk, ['rentals:read', 'rentals:write'])
        keeper = h.create_user(rental_org, email='keeper@example.com', role='user')
        h.grant_permissions(keeper, ['rentals:read', 'rentals:write', 'rentals:manage'])
        manager = h.create_user(rental_org, email='m@example.com', role='manager')
        path = f'{RENTALS}/catalogue/settings'
        body = {'show_prices': False}

        refused = client.put(path, headers=h.get_auth_headers(clerk), json=body)
        read = client.get(path, headers=h.get_auth_headers(clerk))

        assert refused.status_code == 403, refused.text
        assert read.json()['show_prices'] is True
        for allowed in (keeper, manager):
            _put(client, h.get_auth_headers(allowed), '/catalogue/settings', body)

    def test_only_its_own_link_opens_it(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        shop: str,
        outbox: list[dict[str, Any]],
    ) -> None:
        own = _send(client, shop, _request_body(_thing(client, shop)))

        assert client.get(PAGE, headers=_as(own)).status_code == 404
        assert client.get(OWN, headers=_as(shop)).status_code == 404
        assert client.get(
            '/public/rentals/agreement', headers=_as(shop)
        ).status_code == (404)
        off = client.delete(f'{RENTALS}/catalogue/public-link', headers=rental_auth)
        assert off.status_code == 200, off.text
        assert client.get(PAGE, headers=_as(shop)).status_code == 404
        # A request already sent keeps its page.
        assert client.get(OWN, headers=_as(own)).status_code == 200


class TestSendingARequest:
    def test_the_estimate_is_the_bookings_own_and_no_unit_is_held(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        thing = _thing(client, shop)

        _send(client, shop, _request_body(thing, quantity=3))

        (request,) = _waiting(client, rental_auth)
        booked = _book(client, rental_auth, 10, 13, quantity=3)
        assert booked.status_code == 201, booked.text
        assert request['total'] == booked.json()['charges']['total'] == '660.00'
        assert request['deposit'] == booked.json()['charges']['deposit']['expected']

    def test_says_the_total_leaves_out_what_has_no_price(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        _put(
            client,
            rental_auth,
            '/catalogue/things',
            {
                'keys': [
                    row['key']
                    for row in client.get(
                        f'{RENTALS}/catalogue/things', headers=rental_auth
                    ).json()['things']
                ],
                'shown': True,
            },
        )
        things = _page(client, shop)['things']
        priced, bare = sorted(things, key=lambda thing: not thing['priced'])
        both = _request_body(priced['id'])
        both['lines'].append({'thing_id': bare['id'], 'quantity': 1})

        alone = client.post(
            f'{PAGE}/estimate', headers=_as(shop), json=_request_body(priced['id'])
        ).json()
        estimate = client.post(f'{PAGE}/estimate', headers=_as(shop), json=both).json()
        own = client.get(OWN, headers=_as(_send(client, shop, both))).json()

        assert (alone['partly_priced'], estimate['partly_priced']) == (False, True)
        assert estimate['total'] == alone['total']
        assert own['partly_priced'] is True

    def test_a_repeated_send_makes_one_request(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        body = _request_body(_thing(client, shop))

        first = _send(client, shop, body)
        again = _send(client, shop, body)
        reloaded = client.post(
            f'{PAGE}/requests',
            headers=_as(shop),
            json=body | {'submission_id': str(uuid4())},
        )

        assert first == again
        assert reloaded.status_code == 400, reloaded.text
        assert len(_waiting(client, rental_auth)) == 1

    def test_one_contact_cannot_queue_without_end(
        self, client: TestClient, shop: str
    ) -> None:
        thing = _thing(client, shop)
        for week in range(3):
            _send(
                client,
                shop,
                _request_body(
                    thing,
                    start_date=_day(20 + 7 * week).isoformat(),
                    end_date=_day(21 + 7 * week).isoformat(),
                ),
            )

        # Another spelling of the same number, and no e-mail to tell them by.
        fourth = client.post(
            f'{PAGE}/requests',
            headers=_as(shop),
            json=_request_body(thing, phone='600 100 200', email=None),
        )

        assert fourth.status_code == 400, fourth.text

    @pytest.mark.parametrize(
        'changes',
        [
            {'name': '  '},
            {'company': True},
            {'phone': 'call me'},
            {'email': 'anna'},
            {'delivery': True, 'delivery_address': 'Szkolna 1'},
            {'start_date': '2001-01-01', 'end_date': '2001-01-02'},
        ],
    )
    def test_what_cannot_be_answered_is_refused(
        self, client: TestClient, shop: str, changes: dict
    ) -> None:
        answer = client.post(
            f'{PAGE}/requests',
            headers=_as(shop),
            json=_request_body(_thing(client, shop), **changes),
        )

        assert answer.status_code in (400, 422), answer.text
        assert 'RENTAL_' in _code(answer)

    def test_more_than_is_free_is_refused(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        assert _book(client, rental_auth, 11, 12, quantity=2).status_code == 201

        answer = client.post(
            f'{PAGE}/requests',
            headers=_as(shop),
            json=_request_body(_thing(client, shop), quantity=2),
        )

        assert answer.status_code == 400, answer.text
        assert MODEL in _code(answer)


class TestAnswering:
    def test_two_requests_for_the_same_days_are_shown_as_a_clash(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        thing = _thing(client, shop)
        _send(client, shop, _request_body(thing, quantity=2))
        _send(
            client,
            shop,
            _request_body(
                thing,
                quantity=2,
                phone='700 800 900',
                email=None,
                start_date=_day(12).isoformat(),
                end_date=_day(15).isoformat(),
            ),
        )

        first, second = _waiting(client, rental_auth)

        (clash,) = first['clashes']
        assert (clash['requests'], clash['asked'], clash['free']) == (2, 4, 3)
        assert (clash['start_date'], clash['end_date']) == (
            _day(12).isoformat(),
            _day(13).isoformat(),
        )
        assert second['clashes']

    def test_a_clash_names_only_days_that_are_asked_for_too_often(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        thing = _thing(client, shop)

        def ask(phone: str, first: int, last: int, quantity: int) -> None:
            _send(
                client,
                shop,
                _request_body(
                    thing,
                    quantity=quantity,
                    phone=phone,
                    email=None,
                    start_date=_day(first).isoformat(),
                    end_date=_day(last).isoformat(),
                ),
            )

        # Three of the thing: the long request meets each other one, never two at once.
        ask('600 000 001', 10, 20, 1)
        ask('600 000 002', 10, 12, 2)
        ask('600 000 003', 14, 16, 2)

        assert [row['clashes'] for row in _waiting(client, rental_auth)] == [[], [], []]

        ask('600 000 004', 16, 18, 1)

        by_phone = {row['phone']: row for row in _waiting(client, rental_auth)}
        clear = by_phone.pop('600 000 002')
        assert clear['clashes'] == []
        for row in by_phone.values():
            (clash,) = row['clashes']
            assert (clash['requests'], clash['asked'], clash['free']) == (3, 4, 3)
            assert clash['start_date'] == clash['end_date'] == _day(16).isoformat()

    def test_a_clash_counts_what_is_free_day_by_day(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        thing = _thing(client, shop)
        for phone in ('600 000 001', '600 000 002'):
            _send(
                client,
                shop,
                _request_body(
                    thing,
                    phone=phone,
                    email=None,
                    start_date=_day(10).isoformat(),
                    end_date=_day(16).isoformat(),
                ),
            )
        assert _book(client, rental_auth, 12, 13, quantity=2).status_code == 201

        for row in _waiting(client, rental_auth):
            (clash,) = row['clashes']
            assert (clash['requests'], clash['asked'], clash['free']) == (2, 2, 1)
            assert (clash['start_date'], clash['end_date']) == (
                _day(12).isoformat(),
                _day(13).isoformat(),
            )

    def test_a_request_no_booking_fits_any_more_says_so(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        shop: str,
        projectors: list[Item],
    ) -> None:
        """Two are free on every day, but none for all of them."""
        _send(client, shop, _request_body(_thing(client, shop), quantity=2))
        for unit, ahead in zip(projectors, (10, 11, 13), strict=True):
            booked = client.post(
                f'{RENTALS}/bookings',
                headers=rental_auth,
                json=booking_payload(
                    item_id=unit.id,
                    starts_at=_noon(_day(ahead)),
                    ends_at=_noon(_day(ahead)) + timedelta(hours=2),
                ),
            )
            assert booked.status_code == 201, booked.text

        ((clash,),) = [row['clashes'] for row in _waiting(client, rental_auth)]

        assert (clash['requests'], clash['asked'], clash['free']) == (1, 2, 0)
        assert (clash['start_date'], clash['end_date']) == (
            _day(10).isoformat(),
            _day(13).isoformat(),
        )

    def test_a_saved_booking_accepts_the_request_and_says_so(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        shop: str,
        borrower: Partner,
        outbox: list[dict[str, Any]],
    ) -> None:
        token = _send(
            client,
            shop,
            _request_body(_thing(client, shop), email='SZKOLA@example.com'),
        )
        (request,) = _waiting(client, rental_auth)
        detail = client.get(
            f'{RENTALS}/requests/{request["id"]}', headers=rental_auth
        ).json()
        assert detail['client_id'] == str(borrower.id)
        assert detail['lines'][0]['model'] == MODEL

        refused = _book(
            client, rental_auth, 10, 13, quantity=4, request_id=request['id']
        )
        assert refused.status_code == 409, refused.text
        assert len(_waiting(client, rental_auth)) == 1

        booked = _book(client, rental_auth, 10, 14, request_id=request['id'])
        assert booked.status_code == 201, booked.text

        assert _waiting(client, rental_auth) == []
        own = client.get(OWN, headers=_as(token)).json()
        assert own['status'] == 'ACCEPTED'
        assert own['end_date'] == _day(14).isoformat()
        assert own['total'] == booked.json()['charges']['total']
        assert [mail['to'] for mail in outbox] == ['SZKOLA@example.com']
        assert token in outbox[0]['body']
        twice = _book(client, rental_auth, 20, 21, request_id=request['id'])
        assert twice.status_code == 400, twice.text

    @pytest.mark.parametrize(
        ('given', 'shown'),
        [('SZKOLA@example.com', 'szkola@example.com'), (None, None)],
    )
    def test_the_page_names_only_the_address_the_customer_gave(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        shop: str,
        outbox: list[dict[str, Any]],
        given: str | None,
        shown: str | None,
    ) -> None:
        token = _send(client, shop, _request_body(_thing(client, shop), email=given))
        (request,) = _waiting(client, rental_auth)
        assert client.get(OWN, headers=_as(token)).json()['answer_to'] == given
        booked = _book(
            client,
            rental_auth,
            10,
            13,
            request_id=request['id'],
            borrower_email='szkola@example.com',
        )
        assert booked.status_code == 201, booked.text
        before = client.get(OWN, headers=_as(token)).json()

        sent = client.post(
            f'{RENTALS}/bookings/{booked.json()["id"]}/agreement/link',
            headers=rental_auth,
        )

        assert sent.status_code == 200, sent.text
        assert outbox[-1]['to'] == 'szkola@example.com'
        after = client.get(OWN, headers=_as(token)).json()
        assert before['agreement_sent_to'] is None
        assert after['agreement_sent_to'] == shown

    def test_the_page_promises_no_e_mail_that_cannot_be_sent(
        self, client: TestClient, shop: str, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        async def _cannot(db: object, organization_id: object) -> bool:
            return False

        monkeypatch.setattr(core_api.email, 'can_send_async', _cannot)

        token = _send(client, shop, _request_body(_thing(client, shop)))

        assert client.get(OWN, headers=_as(token)).json()['answer_to'] is None

    def test_a_declined_request_gives_a_message_to_pass_on(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        token = _send(client, shop, _request_body(_thing(client, shop), email=None))
        (request,) = _waiting(client, rental_auth)

        answer = client.post(
            f'{RENTALS}/requests/{request["id"]}/decline', headers=rental_auth
        )

        assert answer.status_code == 200, answer.text
        assert answer.json()['emailed'] is False
        assert token in answer.json()['message']
        assert answer.json()['phone'] == '+48 600 100 200'
        assert client.get(OWN, headers=_as(token)).json()['status'] == 'DECLINED'
        late = client.post(f'{OWN}/withdraw', headers=_as(token))
        assert late.status_code == 400, late.text

    def test_withdrawing_forgets_who_asked(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        shop: str,
        db_session: Session,
    ) -> None:
        token = _send(client, shop, _request_body(_thing(client, shop), note='x'))

        answer = client.post(f'{OWN}/withdraw', headers=_as(token))

        assert answer.status_code == 200, answer.text
        assert answer.json()['status'] == 'WITHDRAWN'
        kept = db_session.scalars(select(RentalRequest)).one()
        assert (kept.name, kept.phone, kept.email, kept.note) == (None,) * 4
        journal = client.get('/api/v1/audit-logs', headers=rental_auth)
        assert 'Kowalska' not in journal.text

    def test_deleting_removes_the_request_and_its_page(
        self, client: TestClient, rental_auth: dict[str, str], shop: str
    ) -> None:
        token = _send(client, shop, _request_body(_thing(client, shop)))
        (request,) = _waiting(client, rental_auth)

        gone = client.delete(f'{RENTALS}/requests/{request["id"]}', headers=rental_auth)

        assert gone.status_code == 204, gone.text
        assert client.get(OWN, headers=_as(token)).status_code == 404

    def test_another_organization_reaches_none_of_it(
        self, client: TestClient, rental_auth: dict[str, str], shop: str, h
    ) -> None:
        _send(client, shop, _request_body(_thing(client, shop)))
        (request,) = _waiting(client, rental_auth)
        other: Organization = h.create_org(
            'Another shop',
            ['core', 'items', 'locations', 'categories', 'equipment', 'rentals'],
        )
        stranger = h.get_auth_headers(h.create_user(other, email='o@example.com'))
        path = f'{RENTALS}/requests/{request["id"]}'

        assert _waiting(client, stranger) == []
        assert client.get(path, headers=stranger).status_code == 404
        assert client.delete(path, headers=stranger).status_code == 404
        assert client.post(f'{path}/decline', headers=stranger).status_code == 404
        theirs = client.get(f'{RENTALS}/catalogue/things', headers=stranger)
        assert theirs.json()['things'] == []


def _pass(engine: Any, now: datetime | None = None) -> None:
    """One scheduled clean-up, committed as the job commits it."""

    async def run() -> None:
        factory = async_sessionmaker(
            engine, class_=AsyncSession, expire_on_commit=False
        )
        async with factory() as db:
            await close_and_delete_async(db, now)
            await db.commit()

    asyncio.run(run())


class TestTheCleanUp:
    def test_closed_requests_are_deleted_after_thirty_days(
        self,
        client: TestClient,
        shop: str,
        db_session: Session,
        async_engine_fixture,
    ) -> None:
        thing = _thing(client, shop)
        waiting = _send(client, shop, _request_body(thing))
        closed = _send(
            client, shop, _request_body(thing, phone='700 800 900', email=None)
        )
        assert client.post(f'{OWN}/withdraw', headers=_as(closed)).status_code == 200
        now = datetime.now(UTC)

        def _count() -> int:
            return len(db_session.scalars(select(RentalRequest.id)).all())

        _pass(async_engine_fixture, now + timedelta(days=29))
        assert _count() == 2

        _pass(async_engine_fixture, now + timedelta(days=31))
        assert _count() == 1
        assert client.get(OWN, headers=_as(closed)).status_code == 404
        assert client.get(OWN, headers=_as(waiting)).json()['status'] == 'WAITING'

    def test_an_unanswered_request_expires_after_its_pick_up_day(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        shop: str,
        db_session: Session,
        async_engine_fixture,
    ) -> None:
        _send(client, shop, _request_body(_thing(client, shop)))
        (request,) = _waiting(client, rental_auth)
        row = db_session.get(RentalRequest, UUID(request['id']))
        assert row is not None
        row.start_date = _day(-1)
        db_session.commit()

        _pass(async_engine_fixture)

        assert _waiting(client, rental_auth) == []
        closed = client.get(
            f'{RENTALS}/requests', headers=rental_auth, params={'closed': True}
        ).json()['items']
        assert [item['status'] for item in closed] == ['EXPIRED']
