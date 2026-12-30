"""An ISBN typed with the hyphens printed in a book is the code its barcode reads.

The warehouse screens and sheets take a typed code by their own doors: the
product search, the product added from it, a document line and an import.
"""

from __future__ import annotations

import json
import secrets
from typing import Any

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import create_document


def _isbn() -> tuple[str, str]:
    """A valid ISBN-13, as printed in a book and as its barcode reads."""
    body = f'978{secrets.randbelow(10**9):09d}'
    weighted = sum(int(d) * (3 if i % 2 else 1) for i, d in enumerate(body))
    digits = f'{body}{-weighted % 10}'
    printed = f'{digits[:3]}-{digits[3:5]}-{digits[5:9]}-{digits[9:12]}-{digits[12]}'
    return printed, digits


@pytest.fixture
def book(h: ModuleTestHelper, doc_org: Organization) -> tuple[ProductTemplate, str]:
    typed, scanned = _isbn()
    template = h.create_template(doc_org, name='A novel', barcode=scanned)
    return template, typed


@pytest.mark.integration
class TestAHyphenatedIsbnNamesTheProduct:
    def test_the_product_search_finds_it(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        book: tuple[ProductTemplate, str],
    ) -> None:
        template, typed = book

        found = client.get(
            '/api/v1/warehouse/product-search',
            headers=doc_auth_headers,
            params={'q': typed},
        )

        assert found.status_code == status.HTTP_200_OK, found.text
        assert [row['product_template_id'] for row in found.json()] == [
            str(template.id)
        ]

    def test_a_product_added_from_the_search_stores_the_digits(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_org: Organization,
        db_session: Session,
    ) -> None:
        typed, scanned = _isbn()

        added = client.post(
            '/api/v1/warehouse/product-search/quick-create',
            headers=doc_auth_headers,
            json={'name': 'Another novel', 'barcode': typed},
        )

        assert added.status_code == status.HTTP_201_CREATED, added.text
        stored = db_session.scalars(
            select(ProductTemplate.barcode).where(
                ProductTemplate.organization_id == doc_org.id,
                ProductTemplate.name == 'Another novel',
            )
        ).one()
        assert stored == scanned

    def test_a_document_line_names_the_product_by_it(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        book: tuple[ProductTemplate, str],
    ) -> None:
        template, typed = book

        document = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'target_location_id': str(doc_target_location.id),
                'lines': [{'name': 'Line', 'barcode': typed, 'expected_quantity': 1}],
            },
        )

        line = document['lines'][0]
        assert (line['name'], line['barcode']) == (template.name, template.barcode)

    def test_an_imported_sheet_finds_the_product(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        book: tuple[ProductTemplate, str],
    ) -> None:
        template, typed = book

        read = client.post(
            '/api/v1/warehouse/import/lines',
            headers=doc_auth_headers,
            files={'file': ('books.csv', f'isbn,qty\n{typed},3\n', 'text/csv')},
            data={
                'mapping_json': json.dumps({'barcode': 'isbn', 'quantity': 'qty'}),
                'type': 'IN',
            },
        )

        assert read.status_code == status.HTTP_200_OK, read.text
        body: dict[str, Any] = read.json()
        assert (body['matched'], body['unmatched']) == (1, 0), body
        assert body['lines'][0]['product_template_id'] == str(template.id)
