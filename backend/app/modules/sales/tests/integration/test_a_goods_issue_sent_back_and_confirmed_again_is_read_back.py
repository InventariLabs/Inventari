"""A WZ sent back from approval: reserving waits for it, and confirming it is
read back."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.warehouse.models import Document

from ._scene import API, order_of, read, stock_line

pytestmark = pytest.mark.integration

APPROVALS = '/api/v1/approvals'
DOCUMENTS = '/api/v1/warehouse/documents'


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
) -> tuple[dict[str, Any], str]:
    order = order_of(client, headers, customer, [stock_line(syrup, '30')])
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

        refused = client.post(
            f'{API}/orders/{order["id"]}/reserve', headers=headers, json={}
        )

        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_NOTHING_TO_RESERVE'
        assert _out_documents(db_session, goods_issue_approvals) == 1
        assert len(read(client, headers, order['id'])['documents']) == 1

    def test_the_resubmitted_and_confirmed_issue_is_read_back_by_its_order(
        self,
        client: TestClient,
        headers: dict[str, str],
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
        approved = client.post(
            f'{APPROVALS}/documents/{document_id}/approve', headers=headers
        )
        assert approved.status_code == 200, approved.text

        back = read(client, headers, order['id'])
        assert [d['state'] for d in back['documents']] == ['reserved']
        assert back['lines'][0]['quantity_reserved'] == '30.000'
        assert back['lines'][0]['reserve_state'] == 'full'
