"""An empty receipt the warehouse member started is theirs to discard.

The phone's line-by-line receiving used to open a confirmed, numbered receipt
before anything was counted. When the worker pressed Back instead, the receipt
was left holding the order's quantity as in transit, and cancelling it asked
for a manager. A member who started an empty receipt may cancel it themselves;
another member, a receipt with something counted, and every other document stay
a manager's to cancel.
"""

from __future__ import annotations

from decimal import Decimal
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
from app.modules.warehouse.models import DocumentLine
from app.modules.warehouse.tests.integration._documents import (
    confirm_document,
    create_document,
)

DOCUMENTS = '/api/v1/warehouse/documents'


def _member(h: ModuleTestHelper, org: Organization, email: str) -> Any:
    user = h.create_user(org, email=email, role='user')
    h.grant_permissions(user, ['warehouse:read', 'warehouse:write'])
    return user


def _started_receipt(
    client: TestClient,
    headers: dict[str, str],
    location: StorageLocation,
    partner: Partner,
    template: ProductTemplate,
) -> str:
    created = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(location.id),
            'lines': [
                {'product_template_id': str(template.id), 'expected_quantity': 1}
            ],
        },
    )
    doc_id = cast(str, created['id'])
    confirm_document(client, headers, doc_id)
    return doc_id


@pytest.mark.integration
class TestAnEmptyReceiptTheMemberStarted:
    def test_the_member_who_started_it_cancels_it(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        member = _member(h, doc_org, 'own-receipt@example.com')
        headers = h.get_auth_headers(member)
        doc_id = _started_receipt(
            client, headers, doc_target_location, doc_partner, doc_template
        )

        refused = client.patch(f'{DOCUMENTS}/{doc_id}/cancel', headers=headers)

        assert refused.status_code == status.HTTP_200_OK, refused.text
        body = refused.json()
        assert body['status'] == 'CANCELLED'
        assert body['cancelled_by'] == str(member.id)

    def test_another_member_cannot_cancel_it(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        starter = _member(h, doc_org, 'receipt-starter@example.com')
        other = _member(h, doc_org, 'receipt-other@example.com')
        doc_id = _started_receipt(
            client,
            h.get_auth_headers(starter),
            doc_target_location,
            doc_partner,
            doc_template,
        )

        refused = client.patch(
            f'{DOCUMENTS}/{doc_id}/cancel', headers=h.get_auth_headers(other)
        )

        assert refused.status_code == status.HTTP_403_FORBIDDEN, refused.text

    def test_a_receipt_with_something_counted_stays_manager_only(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        db_session: Session,
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        member = _member(h, doc_org, 'receipt-counted@example.com')
        headers = h.get_auth_headers(member)
        doc_id = _started_receipt(
            client, headers, doc_target_location, doc_partner, doc_template
        )
        line = (
            db_session.query(DocumentLine)
            .filter(DocumentLine.document_id == UUID(doc_id))
            .one()
        )
        line.done_quantity = Decimal('1')
        db_session.commit()

        refused = client.patch(f'{DOCUMENTS}/{doc_id}/cancel', headers=headers)

        assert refused.status_code == status.HTTP_403_FORBIDDEN, refused.text
