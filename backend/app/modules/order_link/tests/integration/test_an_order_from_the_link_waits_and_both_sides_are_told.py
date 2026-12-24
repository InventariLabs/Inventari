"""What sending writes, what it reserves, who is told and what never leaks."""

from __future__ import annotations

import logging
import re
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
import time_machine
from fastapi.testclient import TestClient

from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper
from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.notification import Notification
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.order_link.models import OrderLink
from app.modules.order_link.tests.conftest import API, PUBLIC, issue
from app.modules.sales.models import SalesOrder

from ._page import bearer, code_of, earliest, read, send, sent, wanted

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

SALES = '/api/v1/sales'


def _order(h: ModuleTestHelper, order_id: str) -> SalesOrder:
    h.db.expire_all()
    order = h.db.get(SalesOrder, order_id)
    assert order is not None
    return order


class TestWhatIsWritten:
    def test_the_order_waits_and_holds_nothing_until_it_is_confirmed(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        stocked: Item,
        token: str,
    ) -> None:
        order_id = sent(client, token, (syrup, '4'))['order_id']

        order = _order(h, order_id)
        assert (order.status, order.origin) == ('AWAITING', 'link')
        assert order.documents == []
        assert [line.quantity_reserved for line in order.lines] == [Decimal('0')]

    def test_one_key_sent_twice_writes_one_order(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        sales_org: Organization,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        key = uuid4().hex
        first = send(client, token, (syrup, '1'), key=key).json()
        second = send(client, token, (syrup, '1'), key=key).json()

        assert first == second
        count = (
            h.db.query(SalesOrder)
            .filter(SalesOrder.organization_id == sales_org.id)
            .count()
        )
        assert count == 1

    def test_a_key_resent_with_changed_contents_is_refused(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        sales_org: Organization,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        key = uuid4().hex
        body: dict[str, Any] = {
            'key': key,
            'wanted_date': earliest(client, token).isoformat(),
            'customer_reference': 'PO-1',
            'note': 'First',
            'lines': wanted((syrup, '1')),
        }
        first = client.post(f'{PUBLIC}/orders', headers=bearer(token), json=body)
        assert first.status_code == 201, first.text

        changed = [
            {**body, 'lines': wanted((syrup, '2'))},
            {**body, 'note': 'Second'},
            {**body, 'customer_reference': 'PO-2'},
            {
                **body,
                'wanted_date': (
                    earliest(client, token) + timedelta(days=1)
                ).isoformat(),
            },
        ]
        for attempt in changed:
            refused = client.post(
                f'{PUBLIC}/orders', headers=bearer(token), json=attempt
            )
            assert refused.status_code == 409, refused.text
            assert code_of(refused) == 'ORDER_LINK_ORDER_CHANGED'

        h.db.expire_all()
        orders = (
            h.db.query(SalesOrder)
            .filter(SalesOrder.organization_id == sales_org.id)
            .all()
        )
        assert len(orders) == 1
        assert (orders[0].customer_reference, orders[0].note) == ('PO-1', 'First')

    def test_the_partner_tab_names_the_last_order_of_the_link_it_shows(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        sent(client, token, (syrup, '2'))
        fresh = issue(client, headers, customer)
        shown = client.get(
            f'{API}/partners/{customer.id}/link', headers=headers
        ).json()['link']
        assert (shown['last_used_at'], shown['last_order_number']) == (None, None)

        second = sent(client, fresh, (syrup, '1'))
        shown = client.get(
            f'{API}/partners/{customer.id}/link', headers=headers
        ).json()['link']
        assert shown['last_used_at'] is not None
        assert shown['last_order_number'] == second['number']

    def test_an_amount_says_its_currency_to_both_sides(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        sent(client, token, (syrup, '2'))
        partner_id = h.db.query(OrderLink).one().partner_id
        tab = client.get(f'{API}/partners/{partner_id}/link', headers=headers).json()

        assert read(client, token)['content']['orders'][0]['currency'] == 'EUR'
        assert tab['orders'][0]['currency'] == 'EUR'

    def test_a_customer_may_send_any_number_of_orders(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        sales_org: Organization,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        for _ in range(21):
            sent(client, token, (syrup, '1'))

        h.db.expire_all()
        assert (
            h.db.query(SalesOrder)
            .filter(SalesOrder.organization_id == sales_org.id)
            .count()
            == 21
        )

    def test_a_price_cannot_be_sent_in_and_the_total_is_the_confirmations(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        listed = client.post(
            f'{SALES}/price-lists', headers=headers, json={'name': 'Cafés'}
        ).json()
        for minimum, price in (('1', '10.00'), ('12', '8.35')):
            client.post(
                f'{SALES}/price-lists/{listed["id"]}/rows',
                headers=headers,
                json={
                    'product_template_id': str(syrup.id),
                    'min_quantity': minimum,
                    'price': price,
                },
            )
        partner_id = h.db.query(OrderLink).one().partner_id
        client.put(
            f'{SALES}/partners/{partner_id}/terms',
            headers=headers,
            json={'price_list_id': listed['id']},
        )
        smuggled = client.post(
            f'{PUBLIC}/orders',
            headers=bearer(token),
            json={
                'key': uuid4().hex,
                'wanted_date': earliest(client, token).isoformat(),
                'lines': [{**wanted((syrup, '13'))[0], 'unit_price': '0.01'}],
            },
        )
        assert smuggled.status_code == 422

        shown = client.post(
            f'{PUBLIC}/basket',
            headers=bearer(token),
            json={'lines': wanted((syrup, '13'))},
        ).json()
        order_id = sent(client, token, (syrup, '13'))['order_id']
        confirmed = client.post(
            f'{SALES}/orders/{order_id}/confirm', headers=headers, json={}
        )
        assert confirmed.status_code == 200, confirmed.text

        assert shown['lines'][0]['unit_price'] == '8.35'
        assert _order(h, order_id).lines[0].unit_price == Decimal('8.35')
        page = read(client, token)['content']['orders'][0]
        assert page['total_gross'] == shown['total_gross']


class TestTheWantedDay:
    def test_an_order_after_the_cutoff_is_refused_with_the_new_earliest_day(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        sales_org.timezone = 'Europe/Warsaw'
        h.db.commit()
        saved = client.put(
            f'{API}/settings',
            headers=headers,
            json={'lead_days': 2, 'cutoff_hour': 12, 'delivery_days': [0, 1, 2, 3, 4]},
        )
        assert saved.status_code == 200, saved.text

        # Saturday 28 November 2026: 11:59 in Warsaw is 10:59 UTC.
        with time_machine.travel(
            datetime(2026, 11, 28, 10, 59, tzinfo=UTC), tick=False
        ):
            shown = earliest(client, token)
        with time_machine.travel(datetime(2026, 11, 28, 11, 5, tzinfo=UTC), tick=False):
            late = send(client, token, (syrup, '1'), wanted_date=shown.isoformat())
            weekend = send(client, token, (syrup, '1'), wanted_date='2026-12-05')
            taken = send(client, token, (syrup, '1'), wanted_date='2026-12-01')

        assert shown == date(2026, 11, 30)
        assert code_of(late) == 'ORDER_LINK_DAY_PASSED'
        assert late.json()['detail']['earliest_day'] == '2026-12-01'
        assert code_of(weekend) == 'ORDER_LINK_DAY_PASSED'
        assert taken.status_code == 201, taken.text

    def test_a_confirmed_order_cannot_be_withdrawn(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        order_id = sent(client, token, (syrup, '1'))['order_id']
        client.post(f'{SALES}/orders/{order_id}/confirm', headers=headers, json={})

        refused = client.post(
            f'{PUBLIC}/orders/{order_id}/withdraw', headers=bearer(token)
        )

        assert code_of(refused) == 'ORDER_LINK_ORDER_CONFIRMED'
        assert read(client, token)['content']['orders'][0]['state'] == 'confirmed'

    def test_a_waiting_order_is_withdrawn(
        self, client: TestClient, syrup: ProductTemplate, token: str
    ) -> None:
        order_id = sent(client, token, (syrup, '1'))['order_id']

        answer = client.post(
            f'{PUBLIC}/orders/{order_id}/withdraw', headers=bearer(token)
        )

        assert answer.status_code == 200, answer.text
        content = read(client, token)['content']
        assert (content['orders'][0]['state'], content['waiting']) == ('withdrawn', 0)

    def test_a_refused_order_shows_as_refused_with_its_reason(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        order_id = sent(client, token, (syrup, '1'))['order_id']

        refused = client.post(
            f'{SALES}/orders/{order_id}/refuse',
            headers=headers,
            json={'reason': 'Out of season'},
        )

        assert refused.status_code == 200, refused.text
        order = read(client, token)['content']['orders'][0]
        assert (order['state'], order['reason']) == ('refused', 'Out of season')


class TestThePageKnowsWhetherAMailCanGoOut:
    def test_with_an_address_and_working_mail_the_page_promises_it(
        self, client: TestClient, token: str
    ) -> None:
        assert read(client, token)['content']['can_email'] is True

    def test_without_an_address_no_promise_and_no_receipt(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        customer: Partner,
        syrup: ProductTemplate,
        token: str,
        outbox: list[dict[str, Any]],
    ) -> None:
        customer.email = None
        h.db.commit()

        assert read(client, token)['content']['can_email'] is False
        answer = send(client, token, (syrup, '1'))

        assert answer.status_code == 201, answer.text
        assert answer.json()['receipt_mailed'] is False
        assert outbox == []

    def test_without_working_mail_no_promise_even_with_an_address(
        self,
        client: TestClient,
        syrup: ProductTemplate,
        token: str,
        outbox: list[dict[str, Any]],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        async def _cannot_send(db: object, organization_id: object) -> bool:
            return False

        monkeypatch.setattr(core_api.email, 'can_send_async', _cannot_send)

        assert read(client, token)['content']['can_email'] is False
        answer = send(client, token, (syrup, '1'))

        assert answer.status_code == 201, answer.text
        assert answer.json()['receipt_mailed'] is False
        assert outbox == []


class TestAWaitingLinkOrderStaysWithItsCustomer:
    def test_a_waiting_link_order_cannot_move_to_another_customer(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        sent_order = send(
            client,
            token,
            (syrup, '2'),
            note='Secret note',
            customer_reference='CAFE-7',
        )
        assert sent_order.status_code == 201, sent_order.text
        order_id = sent_order.json()['order_id']
        other = h.create_partner(
            sales_org,
            sales_user,
            name='Other Café',
            type='CUSTOMER',
            email='other@example.com',
        )
        other_token = issue(client, headers, other)
        listed = client.get(f'{SALES}/orders/{order_id}', headers=headers)
        assert listed.status_code == 200, listed.text

        moved = client.patch(
            f'{SALES}/orders/{order_id}',
            headers=headers,
            json={'version': listed.json()['version'], 'partner_id': str(other.id)},
        )

        assert moved.status_code == 400, moved.text
        assert code_of(moved) == 'SALES_LINK_ORDER_CANNOT_MOVE'
        after = client.get(f'{SALES}/orders/{order_id}', headers=headers).json()
        assert after['partner_id'] == str(customer.id)
        assert read(client, other_token)['content']['orders'] == []
        refused = client.post(
            f'{PUBLIC}/orders/{order_id}/withdraw', headers=bearer(other_token)
        )
        assert refused.status_code == 404
        shown = read(client, token)['content']['orders'][0]
        assert (shown['note'], shown['customer_reference']) == (
            'Secret note',
            'CAFE-7',
        )


class TestAPrivateCustomer:
    def test_the_page_says_whether_the_customer_is_a_private_person(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        customer: Partner,
        token: str,
    ) -> None:
        assert read(client, token)['content']['is_consumer'] is False
        customer.is_consumer = True
        h.db.commit()

        assert read(client, token)['content']['is_consumer'] is True

    @pytest.mark.parametrize(
        ('tax_handling', 'label'),
        [('NONE', 'Total'), ('PER_LINE_RATE', 'Total with tax')],
    )
    def test_a_mail_names_tax_only_where_tax_is_charged(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        token: str,
        outbox: list[dict[str, Any]],
        tax_handling: str,
        label: str,
    ) -> None:
        profile = client.put(
            '/api/v1/warehouse/profile',
            headers=headers,
            json={'tax_handling': tax_handling},
        )
        assert profile.status_code == 200, profile.text
        rate = client.post(
            '/api/v1/warehouse/tax-rates',
            headers=headers,
            json={'name': 'Reduced', 'rate': '5.00'},
        )
        assert rate.status_code == 201, rate.text
        named = client.put(
            f'/api/v1/warehouse/tax-rates/products/{syrup.id}',
            headers=headers,
            json={'tax_rate_id': rate.json()['id']},
        )
        assert named.status_code == 200, named.text
        outbox.clear()

        answer = send(client, token, (syrup, '2'))

        assert answer.status_code == 201, answer.text
        [received] = outbox
        assert f'<p>{label}: ' in received['html_content']


class TestBothSidesAreTold:
    def test_the_seller_reads_it_in_the_work_view_the_tray_and_their_own_language(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_user: User,
        syrup: ProductTemplate,
        token: str,
        outbox: list[dict[str, Any]],
    ) -> None:
        saved = client.put(
            f'{API}/settings',
            headers={**headers, 'Accept-Language': 'pl'},
            json={'seller_email': 'orders@example.com'},
        )
        assert saved.status_code == 200, saved.text

        order = send(client, token, (syrup, '3'), lang='de').json()

        by_address = {mail['to_email']: mail for mail in outbox}
        seller = by_address['orders@example.com']
        assert seller['subject'] == f'Nowe zamówienie {order["number"]} od: Café Aroma'
        received = by_address['cafe@example.com']
        assert received['subject'].startswith('Ihre Bestellung')
        assert token in received['html_content']

        notice = (
            h.db.query(Notification).filter(Notification.user_id == sales_user.id).one()
        )
        assert notice.link == f'/sales/orders/{order["order_id"]}'
        todo = client.get(
            '/api/v1/warehouse/todo',
            headers=headers,
            params={'date_to': date.today().isoformat()},
        )
        assert todo.status_code == 200, todo.text
        assert [
            item['kind']
            for item in todo.json()['work_items']['items']
            if item['source_id'] == order['order_id']
        ] == ['sales_confirm']
        history = client.get(
            f'{SALES}/orders/{order["order_id"]}', headers=headers
        ).json()['history']
        assert [entry['kind'] for entry in history] == [
            'receipt_mailed',
            'team_notified',
        ]

    def test_an_amount_in_a_mail_is_written_as_its_reader_writes_it(
        self,
        client: TestClient,
        syrup: ProductTemplate,
        token: str,
        outbox: list[dict[str, Any]],
    ) -> None:
        outbox.clear()
        send(client, token, (syrup, '2.5'), lang='de')

        [received] = outbox
        assert '2,5 × ' in received['html_content']
        assert re.search(r'Summe: \d+,\d\d\xa0€', received['html_content'])

    def test_both_mails_name_the_unit_in_their_language(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        token: str,
        outbox: list[dict[str, Any]],
    ) -> None:
        saved = client.put(
            f'{API}/settings',
            headers={**headers, 'Accept-Language': 'pl'},
            json={'seller_email': 'orders@example.com'},
        )
        assert saved.status_code == 200, saved.text
        syrup.uom_id = h.get_uom('pcs').id
        h.db.commit()
        outbox.clear()

        answer = send(client, token, (syrup, '2.5'), lang='pl')
        assert answer.status_code == 201, answer.text

        by_address = {mail['to_email']: mail for mail in outbox}
        for address in ('cafe@example.com', 'orders@example.com'):
            content = by_address[address]['html_content']
            assert '2,5 szt. × Raspberry syrup' in content
            assert 'pcs' not in content

    def test_the_confirmation_ends_with_the_customers_link(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        token: str,
        outbox: list[dict[str, Any]],
    ) -> None:
        order_id = sent(client, token, (syrup, '1'))['order_id']
        outbox.clear()

        client.post(f'{SALES}/orders/{order_id}/confirm', headers=headers, json={})

        [confirmation] = outbox
        assert f'/public/order#{token}' in confirmation['html_content']

    def test_the_confirmation_speaks_the_language_the_customer_ordered_in(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        token: str,
        outbox: list[dict[str, Any]],
    ) -> None:
        order_id = send(client, token, (syrup, '1'), lang='pl').json()['order_id']
        outbox.clear()

        confirmed = client.post(
            f'{SALES}/orders/{order_id}/confirm', headers=headers, json={}
        )
        assert confirmed.status_code == 200, confirmed.text

        [confirmation] = outbox
        assert confirmation['subject'].startswith('Potwierdzenie zamówienia')
        assert 'Twoja strona zamówień' in confirmation['html_content']
        assert 'Your order page' not in confirmation['html_content']

    def test_the_refusal_speaks_the_language_the_customer_ordered_in(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        token: str,
        outbox: list[dict[str, Any]],
    ) -> None:
        order_id = send(client, token, (syrup, '1'), lang='pl').json()['order_id']
        outbox.clear()

        refused = client.post(
            f'{SALES}/orders/{order_id}/refuse',
            headers=headers,
            json={'reason': 'Brak towaru'},
        )
        assert refused.status_code == 200, refused.text

        [confirmation] = outbox
        assert confirmation['subject'].endswith('go nie przyjmie')
        assert 'nie może przyjąć zamówienia' in confirmation['html_content']


class TestTheTokenStaysOut:
    def test_no_log_line_and_no_audit_entry_carries_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        customer: Partner,
        syrup: ProductTemplate,
        token: str,
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        with caplog.at_level(logging.DEBUG, logger='app'):
            issue(client, headers, customer, send=True)
            current = issue(client, headers, customer)
            sent(client, current, (syrup, '1'))
            client.post(f'{API}/partners/{customer.id}/link/copy', headers=headers)
            client.post(f'{PUBLIC}/resend', headers=bearer(token))

        h.db.expire_all()
        entries = (
            h.db.query(AuditLog).filter(AuditLog.target_type == 'order_link').all()
        )
        written = ' '.join(f'{e.snapshot} {e.meta_data} {e.reason}' for e in entries)
        assert {(e.snapshot or {})['act'] for e in entries} == {
            'issued',
            'replaced',
            'sent',
            'order_received',
        }
        for secret in (token, current):
            assert secret not in written
            assert secret not in caplog.text
        received = next(
            e for e in entries if (e.snapshot or {})['act'] == 'order_received'
        )
        assert received.user_id is None and received.meta_data == {
            'actor': {'type': 'customer_link'},
            'ip': 'testclient',
        }
        stored = h.db.query(OrderLink).all()
        assert all(
            secret not in str(vars(link))
            for link in stored
            for secret in (token, current)
        )


class TestAsLastTime:
    def test_the_last_confirmed_order_brings_its_note_with_its_lines(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        first = send(client, token, (syrup, '2'), note='bez rodzynek')
        assert first.status_code == 201, first.text
        confirmed = client.post(
            f'{SALES}/orders/{first.json()["order_id"]}/confirm',
            headers=headers,
            json={},
        )
        assert confirmed.status_code == 200, confirmed.text
        send(client, token, (syrup, '1'), note='na później')

        last = read(client, token)['content']['last_order']

        assert last['number'] == first.json()['number']
        assert last['note'] == 'bez rodzynek'
        assert [line['quantity'] for line in last['lines']] == ['2.000']
        assert last['day'] == read(client, token)['content']['orders'][1]['wanted_date']

    def test_with_nothing_confirmed_the_newest_order_is_the_last_one(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        send(client, token, (syrup, '2'), note='starsze')
        newest = send(client, token, (syrup, '3'), note='bez rodzynek')
        # The test clock stands still, so "newest" needs a later time of its own.
        order = h.db.get(SalesOrder, UUID(newest.json()['order_id']))
        assert order is not None
        order.created_at += timedelta(minutes=1)
        h.db.commit()
        withdrawn = client.post(
            f'{PUBLIC}/orders/{newest.json()["order_id"]}/withdraw',
            headers=bearer(token),
        )
        assert withdrawn.status_code == 200, withdrawn.text

        content = read(client, token)['content']
        last = content['last_order']

        assert last['number'] == newest.json()['number']
        assert last['day'] == content['orders'][0]['wanted_date']
        assert last['note'] == 'bez rodzynek'
        assert [line['quantity'] for line in last['lines']] == ['3.000']


class TestPublicAnswersListTheirFields:
    def test_no_field_beyond_the_written_list_reaches_a_stranger(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        basket = client.post(
            f'{PUBLIC}/basket',
            headers=bearer(token),
            json={'lines': wanted((syrup, '1'))},
        )
        order = send(client, token, (syrup, '1'))
        client.post(
            f'{SALES}/orders/{order.json()["order_id"]}/confirm',
            headers=headers,
            json={},
        )
        again = send(client, token, (syrup, '1'))
        withdrawn = client.post(
            f'{PUBLIC}/orders/{again.json()["order_id"]}/withdraw',
            headers=bearer(token),
        )
        page = client.get(f'{PUBLIC}/page', headers=bearer(token))
        content = page.json()['content']

        assert set(page.json()) == {'status', 'seller', 'content'}
        assert set(page.json()['seller']) == {'name', 'phone', 'email', 'theme'}
        assert set(content) == {
            'customer_name',
            'is_consumer',
            'can_email',
            'delivery_address',
            'currency',
            'products',
            'today',
            'earliest_day',
            'latest_day',
            'cutoff_hour',
            'delivery_days',
            'orders',
            'last_order',
            'waiting',
        }
        assert set(content['products'][0]) == {
            'product_id',
            'name',
            'category',
            'category_code',
            'unit',
            'net_price',
            'gross_price',
            'min_quantity',
            'breaks',
            'in_stock',
            'free_quantity',
            'available_from',
        }
        assert set(content['orders'][0]) == {
            'id',
            'number',
            'state',
            'sent_at',
            'currency',
            'total_gross',
            'asked_total_gross',
            'wanted_date',
            'promised_date',
            'confirmed_at',
            'ended_at',
            'shipped_on',
            'payment_state',
            'paid',
            'owed_now',
            'balance_to_return',
            'due_on',
            'customer_reference',
            'note',
            'reason',
            'lines',
            'packing_lists',
        }
        assert set(content['orders'][0]['lines'][0]) == {
            'product_id',
            'name',
            'unit',
            'quantity',
            'asked_quantity',
            'line_gross',
            'expected_on',
        }
        assert set(content['last_order']) == {'number', 'day', 'note', 'lines'}
        assert content['last_order']['note'] is None
        assert set(content['last_order']['lines'][0]) == {
            'product_id',
            'name',
            'quantity',
        }
        assert set(basket.json()) == {
            'currency',
            'lines',
            'total_net',
            'total_tax',
            'total_gross',
        }
        assert set(basket.json()['lines'][0]) == {
            'product_id',
            'name',
            'unit',
            'quantity',
            'unit_price',
            'net',
            'gross',
            'short',
        }
        assert set(order.json()) == {'order_id', 'number', 'receipt_mailed'}
        assert set(withdrawn.json()) == {'message'}
        for answer in (page, basket, order, withdrawn):
            assert answer.headers['cache-control'] == 'no-store'
            assert answer.headers['x-robots-tag'] == 'noindex'
        refused = client.get(f'{PUBLIC}/page', headers=bearer('made-up'))
        assert refused.headers['cache-control'] == 'no-store'
