"""A draft names its partner wherever documents are listed.

The name is frozen on a document when it is confirmed; until then it is the
partner's own, so the list and To do show who the document is with.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.models import Document

from ._documents import DOCUMENTS, create_document


def _draft(
    client: TestClient,
    headers: dict[str, str],
    location: StorageLocation,
    partner: Partner,
    template: ProductTemplate,
) -> dict[str, Any]:
    return create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(location.id),
            'lines': [
                {'product_template_id': str(template.id), 'expected_quantity': '2'}
            ],
        },
    )


@pytest.mark.integration
class TestADraftIsListedWithItsPartner:
    def test_the_documents_list_names_it_without_writing_it_down(
        self,
        client: TestClient,
        db_session: Session,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        doc_template: ProductTemplate,
    ) -> None:
        draft = _draft(
            client,
            doc_auth_headers,
            doc_target_location,
            doc_partner,
            doc_template,
        )

        response = client.get(DOCUMENTS, headers=doc_auth_headers)

        assert response.status_code == status.HTTP_200_OK, response.text
        (row,) = response.json()['items']
        assert row['partner_snapshot']['name'] == 'Acme Supplies'
        stored = db_session.get(Document, draft['id'])
        assert stored is not None
        db_session.refresh(stored)
        assert stored.partner_snapshot is None

    def test_to_do_names_it(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        doc_template: ProductTemplate,
    ) -> None:
        draft = _draft(
            client,
            doc_auth_headers,
            doc_target_location,
            doc_partner,
            doc_template,
        )

        response = client.get(
            '/api/v1/warehouse/todo',
            headers=doc_auth_headers,
            params={'date_to': '2099-01-01'},
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        (item,) = [
            item
            for item in response.json()['work_items']['items']
            if item['source_id'] == draft['id']
        ]
        assert item['subject'] == 'Acme Supplies'
