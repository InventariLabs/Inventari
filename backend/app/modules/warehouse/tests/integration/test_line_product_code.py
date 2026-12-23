"""The code a document line shows is the code a scan of it answers to.

A person with a carton in hand compares the code on it with the one on the
screen, so the document, the receiving session and the plan shown before the
receipt exists all give the same one, and scanning it finds the line.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    confirm_document,
    create_document,
)


def _line_code(client: TestClient, headers: dict[str, str], doc_id: str) -> str | None:
    read = client.get(f'/api/v1/warehouse/documents/{doc_id}', headers=headers)
    assert read.status_code == status.HTTP_200_OK, read.text
    code: str | None = read.json()['lines'][0]['product_code']
    return code


def _receipt(
    client: TestClient,
    headers: dict[str, str],
    target: StorageLocation,
    partner: Partner,
    line: dict[str, Any],
) -> str:
    created = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(target.id),
            'lines': [{'expected_quantity': 2, **line}],
        },
    )
    return str(created['id'])


@pytest.mark.integration
class TestLineProductCode:
    @pytest.mark.parametrize('barcode', ['5901234123457', None])
    def test_scanning_the_shown_code_finds_the_line(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        db_session: Session,
        doc_org: Organization,
        barcode: str | None,
    ) -> None:
        """The barcode where the product has one, its SKU where it has none."""
        sku = f'SKU-{uuid4().hex[:8].upper()}'
        template = ModuleTestHelper(db_session).create_template(
            doc_org, name=f'Rice {uuid4().hex[:6]}', barcode=barcode, sku=sku
        )
        doc_id = _receipt(
            client,
            doc_auth_headers,
            doc_target_location,
            doc_partner,
            {'product_template_id': str(template.id)},
        )
        confirm_document(client, doc_auth_headers, doc_id)

        code = _line_code(client, doc_auth_headers, doc_id)
        assert code == (barcode or sku)

        base = f'/api/v1/warehouse/documents/{doc_id}/receiving'
        started = client.post(f'{base}/start', headers=doc_auth_headers)
        assert started.status_code == status.HTTP_201_CREATED, started.text
        session = started.json()
        assert session['lines'][0]['product_code'] == code

        scan = client.post(
            f'{base}/{session["id"]}/scan',
            headers=doc_auth_headers,
            json={'barcode': code},
        )
        assert scan.status_code == status.HTTP_200_OK, scan.text
        assert scan.json()['status'] == 'received'
        assert scan.json()['line_id'] == session['lines'][0]['id']

    def test_a_code_changed_on_the_card_changes_on_the_line(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        db_session: Session,
        doc_org: Organization,
    ) -> None:
        """A scan asks the card of today, so the line does not show an old SKU."""
        template = ModuleTestHelper(db_session).create_template(
            doc_org, name=f'Sugar {uuid4().hex[:6]}', sku='OLD-SKU-1'
        )
        doc_id = _receipt(
            client,
            doc_auth_headers,
            doc_target_location,
            doc_partner,
            {'product_template_id': str(template.id)},
        )
        confirm_document(client, doc_auth_headers, doc_id)
        template.sku = 'NEW-SKU-1'
        db_session.commit()

        assert _line_code(client, doc_auth_headers, doc_id) == 'NEW-SKU-1'

    def test_a_line_without_a_product_shows_the_barcode_written_on_it(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
    ) -> None:
        doc_id = _receipt(
            client,
            doc_auth_headers,
            doc_target_location,
            doc_partner,
            {'name': 'Loose tea', 'barcode': '5900000000015'},
        )

        assert _line_code(client, doc_auth_headers, doc_id) == '5900000000015'

    def test_the_plan_before_the_receipt_gives_each_line_its_code(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        db_session: Session,
        doc_org: Organization,
    ) -> None:
        """Lines filled from an order know their product, not its code."""
        h = ModuleTestHelper(db_session)
        with_barcode = h.create_template(
            doc_org, name=f'Flour {uuid4().hex[:6]}', barcode='5900000000022'
        )
        with_sku = h.create_template(
            doc_org, name=f'Salt {uuid4().hex[:6]}', sku='SALT-1'
        )

        plan = client.post(
            '/api/v1/warehouse/putaway/preview',
            headers=doc_auth_headers,
            json={
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {'product_template_id': str(card.id), 'quantity': 1}
                    for card in (with_sku, with_barcode)
                ],
            },
        )

        assert plan.status_code == status.HTTP_200_OK, plan.text
        assert [line['product_code'] for line in plan.json()] == [
            'SALT-1',
            '5900000000022',
        ]
