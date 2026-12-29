"""A request for goods where internal issues need approval.

Saving the request puts its draft in front of the approvers. Whoever asked hears
the answer once, with a link to their own requests, since they cannot open the
document. Where the request cannot be put to an approver, it stays a draft for
the warehouse.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.approvals.models import ApprovalRequest, ApprovalWorkflow
from app.modules.warehouse.tests.integration._documents import DOCUMENTS
from app.modules.warehouse.tests.integration.test_a_member_asks_for_goods import (
    Member,
    ask,
    member,
    notices,
    requests_of,
    stock,
)

pytestmark = pytest.mark.usefixtures('frozen_clock')

APPROVAL_DOCUMENTS = '/api/v1/approvals/documents'
MINE = '/warehouse/requests'


@pytest.fixture
def asker(h: ModuleTestHelper, doc_org: Organization) -> Member:
    return member(h, doc_org, 'asker', ['warehouse:request'])


@pytest.fixture
def paper(
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    doc_org: Organization,
    doc_source_location: StorageLocation,
    doc_template: ProductTemplate,
) -> ProductTemplate:
    """A product with ten on one shelf."""
    stock(
        db_session,
        async_engine_fixture,
        doc_org,
        doc_source_location,
        doc_template,
        '10',
    )
    return doc_template


def todo(client: TestClient, headers: dict[str, str]) -> list[dict[str, Any]]:
    response = client.get(
        '/api/v1/warehouse/todo',
        params={'date_to': date.today().isoformat()},
        headers=headers,
    )
    assert response.status_code == status.HTTP_200_OK, response.text
    items: list[dict[str, Any]] = response.json()['work_items']['items']
    return items


def approval_of(db: Session, doc_id: str) -> ApprovalRequest | None:
    db.expire_all()
    return db.scalars(
        select(ApprovalRequest).where(ApprovalRequest.target_id == doc_id)
    ).one_or_none()


@pytest.mark.integration
class TestARequestThatNeedsApproval:
    def test_waits_for_it_and_one_notice_says_it_was_approved(
        self,
        client: TestClient,
        db_session: Session,
        doc_auth_headers: dict[str, str],
        doc_approval_workflow: ApprovalWorkflow,
        asker: Member,
        paper: ProductTemplate,
    ) -> None:
        made = ask(client, asker, paper, '3')
        assert made['state'] == 'waiting_approval'

        answer = client.post(
            f'{APPROVAL_DOCUMENTS}/{made["id"]}/approve',
            headers=doc_auth_headers,
            json={},
        )
        assert answer.status_code == status.HTTP_200_OK, answer.text

        assert [r['state'] for r in requests_of(client, asker)] == ['approved']
        assert notices(db_session, asker) == [('request_approved', MINE)]

    def test_approved_it_is_work_before_the_day_it_is_needed_by(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_approval_workflow: ApprovalWorkflow,
        asker: Member,
        paper: ProductTemplate,
    ) -> None:
        made = ask(
            client,
            asker,
            paper,
            '3',
            needed_by=(date.today() + timedelta(days=9)).isoformat(),
        )

        client.post(
            f'{APPROVAL_DOCUMENTS}/{made["id"]}/approve',
            headers=doc_auth_headers,
            json={},
        )

        [task] = todo(client, doc_auth_headers)
        assert (task['kind'], task['subject']) == ('ship', 'Asker')
        assert task['next_action'] == 'pick'

    def test_a_rejection_gives_the_reason_and_leaves_no_task(
        self,
        client: TestClient,
        db_session: Session,
        doc_auth_headers: dict[str, str],
        doc_approval_workflow: ApprovalWorkflow,
        asker: Member,
        paper: ProductTemplate,
    ) -> None:
        made = ask(client, asker, paper, '3')

        answer = client.post(
            f'{APPROVAL_DOCUMENTS}/{made["id"]}/reject',
            headers=doc_auth_headers,
            json={'notes': 'Order it in January'},
        )
        assert answer.status_code == status.HTTP_200_OK, answer.text

        [mine] = requests_of(client, asker)
        assert mine['state'] == 'rejected'
        assert mine['rejection_reason'] == 'Order it in January'
        assert notices(db_session, asker) == [('request_rejected', MINE)]
        assert todo(client, doc_auth_headers) == []

    def test_short_of_stock_it_raises_no_approval_and_waits(
        self,
        client: TestClient,
        db_session: Session,
        doc_approval_workflow: ApprovalWorkflow,
        asker: Member,
        paper: ProductTemplate,
    ) -> None:
        made = ask(client, asker, paper, '25')

        assert made['state'] == 'waiting'
        assert made['number'] is None
        assert approval_of(db_session, made['id']) is None
        assert notices(db_session, asker) == []

    def test_taken_back_by_the_asker_it_is_a_draft_again(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        db_session: Session,
        doc_approval_workflow: ApprovalWorkflow,
        asker: Member,
        paper: ProductTemplate,
    ) -> None:
        made = ask(client, asker, paper, '3')
        approval = approval_of(db_session, made['id'])
        assert approval is not None

        answer = client.post(
            f'/api/v1/approvals/requests/{approval.id}/cancel', headers=asker.headers
        )
        assert answer.status_code == status.HTTP_200_OK, answer.text

        assert [r['state'] for r in requests_of(client, asker)] == ['waiting']
        document = client.get(f'{DOCUMENTS}/{made["id"]}', headers=doc_auth_headers)
        assert document.json()['status'] == 'DRAFT'

    def test_the_only_approver_asking_leaves_it_to_the_warehouse(
        self,
        client: TestClient,
        db_session: Session,
        h: ModuleTestHelper,
        doc_org: Organization,
        doc_auth_headers: dict[str, str],
        paper: ProductTemplate,
    ) -> None:
        both = member(h, doc_org, 'both', ['warehouse:request', 'approvals:read'])
        _workflow_of(client, doc_auth_headers, both.user)

        made = ask(client, both, paper, '3')

        assert made['state'] == 'waiting'

    def test_one_whom_no_rule_covers_leaves_it_to_the_warehouse(
        self,
        client: TestClient,
        db_session: Session,
        doc_auth_headers: dict[str, str],
        doc_user: User,
        asker: Member,
        paper: ProductTemplate,
    ) -> None:
        _workflow_of(
            client,
            doc_auth_headers,
            doc_user,
            requesters={'everyone': False, 'user_ids': [str(doc_user.id)]},
        )

        made = ask(client, asker, paper, '3')

        assert made['state'] == 'waiting'
        assert made['number'] is None
        assert approval_of(db_session, made['id']) is None


def _workflow_of(
    client: TestClient,
    headers: dict[str, str],
    approver: User,
    *,
    requesters: dict[str, Any] | None = None,
) -> None:
    response = client.post(
        '/api/v1/approvals/workflows',
        headers=headers,
        json={
            'target_type': 'document',
            'name': 'Issues by one person',
            'is_active': True,
            'requester_scope': requesters or {'everyone': True},
            'expected_scope': {'holds': 'all'},
            'stages': [
                {
                    'order': 1,
                    'label': 'One person',
                    'approver_user_ids': [str(approver.id)],
                }
            ],
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
