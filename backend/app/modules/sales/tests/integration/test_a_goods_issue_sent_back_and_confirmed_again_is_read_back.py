"""A WZ sent back from approval: reserving waits for it, and confirming it is
read back."""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.sales.models import SalesOrderLine
from app.modules.warehouse.models import Document
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)

from ..conftest import stock_of
from ._scene import API, DOCUMENTS, order_of, read, stock_line
from ._sources import PURCHASES, InDays, confirmed_purchase, finish_run, planned_run

pytestmark = pytest.mark.integration

APPROVALS = '/api/v1/approvals'


@pytest.fixture
def goods_issue_approvals(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    sales_org: Organization,
) -> Organization:
    """A document workflow that parks a goods issue until somebody decides it."""

    sales_org.enabled_modules = [*sales_org.enabled_modules, 'approvals']
    h.db.commit()
    h.set_module_settings(sales_org, 'approvals', {'allow_admin_self_approve': True})
    created = client.post(
        f'{APPROVALS}/workflows',
        headers=headers,
        json={
            'target_type': 'document',
            'requester_scope': {'everyone': True},
            'is_active': True,
            'expected_scope': {'holds': 'all'},
            'name': 'Goods issue sign-off',
            'stages': [
                {
                    'order': 1,
                    'role': 'manager',
                    'label': 'Manager Approval',
                    'approver_user_ids': [],
                }
            ],
        },
    )
    assert created.status_code == 201, created.text
    return sales_org


def _out_documents(db_session: Session, org: Organization) -> int:
    return int(
        db_session.scalar(
            select(func.count())
            .select_from(Document)
            .where(Document.organization_id == org.id, Document.type == 'OUT')
        )
        or 0
    )


def _rejected_order(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    syrup: ProductTemplate,
    *,
    lines: list[dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], str]:
    order = order_of(client, headers, customer, lines or [stock_line(syrup, '30')])
    assert [d['state'] for d in order['documents']] == ['waiting_approval']
    document_id = order['documents'][0]['document_id']
    rejected = client.post(
        f'{APPROVALS}/documents/{document_id}/reject', headers=headers
    )
    assert rejected.status_code == 200, rejected.text
    back = read(client, headers, order['id'])
    assert [d['state'] for d in back['documents']] == ['sent_back']
    assert back['lines'][0]['quantity_reserved'] == '0.000'
    return back, document_id


def _approve(client: TestClient, headers: dict[str, str], document_id: str) -> None:
    resubmitted = client.patch(f'{DOCUMENTS}/{document_id}/confirm', headers=headers)
    assert resubmitted.status_code == 200, resubmitted.text
    assert resubmitted.json()['status'] == 'PENDING_APPROVAL'
    approved = client.post(
        f'{APPROVALS}/documents/{document_id}/approve', headers=headers
    )
    assert approved.status_code == 200, approved.text


class TestAGoodsIssueSentBackAndConfirmedAgainIsReadBack:
    def test_reserving_while_the_goods_issue_is_a_draft_creates_no_second_issue(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        goods_issue_approvals: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order, _ = _rejected_order(client, headers, customer, syrup)
        assert order['lines'][0]['goods_available'] is None

        refused = client.post(
            f'{API}/orders/{order["id"]}/reserve', headers=headers, json={}
        )

        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_ISSUE_SENT_BACK'
        assert 'sent back' in refused.json()['detail']['message']
        assert _out_documents(db_session, goods_issue_approvals) == 1
        assert len(read(client, headers, order['id'])['documents']) == 1

    def test_the_resubmitted_and_confirmed_issue_is_read_back_by_its_order(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        goods_issue_approvals: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order, document_id = _rejected_order(client, headers, customer, syrup)

        resubmitted = client.patch(
            f'{DOCUMENTS}/{document_id}/confirm', headers=headers
        )
        assert resubmitted.status_code == 200, resubmitted.text
        assert resubmitted.json()['status'] == 'PENDING_APPROVAL'
        pending = read(client, headers, order['id'])
        line = pending['lines'][0]
        assert line['quantity_reserved'] == '30.000'
        assert line['reserve_state'] == 'full'
        assert line['goods_available'] is None
        assert line['locked_reason'] == 'approval'
        refused = client.post(
            f'{API}/orders/{order["id"]}/reserve', headers=headers, json={}
        )
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_ISSUE_WAITING_APPROVAL'

        approved = client.post(
            f'{APPROVALS}/documents/{document_id}/approve', headers=headers
        )
        assert approved.status_code == 200, approved.text

        back = read(client, headers, order['id'])
        assert [d['state'] for d in back['documents']] == ['reserved']
        assert back['lines'][0]['quantity_reserved'] == '30.000'
        assert back['lines'][0]['reserve_state'] == 'full'
        line_id = UUID(order['lines'][0]['id'])
        stored = db_session.scalar(
            select(SalesOrderLine.quantity_reserved).where(SalesOrderLine.id == line_id)
        )
        assert stored == Decimal('30')

    def test_a_line_added_while_the_issue_is_back_waits_with_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        goods_issue_approvals: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order, _ = _rejected_order(client, headers, customer, syrup)

        added = client.post(
            f'{API}/orders/{order["id"]}/lines',
            headers=headers,
            json={
                'product_template_id': str(syrup.id),
                'quantity': '10',
                'tax_rate': '23',
            },
        )

        assert added.status_code == 201, added.text
        body = added.json()
        assert [line['quantity_reserved'] for line in body['lines']] == [
            '0.000',
            '0.000',
        ]
        assert all(line['goods_available'] is None for line in body['lines'])
        assert [d['state'] for d in body['documents']] == ['sent_back']
        assert _out_documents(db_session, goods_issue_approvals) == 1

    def test_lowering_or_removing_a_line_while_the_issue_is_a_draft_is_refused(
        self,
        client: TestClient,
        headers: dict[str, str],
        goods_issue_approvals: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order, document_id = _rejected_order(
            client,
            headers,
            customer,
            syrup,
            lines=[stock_line(syrup, '30'), stock_line(syrup, '10')],
        )

        lowered = client.patch(
            f'{API}/orders/{order["id"]}/lines/{order["lines"][0]["id"]}',
            headers=headers,
            json={'version': order['version'], 'quantity': '10'},
        )
        assert lowered.status_code == 400, lowered.text
        assert lowered.json()['detail']['code'] == 'SALES_ISSUE_SENT_BACK'
        assert 'confirm or cancel' in lowered.json()['detail']['message']
        back = read(client, headers, order['id'])
        assert [line['quantity'] for line in back['lines']] == ['30.000', '10.000']
        document = client.get(f'{DOCUMENTS}/{document_id}', headers=headers).json()
        assert sum(
            Decimal(line['expected_quantity']) for line in document['lines']
        ) == Decimal('40')

        before_price = order['lines'][0]['unit_price']
        repriced = client.patch(
            f'{API}/orders/{order["id"]}/lines/{order["lines"][0]["id"]}',
            headers=headers,
            json={'version': back['version'], 'unit_price': '20'},
        )
        assert repriced.status_code == 400, repriced.text
        assert repriced.json()['detail']['code'] == 'SALES_ISSUE_SENT_BACK'
        assert 'confirm or cancel' in repriced.json()['detail']['message']
        saved_price = read(client, headers, order['id'])['lines'][0]['unit_price']
        assert saved_price == before_price

        removed = client.delete(
            f'{API}/orders/{order["id"]}/lines/{order["lines"][1]["id"]}',
            headers=headers,
            params={'version': back['version']},
        )
        assert removed.status_code == 400, removed.text
        assert removed.json()['detail']['code'] == 'SALES_ISSUE_SENT_BACK'
        assert 'confirm or cancel' in removed.json()['detail']['message']
        assert len(read(client, headers, order['id'])['lines']) == 2

    def test_lowering_or_removing_a_line_while_the_issue_waits_for_approval_is_refused(
        self,
        client: TestClient,
        headers: dict[str, str],
        goods_issue_approvals: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order, document_id = _rejected_order(
            client,
            headers,
            customer,
            syrup,
            lines=[stock_line(syrup, '30'), stock_line(syrup, '10')],
        )
        resubmitted = client.patch(
            f'{DOCUMENTS}/{document_id}/confirm', headers=headers
        )
        assert resubmitted.status_code == 200, resubmitted.text
        assert resubmitted.json()['status'] == 'PENDING_APPROVAL'
        order = read(client, headers, order['id'])
        assert [line['quantity_reserved'] for line in order['lines']] == [
            '30.000',
            '10.000',
        ]

        lowered = client.patch(
            f'{API}/orders/{order["id"]}/lines/{order["lines"][0]["id"]}',
            headers=headers,
            json={'version': order['version'], 'quantity': '10'},
        )
        assert lowered.status_code == 400, lowered.text
        assert lowered.json()['detail']['code'] == 'SALES_LINE_IN_WAREHOUSE'
        assert 'approval' in lowered.json()['detail']['message']

        removed = client.delete(
            f'{API}/orders/{order["id"]}/lines/{order["lines"][1]["id"]}',
            headers=headers,
            params={'version': order['version']},
        )
        assert removed.status_code == 400, removed.text
        assert removed.json()['detail']['code'] == 'SALES_LINE_IN_WAREHOUSE'
        assert len(read(client, headers, order['id'])['lines']) == 2

    def test_a_sent_back_issue_names_only_the_lines_it_holds(
        self,
        client: TestClient,
        headers: dict[str, str],
        goods_issue_approvals: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        order, _ = _rejected_order(
            client,
            headers,
            customer,
            syrup,
            lines=[stock_line(syrup, '100'), stock_line(syrup, '40')],
        )

        assert [line['quantity_sent_back'] for line in order['lines']] == [
            '100.000',
            '0.000',
        ]
        assert [line['reserve_state'] for line in order['lines']] == [
            'none',
            'none',
        ]

    def test_a_partly_held_line_says_how_much_the_draft_names(
        self,
        client: TestClient,
        headers: dict[str, str],
        goods_issue_approvals: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        order, _ = _rejected_order(
            client,
            headers,
            customer,
            syrup,
            lines=[stock_line(syrup, '30'), stock_line(syrup, '500')],
        )

        assert [line['quantity_sent_back'] for line in order['lines']] == [
            '30.000',
            '70.000',
        ]
        assert [line['quantity_reserved'] for line in order['lines']] == [
            '0.000',
            '0.000',
        ]

    def test_two_goods_issues_keep_their_own_sent_back_quantities(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        goods_issue_approvals: Organization,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        stock_of(async_engine_fixture, db_session, sales_org, syrup, shelf, '30')
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '30'), stock_line(syrup, '40')],
        )
        assert [d['state'] for d in order['documents']] == ['waiting_approval']
        first_document = order['documents'][0]['document_id']
        assert [line['quantity_sent_back'] for line in order['lines']] == [
            '0.000',
            '0.000',
        ]

        stock_of(async_engine_fixture, db_session, sales_org, syrup, shelf, '40')
        reserved = client.post(
            f'{API}/orders/{order["id"]}/reserve',
            headers=headers,
            json={'version': order['version']},
        )
        assert reserved.status_code == 200, reserved.text
        assert sorted(d['state'] for d in reserved.json()['documents']) == [
            'waiting_approval',
            'waiting_approval',
        ]

        rejected = client.post(
            f'{APPROVALS}/documents/{first_document}/reject', headers=headers
        )
        assert rejected.status_code == 200, rejected.text
        back = read(client, headers, order['id'])
        first, second = back['lines']
        assert (first['quantity_sent_back'], first['reserve_state']) == (
            '30.000',
            'none',
        )
        assert (second['quantity_sent_back'], second['reserve_state']) == (
            '0.000',
            'full',
        )
        assert second['quantity_reserved'] == '40.000'


class TestAPromiseWaitsForASentBackGoodsIssue:
    def _order_waiting_for_a_run(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
    ) -> tuple[dict[str, Any], str, str]:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
        promise = {'source_type': 'run', 'source_id': run, 'quantity': '20'}
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '120', promise=promise)],
        )
        assert [d['state'] for d in order['documents']] == ['waiting_approval']
        document_id = order['documents'][0]['document_id']
        rejected = client.post(
            f'{APPROVALS}/documents/{document_id}/reject', headers=headers
        )
        assert rejected.status_code == 200, rejected.text
        return read(client, headers, order['id']), document_id, run

    def _still_awaited(
        self, client: TestClient, headers: dict[str, str], order_id: str
    ) -> dict[str, Any]:
        [promise] = read(client, headers, order_id)['lines'][0]['promises']
        found: dict[str, Any] = promise
        return found

    def test_a_finished_run_keeps_its_promise_while_the_issue_is_a_draft(
        self,
        client: TestClient,
        headers: dict[str, str],
        goods_issue_approvals: Organization,
        making: None,
        stocked: Item,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
        trading: dict[str, Any],
    ) -> None:
        order, document_id, run = self._order_waiting_for_a_run(
            client, headers, customer, syrup, shelf, in_days
        )
        assert self._still_awaited(client, headers, order['id'])['status'] == 'open'

        finish_run(client, headers, run, '40')

        promise = self._still_awaited(client, headers, order['id'])
        assert (promise['status'], promise['change'], promise['missing']) == (
            'open',
            None,
            None,
        )
        assert promise['quantity'] == '20.000'
        assert (
            read(client, headers, order['id'])['lines'][0]['quantity_reserved']
            == '0.000'
        )

        cancelled = client.patch(f'{DOCUMENTS}/{document_id}/cancel', headers=headers)
        assert cancelled.status_code == 200, cancelled.text
        after = read(client, headers, order['id'])
        assert after['lines'][0]['quantity_reserved'] == '20.000'
        assert after['lines'][0]['promises'] == []
        assert sorted(d['state'] for d in after['documents']) == [
            'cancelled',
            'waiting_approval',
        ]

    def test_a_finished_run_is_reserved_once_the_issue_is_confirmed_again(
        self,
        client: TestClient,
        headers: dict[str, str],
        goods_issue_approvals: Organization,
        making: None,
        stocked: Item,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
        trading: dict[str, Any],
    ) -> None:
        order, document_id, run = self._order_waiting_for_a_run(
            client, headers, customer, syrup, shelf, in_days
        )
        finish_run(client, headers, run, '40')
        assert self._still_awaited(client, headers, order['id'])['status'] == 'open'

        _approve(client, headers, document_id)

        after = read(client, headers, order['id'])
        assert after['lines'][0]['quantity_reserved'] == '120.000'
        assert after['lines'][0]['reserve_state'] == 'full'
        assert after['lines'][0]['promises'] == []
        assert sorted(d['state'] for d in after['documents']) == [
            'reserved',
            'waiting_approval',
        ]

    def test_a_delivery_keeps_its_promise_while_the_issue_is_a_draft(
        self,
        client: TestClient,
        headers: dict[str, str],
        goods_issue_approvals: Organization,
        making: None,
        stocked: Item,
        supplier: Partner,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
        trading: dict[str, Any],
    ) -> None:
        _, line_id = confirmed_purchase(
            client, headers, supplier, syrup, '20', in_days(2)
        )
        promise = {'source_type': 'purchase', 'source_id': line_id, 'quantity': '20'}
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '120', promise=promise)],
        )
        document_id = order['documents'][0]['document_id']
        rejected = client.post(
            f'{APPROVALS}/documents/{document_id}/reject', headers=headers
        )
        assert rejected.status_code == 200, rejected.text

        receipt = create_document(
            client,
            headers,
            {
                'type': 'IN',
                'partner_id': str(supplier.id),
                'target_location_id': str(shelf.id),
                'lines': [
                    {
                        'product_template_id': str(syrup.id),
                        'name': syrup.name,
                        'expected_quantity': '20',
                        'source_po_line_id': line_id,
                    }
                ],
            },
        )
        confirmed = confirm_document(client, headers, receipt['id'])
        approved = client.post(
            f'{APPROVALS}/documents/{receipt["id"]}/approve', headers=headers
        )
        assert approved.status_code == 200, approved.text
        complete_document(
            client,
            headers,
            receipt['id'],
            {
                'lines': [
                    {'line_id': confirmed['lines'][0]['id'], 'done_quantity': '20'}
                ]
            },
        )

        pending = read(client, headers, order['id'])
        [on_order] = pending['lines'][0]['promises']
        assert (on_order['status'], on_order['change']) == ('open', None)
        assert pending['lines'][0]['quantity_reserved'] == '0.000'

        cancelled = client.patch(f'{DOCUMENTS}/{document_id}/cancel', headers=headers)
        assert cancelled.status_code == 200, cancelled.text
        after = read(client, headers, order['id'])
        assert after['lines'][0]['quantity_reserved'] == '20.000'
        assert after['lines'][0]['promises'] == []

    def test_a_partial_delivery_does_not_cut_a_promise_while_the_issue_is_sent_back(
        self,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        goods_issue_approvals: Organization,
        making: None,
        sales_org: Organization,
        customer: Partner,
        supplier: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
        priced: dict[str, Any],
    ) -> None:
        _, line_id = confirmed_purchase(
            client, headers, supplier, syrup, '100', in_days(2)
        )
        stock_of(async_engine_fixture, db_session, sales_org, syrup, shelf, '40')
        promise = {'source_type': 'purchase', 'source_id': line_id, 'quantity': '80'}
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '120', promise=promise)],
        )
        assert [d['state'] for d in order['documents']] == ['waiting_approval']
        document_id = order['documents'][0]['document_id']
        rejected = client.post(
            f'{APPROVALS}/documents/{document_id}/reject', headers=headers
        )
        assert rejected.status_code == 200, rejected.text

        receipt = create_document(
            client,
            headers,
            {
                'type': 'IN',
                'partner_id': str(supplier.id),
                'target_location_id': str(shelf.id),
                'lines': [
                    {
                        'product_template_id': str(syrup.id),
                        'name': syrup.name,
                        'expected_quantity': '100',
                        'source_po_line_id': line_id,
                    }
                ],
            },
        )
        confirmed = confirm_document(client, headers, receipt['id'])
        approved = client.post(
            f'{APPROVALS}/documents/{receipt["id"]}/approve', headers=headers
        )
        assert approved.status_code == 200, approved.text
        complete_document(
            client,
            headers,
            receipt['id'],
            {
                'lines': [
                    {
                        'line_id': confirmed['lines'][0]['id'],
                        'done_quantity': '70',
                        'discrepancy_code': 'SHORTAGE',
                    }
                ]
            },
        )

        pending = read(client, headers, order['id'])
        [on_order] = pending['lines'][0]['promises']
        assert (on_order['status'], on_order['change'], on_order['missing']) == (
            'open',
            None,
            None,
        )
        assert on_order['quantity'] == '80.000'

        _approve(client, headers, document_id)

        after = read(client, headers, order['id'])
        assert after['lines'][0]['quantity_reserved'] == '110.000'
        [promise_out] = after['lines'][0]['promises']
        assert (promise_out['status'], promise_out['quantity']) == ('open', '10.000')


class TestASentBackGoodsIssueIsNotBoughtAgain:
    def test_order_from_supplier_buys_only_what_the_draft_leaves_short(
        self,
        client: TestClient,
        headers: dict[str, str],
        goods_issue_approvals: Organization,
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        order, _ = _rejected_order(
            client, headers, customer, syrup, lines=[stock_line(syrup, '500')]
        )
        [line] = order['lines']
        assert line['quantity_reserved'] == '0.000'

        response = client.post(
            f'{API}/orders/{order["id"]}/lines/{line["id"]}/supplier-order',
            headers=headers,
            json={'version': order['version']},
        )

        assert response.status_code == 201, response.text
        [promise] = response.json()['lines'][0]['promises']
        assert (promise['source_type'], promise['quantity']) == (
            'purchase',
            '400.000',
        )
        [bought] = client.get(PURCHASES, headers=headers).json()['items']
        detail = client.get(f'{PURCHASES}/{bought["id"]}', headers=headers)
        assert detail.status_code == 200, detail.text
        assert detail.json()['lines'][0]['quantity_ordered'] == '400.000'

    def test_a_promise_cannot_cover_goods_the_sent_back_issue_names(
        self,
        client: TestClient,
        headers: dict[str, str],
        goods_issue_approvals: Organization,
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
        in_days: InDays,
    ) -> None:
        order, _ = _rejected_order(
            client, headers, customer, syrup, lines=[stock_line(syrup, '500')]
        )
        [line] = order['lines']
        promises = f'{API}/orders/{order["id"]}/lines/{line["id"]}/promises'

        refused = client.post(
            promises,
            headers=headers,
            json={
                'source_type': 'new_run',
                'quantity': '500',
                'day': in_days(4),
            },
        )
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_PROMISE_OVER_LINE'

        accepted = client.post(
            promises,
            headers=headers,
            json={
                'source_type': 'new_run',
                'quantity': '400',
                'day': in_days(4),
            },
        )
        assert accepted.status_code == 201, accepted.text
        [promise] = accepted.json()['lines'][0]['promises']
        assert promise['quantity'] == '400.000'
