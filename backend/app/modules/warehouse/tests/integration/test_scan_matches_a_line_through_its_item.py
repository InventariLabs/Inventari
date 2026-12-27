"""A scan finds a line that names its stock record but not its product.

The document scanner builds a line from the record the picker held in the
hand, so the line carries ``item_id`` alone. Picking compared the scanned
product with the line's own ``product_template_id`` only, so scanning exactly
the right product answered "not in the document" and sent the picker down the
manual paths, while the session already knew the line's product through the
record. Receiving fell back to the line's stored barcode compared as a raw
string, which a UPC-A stored on the line never matched against the EAN-13 the
catalogue lookup had normalized.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import Any, cast

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_barcode import ProductBarcode
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.models import DocumentLine, WmsPickLine
from app.modules.warehouse.tests.integration._documents import (
    confirm_document,
    create_document,
)


def _create_document(
    client: TestClient,
    headers: dict[str, str],
    body: dict[str, Any],
) -> str:
    resp = create_document(client, headers, body)
    doc_id = cast(str, resp['id'])
    confirm_document(client, headers, doc_id)
    return doc_id


def _start(client: TestClient, headers: dict[str, str], doc_id: str, kind: str) -> str:
    resp = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/{kind}/start', headers=headers
    )
    assert resp.status_code == status.HTTP_201_CREATED, resp.text
    return cast(str, resp.json()['id'])


@pytest.mark.integration
class TestScanMatchesThroughTheItem:
    def test_a_picking_scan_finds_a_line_that_carries_only_its_item(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_source_location: StorageLocation,
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        doc_template: ProductTemplate,
        doc_stock_item: Item,
    ) -> None:
        doc_id = _create_document(
            client,
            doc_auth_headers,
            {
                'type': 'OUT',
                'partner_id': str(doc_partner.id),
                'source_location_id': str(doc_source_location.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [{'item_id': str(doc_stock_item.id), 'expected_quantity': 3}],
            },
        )
        session_id = _start(client, doc_auth_headers, doc_id, 'picking')

        resp = client.post(
            f'/api/v1/warehouse/documents/{doc_id}/picking/{session_id}/scan',
            headers=doc_auth_headers,
            json={'barcode': doc_template.barcode, 'quantity': 3},
        )

        assert resp.status_code == status.HTTP_200_OK, resp.text
        data = resp.json()
        assert data['status'] == 'picked'
        assert data['picked_quantity'] == 3.0
        assert data['session_complete'] is True

    def test_a_picking_scan_of_another_product_is_still_not_in_the_document(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        doc_org: Organization,
        doc_auth_headers: dict[str, str],
        doc_source_location: StorageLocation,
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        doc_stock_item: Item,
    ) -> None:
        other = h.create_template(
            doc_org, name='Other product', barcode='4006381333931'
        )
        doc_id = _create_document(
            client,
            doc_auth_headers,
            {
                'type': 'OUT',
                'partner_id': str(doc_partner.id),
                'source_location_id': str(doc_source_location.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [{'item_id': str(doc_stock_item.id), 'expected_quantity': 3}],
            },
        )
        session_id = _start(client, doc_auth_headers, doc_id, 'picking')

        resp = client.post(
            f'/api/v1/warehouse/documents/{doc_id}/picking/{session_id}/scan',
            headers=doc_auth_headers,
            json={'barcode': other.barcode, 'quantity': 1},
        )

        assert resp.status_code == status.HTTP_200_OK, resp.text
        assert resp.json()['status'] == 'not_in_document'

    def test_a_receiving_scan_finds_a_line_that_carries_only_its_item(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        doc_template: ProductTemplate,
        doc_stock_item: Item,
    ) -> None:
        doc_id = _create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [{'item_id': str(doc_stock_item.id), 'expected_quantity': 2}],
            },
        )
        session_id = _start(client, doc_auth_headers, doc_id, 'receiving')

        resp = client.post(
            f'/api/v1/warehouse/documents/{doc_id}/receiving/{session_id}/scan',
            headers=doc_auth_headers,
            json={'barcode': doc_template.barcode, 'quantity': 2},
        )

        assert resp.status_code == status.HTTP_200_OK, resp.text
        assert resp.json()['status'] == 'received'

    def test_a_receiving_scan_compares_the_stored_barcode_in_its_normalized_form(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        doc_org: Organization,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        template = h.create_template(doc_org, name='Imported', barcode='0012345678905')
        doc_id = _create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'name': 'Typed by hand',
                        'barcode': template.barcode,
                        'expected_quantity': 2,
                    }
                ],
            },
        )
        # A UPC-A written on the line by hand: the catalogue lookup turns the
        # scan into the EAN-13 form, so the raw comparison never matched.
        db_session.execute(
            update(DocumentLine)
            .where(DocumentLine.document_id == uuid.UUID(doc_id))
            .values(barcode='012345678905', product_template_id=None)
        )
        db_session.commit()
        session_id = _start(client, doc_auth_headers, doc_id, 'receiving')

        resp = client.post(
            f'/api/v1/warehouse/documents/{doc_id}/receiving/{session_id}/scan',
            headers=doc_auth_headers,
            json={'barcode': template.barcode, 'quantity': 2},
        )

        assert resp.status_code == status.HTTP_200_OK, resp.text
        assert resp.json()['status'] == 'received'


_NEW_PACKAGE_CODE = '5909990000012'


@pytest.mark.integration
class TestScanMatchesAnotherBarcodeOfTheTypedLinesProduct:
    """A line typed with a code no product had yet joins the product later.

    The code is added to a product under Other barcodes while the document is
    open. A scan of any of the product's barcodes is then a scan of the line.
    """

    @pytest.fixture
    def typed_document(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_source_location: StorageLocation,
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        doc_template: ProductTemplate,
        doc_stock_item: Item,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
    ) -> Callable[[str, bool], str]:
        def make(doc_type: str, known: bool) -> str:
            body: dict[str, Any] = {
                'type': doc_type,
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [{'item_id': str(doc_stock_item.id), 'expected_quantity': 2}],
            }
            if doc_type == 'OUT':
                body['source_location_id'] = str(doc_source_location.id)
            doc_id = _create_document(client, doc_auth_headers, body)
            # The line as typed: a code alone, neither a product nor a record.
            db_session.execute(
                update(DocumentLine)
                .where(DocumentLine.document_id == uuid.UUID(doc_id))
                .values(
                    barcode=_NEW_PACKAGE_CODE, product_template_id=None, item_id=None
                )
            )
            if known:
                db_session.add(
                    ProductBarcode(
                        organization_id=doc_template.organization_id,
                        template_id=doc_template.id,
                        barcode=_NEW_PACKAGE_CODE,
                    )
                )
            db_session.commit()
            return doc_id

        return make

    @pytest.mark.parametrize(
        ('doc_type', 'kind', 'done', 'already_done'),
        [
            ('OUT', 'picking', 'picked', 'already_picked'),
            ('IN', 'receiving', 'received', 'already_received'),
        ],
    )
    def test_the_main_code_finds_the_line_typed_with_a_further_one(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_template: ProductTemplate,
        db_session: Session,
        typed_document: Callable[[str, bool], str],
        doc_type: str,
        kind: str,
        done: str,
        already_done: str,
    ) -> None:
        doc_id = typed_document(doc_type, True)
        session_id = _start(client, doc_auth_headers, doc_id, kind)
        # A second line keeps the session open once the typed one is done.
        db_session.add(
            WmsPickLine(
                session_id=uuid.UUID(session_id),
                document_line_id=self._add_a_line(db_session, doc_id),
                pick_order=9,
                status='pending',
                picked_quantity=0,
                expected_quantity=1,
            )
        )
        db_session.commit()

        answers = [
            client.post(
                f'/api/v1/warehouse/documents/{doc_id}/{kind}/{session_id}/scan',
                headers=doc_auth_headers,
                json={'barcode': doc_template.barcode, 'quantity': 2},
            ).json()
            for _ in range(2)
        ]

        assert [a['status'] for a in answers] == [done, already_done]

    @staticmethod
    def _add_a_line(db_session: Session, doc_id: str) -> uuid.UUID:
        line = DocumentLine(
            document_id=uuid.UUID(doc_id),
            name='Something else',
            barcode='4006381333931',
            quantity=1,
            expected_quantity=1,
            done_quantity=0,
            line_number=2,
        )
        db_session.add(line)
        db_session.flush()
        return cast(uuid.UUID, line.id)

    @pytest.mark.parametrize(
        ('doc_type', 'kind'), [('OUT', 'picking'), ('IN', 'receiving')]
    )
    def test_a_typed_code_the_product_does_not_have_stays_unmatched(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_template: ProductTemplate,
        typed_document: Callable[[str, bool], str],
        doc_type: str,
        kind: str,
    ) -> None:
        doc_id = typed_document(doc_type, False)
        session_id = _start(client, doc_auth_headers, doc_id, kind)

        resp = client.post(
            f'/api/v1/warehouse/documents/{doc_id}/{kind}/{session_id}/scan',
            headers=doc_auth_headers,
            json={'barcode': doc_template.barcode, 'quantity': 2},
        )

        assert resp.status_code == status.HTTP_200_OK, resp.text
        assert resp.json()['status'] == 'not_in_document'
