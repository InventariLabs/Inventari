"""The document's status timeline records every step with its own hand and time.

A document that went through approval has two hands on it: the worker who
confirmed it and sent it into the queue, and the approver who let it through.
A rejection sends the document back to a draft and must not erase the
submission that preceded it or the refusal's own moment. A cancellation keeps
the confirmation it followed, and adds none to a document that was still
waiting. Every transition is kept as its own row with
the moment and the actor, so the ladder is read from history rather than
reconstructed from the stamps the latest transition happened to leave behind.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.approvals.models import ApprovalWorkflow
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)


def _detail(client: TestClient, headers: dict[str, str], doc_id: str) -> dict[str, Any]:
    resp = client.get(f'/api/v1/warehouse/documents/{doc_id}', headers=headers)
    assert resp.status_code == status.HTTP_200_OK, resp.text
    detail: dict[str, Any] = resp.json()
    return detail


def _set_threshold(client: TestClient, headers: dict[str, str]) -> None:
    profile = client.get('/api/v1/warehouse/profile', headers=headers).json()
    put = client.put(
        '/api/v1/warehouse/profile',
        headers=headers,
        json={
            **{
                k: v
                for k, v in profile.items()
                if k not in ('id', 'organization_id', 'created_at', 'updated_at')
            },
            'approval_threshold': '100.00',
            'approval_required_for_types': [],
            'value_tracking_enabled': True,
        },
    )
    assert put.status_code == status.HTTP_200_OK, put.text


def _draft(
    client: TestClient,
    headers: dict[str, str],
    partner: Partner,
    location: StorageLocation,
    item: Item,
) -> str:
    created = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(location.id),
            'lines': [
                {
                    'item_id': str(item.id),
                    'expected_quantity': 5,
                    'unit_price': '50.00',
                }
            ],
        },
    )
    return str(created['id'])


def _at(value: str) -> datetime:
    return datetime.fromisoformat(value)


@pytest.mark.integration
class TestDocumentStatusTimelineRecordsEveryStep:
    def test_an_approval_keeps_the_submission_and_the_decision_apart(
        self,
        h: ModuleTestHelper,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_user: User,
        doc_approval_workflow: ApprovalWorkflow,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
        doc_org: Organization,
    ) -> None:
        _set_threshold(client, doc_auth_headers)
        doc_id = _draft(
            client, doc_auth_headers, doc_partner, doc_target_location, doc_item
        )
        submitted = confirm_document(client, doc_auth_headers, doc_id)
        assert submitted['status'] == 'PENDING_APPROVAL'
        assert submitted['confirmed_at'] is not None
        assert [step['status'] for step in submitted['status_history']] == [
            'DRAFT',
            'PENDING_APPROVAL',
        ]
        assert submitted['status_history'][-1]['changed_by'] == str(doc_user.id)
        assert submitted['status_history'][-1]['changed_by_name'] == doc_user.full_name

        approver = h.create_user(doc_org, email='timeline-approver@example.com')
        approve = client.post(
            f'/api/v1/approvals/documents/{doc_id}/approve',
            headers=h.get_auth_headers(approver),
        )
        assert approve.status_code == status.HTTP_200_OK, approve.text

        detail = _detail(client, doc_auth_headers, doc_id)
        history = detail['status_history']
        assert [step['status'] for step in history] == [
            'DRAFT',
            'PENDING_APPROVAL',
            'CONFIRMED',
        ]
        draft, pending, confirmed = history
        assert draft['changed_by'] == str(doc_user.id)
        assert draft['changed_by_name'] == doc_user.full_name
        assert pending['old_status'] == 'DRAFT'
        assert pending['changed_by'] == str(doc_user.id)
        assert pending['changed_by_name'] == doc_user.full_name
        assert _at(pending['changed_at']) == _at(submitted['confirmed_at'])
        assert confirmed['old_status'] == 'PENDING_APPROVAL'
        assert confirmed['changed_by'] == str(approver.id)
        assert confirmed['changed_by_name'] == approver.full_name
        assert _at(confirmed['changed_at']) > _at(pending['changed_at'])
        # The confirmation's own moment did not move to the approval's.
        assert _at(detail['confirmed_at']) == _at(submitted['confirmed_at'])
        assert detail['confirmed_by'] == str(doc_user.id)

    def test_a_rejection_keeps_submission_time_and_the_refusal_moment(
        self,
        h: ModuleTestHelper,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_user: User,
        doc_approval_workflow: ApprovalWorkflow,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
        doc_org: Organization,
    ) -> None:
        _set_threshold(client, doc_auth_headers)
        doc_id = _draft(
            client, doc_auth_headers, doc_partner, doc_target_location, doc_item
        )
        submitted = confirm_document(client, doc_auth_headers, doc_id)
        approver = h.create_user(doc_org, email='timeline-rejecter@example.com')
        reject = client.post(
            f'/api/v1/approvals/documents/{doc_id}/reject',
            headers=h.get_auth_headers(approver),
            json={'notes': 'Fix the quantity'},
        )
        assert reject.status_code == status.HTTP_200_OK, reject.text

        detail = _detail(client, doc_auth_headers, doc_id)
        assert detail['status'] == 'DRAFT'
        history = detail['status_history']
        assert [step['status'] for step in history] == [
            'DRAFT',
            'PENDING_APPROVAL',
            'REJECTED',
        ]
        draft, pending, rejected = history
        assert draft['changed_by'] == str(doc_user.id)
        assert pending['changed_by'] == str(doc_user.id)
        assert _at(pending['changed_at']) == _at(submitted['confirmed_at'])
        assert rejected['old_status'] == 'PENDING_APPROVAL'
        assert rejected['changed_by'] == str(approver.id)
        assert rejected['changed_by_name'] == approver.full_name
        decision = detail['approval']['decisions'][0]
        assert decision['status'] == 'REJECTED'
        assert _at(rejected['changed_at']) >= _at(decision['decided_at'])

    def test_cancelling_a_confirmed_document_keeps_the_confirmation(
        self,
        h: ModuleTestHelper,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_user: User,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
        doc_org: Organization,
    ) -> None:
        doc_id = _draft(
            client, doc_auth_headers, doc_partner, doc_target_location, doc_item
        )
        confirmed = confirm_document(client, doc_auth_headers, doc_id)
        assert confirmed['status'] == 'CONFIRMED'

        canceller = h.create_user(doc_org, email='timeline-canceller@example.com')
        cancelled = client.patch(
            f'/api/v1/warehouse/documents/{doc_id}/cancel',
            headers=h.get_auth_headers(canceller),
        )
        assert cancelled.status_code == status.HTTP_200_OK, cancelled.text
        cancelled_body = cancelled.json()
        assert [step['status'] for step in cancelled_body['status_history']] == [
            'DRAFT',
            'CONFIRMED',
            'CANCELLED',
        ]
        assert cancelled_body['status_history'][-1]['changed_by_name'] == (
            canceller.full_name
        )

        detail = _detail(client, doc_auth_headers, doc_id)
        history = detail['status_history']
        assert [step['status'] for step in history] == [
            'DRAFT',
            'CONFIRMED',
            'CANCELLED',
        ]
        draft, confirmed_step, cancelled_step = history
        assert draft['changed_by'] == str(doc_user.id)
        assert confirmed_step['changed_by'] == str(doc_user.id)
        assert confirmed_step['changed_by_name'] == doc_user.full_name
        assert _at(confirmed_step['changed_at']) == _at(confirmed['confirmed_at'])
        assert cancelled_step['old_status'] == 'CONFIRMED'
        assert cancelled_step['changed_by'] == str(canceller.id)
        assert cancelled_step['changed_by_name'] == canceller.full_name
        assert _at(cancelled_step['changed_at']) == _at(cancelled_body['cancelled_at'])

    def test_cancelling_a_waiting_document_records_no_confirmation(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_approval_workflow: ApprovalWorkflow,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        _set_threshold(client, doc_auth_headers)
        doc_id = _draft(
            client, doc_auth_headers, doc_partner, doc_target_location, doc_item
        )
        confirm_document(client, doc_auth_headers, doc_id)

        cancelled = client.patch(
            f'/api/v1/warehouse/documents/{doc_id}/cancel', headers=doc_auth_headers
        )
        assert cancelled.status_code == status.HTTP_200_OK, cancelled.text

        detail = _detail(client, doc_auth_headers, doc_id)
        assert [step['status'] for step in detail['status_history']] == [
            'DRAFT',
            'PENDING_APPROVAL',
            'CANCELLED',
        ]
        assert detail['status_history'][-1]['old_status'] == 'PENDING_APPROVAL'
        assert detail['approval']['status'] == 'CANCELLED'

    def test_a_hold_that_stood_down_is_lifted_once(
        self,
        client: TestClient,
        db_session: Session,
        doc_org: Organization,
        doc_auth_headers: dict[str, str],
        doc_approval_workflow: ApprovalWorkflow,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        _set_threshold(client, doc_auth_headers)
        doc_id = _draft(
            client, doc_auth_headers, doc_partner, doc_target_location, doc_item
        )
        confirm_document(client, doc_auth_headers, doc_id)
        doc_org.enabled_modules = [
            name for name in doc_org.enabled_modules if name != 'approvals'
        ]
        db_session.commit()

        complete_document(client, doc_auth_headers, doc_id)

        history = _detail(client, doc_auth_headers, doc_id)['status_history']
        assert [step['status'] for step in history] == [
            'DRAFT',
            'PENDING_APPROVAL',
            'CONFIRMED',
            'COMPLETED',
        ]

    def test_a_resubmission_after_rejection_keeps_both_rounds(
        self,
        h: ModuleTestHelper,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_user: User,
        doc_approval_workflow: ApprovalWorkflow,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
        doc_org: Organization,
    ) -> None:
        _set_threshold(client, doc_auth_headers)
        doc_id = _draft(
            client, doc_auth_headers, doc_partner, doc_target_location, doc_item
        )
        confirm_document(client, doc_auth_headers, doc_id)
        approver = h.create_user(doc_org, email='timeline-round@example.com')
        reject = client.post(
            f'/api/v1/approvals/documents/{doc_id}/reject',
            headers=h.get_auth_headers(approver),
        )
        assert reject.status_code == status.HTTP_200_OK, reject.text

        second = confirm_document(client, doc_auth_headers, doc_id)
        assert second['status'] == 'PENDING_APPROVAL'
        approve = client.post(
            f'/api/v1/approvals/documents/{doc_id}/approve',
            headers=h.get_auth_headers(approver),
        )
        assert approve.status_code == status.HTTP_200_OK, approve.text

        detail = _detail(client, doc_auth_headers, doc_id)
        history = detail['status_history']
        assert [step['status'] for step in history] == [
            'DRAFT',
            'PENDING_APPROVAL',
            'REJECTED',
            'PENDING_APPROVAL',
            'CONFIRMED',
        ]
        assert [step['changed_by'] for step in history] == [
            str(doc_user.id),
            str(doc_user.id),
            str(approver.id),
            str(doc_user.id),
            str(approver.id),
        ]
        assert history[-2]['changed_at'] != history[1]['changed_at']
