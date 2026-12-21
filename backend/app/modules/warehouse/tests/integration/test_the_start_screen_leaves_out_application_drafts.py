"""The start screen holds a person's hand-typed drafts, never the application's.

A draft the application or a module raised in a person's name — a backorder,
a module's document, a recipe's record whose stock the picking session already
took — is not that person's unfinished work: it stays off To do, and a plain
member cannot discard it. Those drafts stay a manager's to remove.
"""

from __future__ import annotations

from datetime import date
from typing import Any, cast
from uuid import UUID

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.document_numbering_service import temporary_number
from app.modules.warehouse.models import Document, DocumentStatus
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)

DOCUMENTS = '/api/v1/warehouse/documents'

pytestmark = pytest.mark.usefixtures('frozen_clock')


def _todo(client: TestClient, headers: dict[str, str]) -> dict[str, Any]:
    response = client.get(
        '/api/v1/warehouse/todo',
        headers=headers,
        params={'date_to': date.today().isoformat(), 'limit': 50},
    )
    assert response.status_code == status.HTTP_200_OK, response.text
    return cast(dict[str, Any], response.json())


def _draft_task(section: dict[str, Any], document_id: str) -> dict[str, Any] | None:
    for item in section['items']:
        if (
            item['source_id'] == document_id
            and item['kind'] == 'draft'
            and item['next_action'] == 'continue_draft'
        ):
            return cast(dict[str, Any], item)
    return None


def _draft_receipt(
    client: TestClient,
    headers: dict[str, str],
    partner: Partner,
    target: StorageLocation,
    template: ProductTemplate,
    *,
    quantity: str = '4',
) -> dict[str, Any]:
    return create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(target.id),
            'scheduled_date': date.today().isoformat(),
            'lines': [
                {
                    'product_template_id': str(template.id),
                    'expected_quantity': quantity,
                }
            ],
        },
    )


def _member(
    h: ModuleTestHelper, org: Organization, email: str
) -> tuple[Any, dict[str, str]]:
    user = h.create_user(org, email=email, role='user')
    h.grant_permissions(user, ['warehouse:read', 'warehouse:write'])
    return user, h.get_auth_headers(user)


@pytest.mark.integration
class TestApplicationDraftsStayOffMyStartScreen:
    def test_a_record_of_stock_already_taken_is_not_my_unfinished_draft(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        db_session: Session,
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        cook, headers = _member(h, doc_org, 'cook@example.com')
        draft = _draft_receipt(
            client,
            headers,
            doc_partner,
            doc_target_location,
            doc_template,
        )
        record = db_session.get(Document, UUID(draft['id']))
        assert record is not None
        record.stock_already_applied = True
        db_session.commit()

        todo = _todo(client, headers)
        assert _draft_task(todo['work_items'], draft['id']) is None, todo
        assert todo['work_items']['total'] == 0, todo

    def test_a_member_cannot_discard_a_record_of_stock_already_taken(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        db_session: Session,
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        cook, headers = _member(h, doc_org, 'cook@example.com')
        draft = _draft_receipt(
            client,
            headers,
            doc_partner,
            doc_target_location,
            doc_template,
        )
        record = db_session.get(Document, UUID(draft['id']))
        assert record is not None
        record.stock_already_applied = True
        db_session.commit()

        refused = client.delete(f'{DOCUMENTS}/{draft["id"]}', headers=headers)
        assert refused.status_code == status.HTTP_403_FORBIDDEN, refused.text
        still_there = client.get(f'{DOCUMENTS}/{draft["id"]}', headers=headers)
        assert still_there.status_code == status.HTTP_200_OK, still_there.text

    def test_a_member_cannot_discard_a_backorder_in_their_name(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        completer, headers = _member(h, doc_org, 'completer@example.com')
        receipt = _draft_receipt(
            client,
            headers,
            doc_partner,
            doc_target_location,
            doc_template,
            quantity='5',
        )
        confirm_document(client, headers, receipt['id'])
        line = receipt['lines'][0]
        complete_document(
            client,
            headers,
            receipt['id'],
            {
                'lines': [
                    {
                        'line_id': line['id'],
                        'done_quantity': '1',
                        'discrepancy_code': 'SHORTAGE',
                        'discrepancy_reason': 'Two boxes stayed on the truck',
                    }
                ]
            },
        )
        listed = client.get(f'{DOCUMENTS}', headers=headers)
        assert listed.status_code == status.HTTP_200_OK, listed.text
        backorders = [
            doc
            for doc in listed.json()['items']
            if doc.get('backorder_id') == receipt['id']
        ]
        assert len(backorders) == 1, listed.json()
        backorder = backorders[0]
        assert backorder['status'] == 'DRAFT'

        refused = client.delete(f'{DOCUMENTS}/{backorder["id"]}', headers=headers)
        assert refused.status_code == status.HTTP_403_FORBIDDEN, refused.text
        still_there = client.get(f'{DOCUMENTS}/{backorder["id"]}', headers=headers)
        assert still_there.status_code == status.HTTP_200_OK, still_there.text

    def test_a_member_cannot_discard_a_module_draft_in_their_name(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        db_session: Session,
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
    ) -> None:
        member, headers = _member(h, doc_org, 'module-member@example.com')
        draft = Document(
            organization_id=doc_org.id,
            type='IN',
            number=temporary_number(),
            status=DocumentStatus.DRAFT.value,
            partner_id=doc_partner.id,
            target_location_id=doc_target_location.id,
            created_by=member.id,
            created_by_module='customer_orders',
        )
        db_session.add(draft)
        db_session.commit()
        draft_id = draft.id

        refused = client.delete(f'{DOCUMENTS}/{draft_id}', headers=headers)
        assert refused.status_code == status.HTTP_403_FORBIDDEN, refused.text
        db_session.expire_all()
        assert db_session.get(Document, draft_id) is not None
