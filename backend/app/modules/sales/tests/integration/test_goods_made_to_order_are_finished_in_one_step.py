"""Goods made to order leave in one step: received as made, then handed over.

The shelf never held them, so the order writes an ordinary receipt of what is missing
and the ordinary goods issue, together or not at all. The step records exactly what the
order showed as missing, and leaves alone what production or a delivery is to bring.
"""

from __future__ import annotations

import asyncio
import uuid
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker
from sqlalchemy.orm import Session

from app.core.module_sdk import ServiceRejectionError
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.sales._workflow import handover_order
from app.modules.sales.models import SalesSettings
from app.modules.sales.schemas import MadeLine
from app.modules.warehouse.models import Document
from app.modules.warehouse.tests.integration._documents import complete_document

from ..conftest import stock_of
from ._scene import API, DOCUMENTS, order_of, read, stock_line
from ._sources import InDays, finish_run, planned_run

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

WAREHOUSE = '/api/v1/warehouse'
FEE = {
    'name': 'Decoration',
    'is_stock': False,
    'quantity': '1',
    'unit_price': '10.00',
    'tax_rate': '0',
}


def _shown(order: dict[str, Any], **dates: str) -> list[dict[str, Any]]:
    """What the order says is missing, as the step sends it back."""
    return [
        {
            'line_id': line['id'],
            'quantity': line['to_make']['quantity'],
            'expiry_date': dates.get('expiry_date', line['to_make']['expiry_date']),
        }
        for line in order['lines']
        if line['to_make']
    ]


def _finish(
    client: TestClient,
    headers: dict[str, str],
    order: dict[str, Any],
    made: list[dict[str, Any]] | None = None,
    key: str | None = None,
) -> Any:
    return client.post(
        f'{API}/orders/{order["id"]}/handover',
        headers={**headers, **({'Idempotency-Key': key} if key else {})},
        json={
            'version': order['version'],
            'made': _shown(order) if made is None else made,
        },
    )


def _finished(
    client: TestClient, headers: dict[str, str], order: dict[str, Any], **dates: str
) -> dict[str, Any]:
    response = _finish(client, headers, order, _shown(order, **dates))
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _refused(response: Any, code: str, status: int = 400) -> str:
    assert response.status_code == status, response.text
    detail = response.json()['detail']
    assert detail['code'] == code, detail
    return str(detail['message'])


def _documents(db: Session, org: Organization) -> list[tuple[str, str]]:
    db.expire_all()
    return [
        (row.type, row.status)
        for row in db.scalars(
            select(Document)
            .where(Document.organization_id == org.id)
            .order_by(Document.type)
        )
    ]


def _in_stock(db: Session, org: Organization, product: ProductTemplate) -> Decimal:
    db.expire_all()
    return db.scalar(
        select(func.coalesce(func.sum(Item.quantity), 0)).where(
            Item.organization_id == org.id, Item.template_id == product.id
        )
    ) or Decimal('0')


def _document_lines(
    client: TestClient, headers: dict[str, str], order: dict[str, Any], state: str
) -> list[dict[str, Any]]:
    [document] = [d for d in order['documents'] if d['state'] == state]
    response = client.get(f'{DOCUMENTS}/{document["document_id"]}', headers=headers)
    assert response.status_code == 200, response.text
    lines: list[dict[str, Any]] = response.json()['lines']
    return lines


class TestTheOrderIsFinishedInOneStep:
    def test_the_documents_show_what_came_in_and_out_and_stock_is_what_it_was(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2'), FEE])
        assert [line['to_make'] for line in order['lines']] == [
            {
                'quantity': '2.000',
                'blocked': None,
                'needs_expiry': False,
                'expiry_date': None,
            },
            None,
        ]

        done = _finished(client, headers, order)

        assert done['shipping_state'] == 'shipped'
        assert done['lines'][0]['quantity_shipped'] == '2.000'
        assert done['lines'][0]['to_make'] is None
        assert [d['state'] for d in done['documents']] == ['made', 'shipped']
        [came_in] = _document_lines(client, headers, done, 'made')
        [went_out] = _document_lines(client, headers, done, 'shipped')
        assert Decimal(str(came_in['done_quantity'])) == Decimal('2')
        assert Decimal(str(went_out['done_quantity'])) == Decimal('2')
        # What it cost to make is not known here, so the receipt names no price.
        assert came_in['unit_price'] is None
        assert _in_stock(db_session, sales_org, syrup) == Decimal('0')
        assert len(done['invoice_records']) == 1
        assert done['money']['shipped_gross'] == '38.29'

    def test_only_what_the_shelf_lacks_is_recorded_as_made(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '3')])
        stock_of(async_engine_fixture, db_session, sales_org, syrup, shelf, '1')
        order = read(client, headers, order['id'])
        assert order['lines'][0]['to_make']['quantity'] == '2.000'

        done = _finished(client, headers, order)

        assert done['shipping_state'] == 'shipped'
        [came_in] = _document_lines(client, headers, done, 'made')
        assert Decimal(str(came_in['done_quantity'])) == Decimal('2')
        out = _document_lines(client, headers, done, 'shipped')
        assert sum(Decimal(str(row['done_quantity'])) for row in out) == Decimal('3')
        assert _in_stock(db_session, sales_org, syrup) == Decimal('0')

    def test_goods_already_held_leave_with_the_made_ones(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        stock_of(async_engine_fixture, db_session, sales_org, syrup, shelf, '1')
        order = order_of(client, headers, customer, [stock_line(syrup, '3')])
        assert order['lines'][0]['quantity_reserved'] == '1.000'
        assert order['lines'][0]['to_make']['quantity'] == '2.000'

        done = _finished(client, headers, order)

        assert [d['state'] for d in done['documents']] == ['shipped', 'made', 'shipped']
        assert done['lines'][0]['quantity_shipped'] == '3.000'
        assert _in_stock(db_session, sales_org, syrup) == Decimal('0')

    def test_two_lines_of_one_product_do_not_both_count_the_piece_on_the_shelf(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        order = order_of(
            client, headers, customer, [stock_line(syrup, '1'), stock_line(syrup, '2')]
        )
        stock_of(async_engine_fixture, db_session, sales_org, syrup, shelf, '1')
        order = read(client, headers, order['id'])
        first, second = (line['to_make'] for line in order['lines'])
        assert first is None
        assert second['quantity'] == '2.000'

        done = _finished(client, headers, order)

        assert [line['quantity_shipped'] for line in done['lines']] == [
            '1.000',
            '2.000',
        ]
        assert _in_stock(db_session, sales_org, syrup) == Decimal('0')

    @pytest.mark.parametrize('two_step', [False, True])
    def test_the_goods_come_to_the_dispatch_place_whatever_the_warehouse_puts_away(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        db_session: Session,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
        two_step: bool,
    ) -> None:
        cellar = h.create_storage_location(
            sales_org, shelf.storage_type, sales_user, name='Cellar'
        )
        rule = client.post(
            f'{WAREHOUSE}/putaway-rules',
            headers=headers,
            json={
                'product_template_id': str(syrup.id),
                'target_location_id': str(cellar.id),
            },
        )
        assert rule.status_code == 201, rule.text
        if two_step:
            steps = client.put(
                f'{WAREHOUSE}/putaway/receiving-modes/{shelf.id}',
                headers=headers,
                json={'two_step': True},
            )
            assert steps.status_code == 200, steps.text
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])

        done = _finished(client, headers, order)

        assert done['shipping_state'] == 'shipped'
        assert _in_stock(db_session, sales_org, syrup) == Decimal('0')

    def test_a_return_and_the_month_count_the_goods_once(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
        in_days: InDays,
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2'), FEE])
        done = _finished(client, headers, order)
        today = in_days(0)
        assert done['last_shipped_on'] == today

        def totals() -> dict[str, Any]:
            report = client.get(
                f'{API}/report',
                headers=headers,
                params={'date_from': today, 'date_to': today},
            )
            assert report.status_code == 200, report.text
            found: dict[str, Any] = report.json()['totals']
            return found

        sold = totals()
        assert (sold['sales'], sold['services']) == ('33.00', '10.00')
        assert sold['cost'] is None
        assert sold['without_cost'] == '23.00'

        back = client.post(
            f'{API}/orders/{order["id"]}/returns',
            headers=headers,
            json={
                'version': done['version'],
                'reason_code': 'WRONG_ITEM',
                'lines': [{'line_id': done['lines'][0]['id'], 'quantity': '1'}],
            },
        )
        assert back.status_code == 201, back.text
        [waiting] = [
            d for d in back.json()['documents'] if d['state'] == 'return_expected'
        ]
        complete_document(client, headers, waiting['document_id'])

        after = read(client, headers, order['id'])
        assert after['lines'][0]['quantity_returned'] == '1.000'
        assert {d['state'] for d in after['documents']} == {
            'made',
            'shipped',
            'returned',
        }
        assert after['lines'][0]['to_make'] is None
        assert totals()['sales'] == '21.50'


class TestARepeatedPressWritesOnce:
    def test_the_same_press_sent_again_gets_the_first_answer(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        key = uuid.uuid4().hex

        first = _finish(client, headers, order, key=key)
        again = _finish(client, headers, order, key=key)

        assert first.status_code == 200, first.text
        assert again.status_code == 200, again.text
        assert again.json() == first.json()
        assert _documents(db_session, sales_org) == [
            ('INTERNAL_IN', 'COMPLETED'),
            ('OUT', 'COMPLETED'),
        ]
        log = client.get(
            '/api/v1/audit-log',
            headers=headers,
            params={
                'limit': 100,
                'target_type': 'sales_order',
                'target_id': order['id'],
            },
        ).json()['items']
        assert [e['snapshot']['act'] for e in log].count('handover') == 1

        # A new press on an order already handed over is a new intent, and refused.
        other = _finish(client, headers, order, key=uuid.uuid4().hex)
        assert other.status_code in {400, 409}, other.text
        assert len(_documents(db_session, sales_org)) == 2

    def test_two_presses_at_once_leave_one_receipt_and_one_issue(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        made = [MadeLine.model_validate(line) for line in _shown(order)]
        org_id, user_id = sales_org.id, sales_user.id
        db_session.commit()

        async def press() -> bool:
            maker = async_sessionmaker(bind=async_engine_fixture)
            async with maker() as session:
                try:
                    await handover_order(
                        session, org_id, uuid.UUID(order['id']), user_id, None, made
                    )
                except ServiceRejectionError as refusal:
                    assert refusal.key == 'sales_state_forbids'
                    await session.rollback()
                    return False
                await session.commit()
                return True

        async def both() -> list[bool]:
            return list(await asyncio.gather(press(), press()))

        assert sorted(asyncio.run(both())) == [False, True]
        assert _documents(db_session, sales_org) == [
            ('INTERNAL_IN', 'COMPLETED'),
            ('OUT', 'COMPLETED'),
        ]


class TestWhatTheStepLeavesAlone:
    def test_goods_that_arrived_since_the_order_was_read_are_asked_about_again(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '3')])
        stock_of(async_engine_fixture, db_session, sales_org, syrup, shelf, '1')

        _refused(_finish(client, headers, order), 'SALES_MADE_CHANGED', 409)

        assert _documents(db_session, sales_org) == []
        assert _in_stock(db_session, sales_org, syrup) == Decimal('1')

    def test_a_product_with_a_recipe_is_left_to_production(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        making: None,
    ) -> None:
        before = _documents(db_session, sales_org)
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        assert order['lines'][0]['to_make']['blocked'] == 'recipe'

        message = _refused(_finish(client, headers, order), 'SALES_MADE_HAS_RECIPE')

        assert 'Raspberry syrup' in message
        assert _documents(db_session, sales_org) == before

    def test_goods_promised_from_a_run_wait_for_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        making: None,
        in_days: InDays,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '2', in_days(2))
        order = order_of(
            client,
            headers,
            customer,
            [
                stock_line(
                    syrup,
                    '2',
                    promise={
                        'source_type': 'run',
                        'source_id': run,
                        'quantity': '2',
                    },
                )
            ],
        )
        assert order['lines'][0]['to_make']['blocked'] == 'promise'

        _refused(_finish(client, headers, order), 'SALES_MADE_PROMISED')

    def test_goods_beside_a_run_are_finished_once_the_run_brings_its_part(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        making: None,
        in_days: InDays,
    ) -> None:
        cake = h.create_template(
            sales_org, name='Cake', sku='CAKE-1', barcode='5900000000024'
        )
        run = planned_run(client, headers, syrup, shelf, '2', in_days(0))
        promise = {'source_type': 'run', 'source_id': run, 'quantity': '2'}
        order = order_of(
            client,
            headers,
            customer,
            [
                stock_line(cake, '1', unit_price='50.00'),
                stock_line(syrup, '2', promise=promise),
            ],
        )
        assert [line['to_make']['blocked'] for line in order['lines']] == [
            None,
            'promise',
        ]
        _refused(_finish(client, headers, order), 'SALES_MADE_PROMISED')

        finish_run(client, headers, run, '2')
        order = read(client, headers, order['id'])
        assert order['lines'][0]['to_make']['blocked'] is None
        assert order['lines'][1]['to_make'] is None
        done = _finished(client, headers, order)

        assert done['shipping_state'] == 'shipped'
        [came_in] = _document_lines(client, headers, done, 'made')
        assert came_in['product_template_id'] == str(cake.id)
        assert Decimal(str(came_in['done_quantity'])) == Decimal('1')
        assert [line['quantity_shipped'] for line in done['lines']] == [
            '1.000',
            '2.000',
        ]
        assert _in_stock(db_session, sales_org, cake) == Decimal('0')
        assert _in_stock(db_session, sales_org, syrup) == Decimal('0')

    def test_an_offer_or_an_ended_order_has_nothing_to_make(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
    ) -> None:
        offer = order_of(
            client, headers, customer, [stock_line(syrup, '2')], as_offer=True
        )
        assert offer['lines'][0]['to_make'] is None
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        ended = client.post(
            f'{API}/orders/{order["id"]}/cancel', headers=headers, json={}
        )
        assert ended.status_code == 200, ended.text
        cancelled = read(client, headers, order['id'])
        assert cancelled['lines'][0]['to_make'] is None

    def test_an_order_with_no_place_to_dispatch_from_offers_no_step(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        db_session: Session,
        sales_org: Organization,
        sales_user: User,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        # A second place leaves the warehouse with no single one to default to.
        h.create_storage_location(
            sales_org, shelf.storage_type, sales_user, name='Cellar'
        )
        settings = db_session.scalar(
            select(SalesSettings).where(SalesSettings.organization_id == sales_org.id)
        )
        assert settings is not None
        settings.dispatch_location_id = None
        db_session.commit()
        made = _shown(order)
        assert read(client, headers, order['id'])['lines'][0]['to_make'] is None

        _refused(_finish(client, headers, order, made), 'SALES_NO_DISPATCH_LOCATION')


class TestADateIsNamedWhereGoodsGoOutByDate:
    def test_the_card_proposes_the_date_and_the_receipt_carries_the_one_named(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
        in_days: InDays,
    ) -> None:
        syrup.removal_strategy = 'FEFO'
        syrup.shelf_life_days = 4
        db_session.commit()
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        assert order['lines'][0]['to_make']['needs_expiry'] is True
        assert order['lines'][0]['to_make']['expiry_date'] == in_days(4)

        done = _finished(client, headers, order, expiry_date=in_days(3))

        assert done['shipping_state'] == 'shipped'
        [came_in] = _document_lines(client, headers, done, 'made')
        assert came_in['expiry_date'] == in_days(3)

    def test_without_a_date_nothing_is_recorded(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
    ) -> None:
        syrup.removal_strategy = 'FEFO'
        db_session.commit()
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        assert order['lines'][0]['to_make']['needs_expiry'] is True
        assert order['lines'][0]['to_make']['expiry_date'] is None

        refused = _finish(client, headers, order)

        assert refused.status_code == 400, refused.text
        assert _documents(db_session, sales_org) == []

    def test_goods_this_customer_would_not_take_leave_nothing_behind(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
        in_days: InDays,
    ) -> None:
        syrup.shelf_life_days = 100
        db_session.commit()
        terms = client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'min_shelf_life_percent': 60},
        )
        assert terms.status_code == 200, terms.text
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])
        assert order['lines'][0]['to_make']['needs_expiry'] is True

        too_soon = _finish(
            client, headers, order, _shown(order, expiry_date=in_days(20))
        )

        assert 'Raspberry syrup' in _refused(too_soon, 'SALES_MADE_NOT_COVERED')
        assert _documents(db_session, sales_org) == []
        assert _in_stock(db_session, sales_org, syrup) == Decimal('0')
        assert _finished(client, headers, order)['shipping_state'] == 'shipped'


class TestWhoMayRecordGoodsAsMade:
    def test_the_step_needs_the_right_to_post_stock(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        seller = h.create_user(sales_org, email='seller@example.com', role='user')
        h.grant_permissions(seller, ['sales:read', 'sales:write', 'warehouse:read'])
        theirs = h.get_auth_headers(seller)
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])

        refused = _finish(client, theirs, order)

        assert refused.status_code == 403, refused.text
        assert _documents(db_session, sales_org) == []

        # What is on the shelf they hand over as before.
        stock_of(async_engine_fixture, db_session, sales_org, syrup, shelf, '2')
        order = read(client, theirs, order['id'])
        plain = client.post(
            f'{API}/orders/{order["id"]}/handover',
            headers=theirs,
            json={'version': order['version']},
        )
        assert plain.status_code == 200, plain.text
        assert plain.json()['shipping_state'] == 'shipped'

    def test_a_receipt_held_for_approval_leaves_nothing_behind(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        customer: Partner,
        syrup: ProductTemplate,
        priced: dict[str, Any],
        goods_issue_approvals: Organization,
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '2')])

        _refused(_finish(client, headers, order), 'SALES_MADE_NEEDS_APPROVAL')

        assert _documents(db_session, goods_issue_approvals) == []
        assert _in_stock(db_session, goods_issue_approvals, syrup) == Decimal('0')

    def test_an_issue_waiting_for_approval_is_decided_first(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
        goods_issue_approvals: Organization,
    ) -> None:
        stock_of(
            async_engine_fixture, db_session, goods_issue_approvals, syrup, shelf, '1'
        )
        order = order_of(client, headers, customer, [stock_line(syrup, '3')])
        assert [d['state'] for d in order['documents']] == ['waiting_approval']
        [line] = order['lines']
        assert line['to_make'] is None
        made = [{'line_id': line['id'], 'quantity': '2'}]

        _refused(_finish(client, headers, order, made), 'SALES_ISSUE_WAITING_APPROVAL')

        rejected = client.post(
            f'/api/v1/approvals/documents/{order["documents"][0]["document_id"]}/reject',
            headers=headers,
        )
        assert rejected.status_code == 200, rejected.text
        order = read(client, headers, order['id'])
        assert order['lines'][0]['to_make'] is None
        _refused(_finish(client, headers, order, made), 'SALES_ISSUE_SENT_BACK')
