"""A correction offers what the shelf can give, and says what holds it back.

A receipt line can execute more than its record still holds: goods were
issued, moved or held back since. The ceiling is the smaller of the
document's remainder and the line's record, and the line names the draft
that already holds part of it. A draft whose confirmation is refused stays
removable by the person who wrote it.
"""

from decimal import Decimal
from typing import Any, cast
from uuid import UUID

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)

DOCUMENTS = '/api/v1/warehouse/documents'


def _receipt(
    client: TestClient,
    headers: dict[str, str],
    partner: Partner,
    target: StorageLocation,
    template: ProductTemplate,
    *,
    quantity: str = '5',
    uom_id: str | None = None,
) -> dict[str, Any]:
    """A completed receipt, read back through the document endpoint."""
    line: dict[str, Any] = {
        'product_template_id': str(template.id),
        'expected_quantity': quantity,
    }
    if uom_id is not None:
        line['uom_id'] = uom_id
    created = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(target.id),
            'lines': [line],
        },
    )
    confirm_document(client, headers, created['id'])
    complete_document(client, headers, created['id'])
    read = client.get(f'{DOCUMENTS}/{created["id"]}', headers=headers)
    assert read.status_code == status.HTTP_200_OK, read.text
    return cast(dict[str, Any], read.json())


def _correct(
    client: TestClient,
    headers: dict[str, str],
    original: dict[str, Any],
    delta: str,
) -> Any:
    return client.post(
        '/api/v1/warehouse/corrections',
        headers=headers,
        json={
            'corrects_document_id': original['id'],
            'reason_code': 'DATA_ENTRY_ERROR',
            'lines': [
                {
                    'original_line_number': original['lines'][0]['line_number'],
                    'quantity_delta': delta,
                }
            ],
        },
    )


@pytest.mark.integration
class TestTheCeilingIsWhatTheShelfHolds:
    def test_a_kilogram_line_reports_what_its_gram_record_holds(
        self,
        client: TestClient,
        h: Any,
        doc_auth_headers: dict[str, str],
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        db_session: Session,
    ) -> None:
        # The product is kept in grams on the shelf; the receipt line is
        # written in kilograms, as the delivery note was.
        grams = h.get_uom('g')
        kilos = h.get_uom('kg')
        template = h.create_template(
            doc_org, name='Coffee beans', barcode='5907777123456', uom_id=str(grams.id)
        )
        receipt = _receipt(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            template,
            quantity='5',
            uom_id=str(kilos.id),
        )
        line = receipt['lines'][0]
        record = db_session.get(Item, UUID(line['item_id']))
        assert record is not None
        # Four fifths of the delivery left the shelf after the receipt.
        record.quantity = Decimal('3300')
        db_session.commit()

        read = client.get(f'{DOCUMENTS}/{receipt["id"]}', headers=doc_auth_headers)
        assert read.status_code == status.HTTP_200_OK, read.text
        line = read.json()['lines'][0]
        # 3.3 kg on the shelf, in the line's own unit — not 3300.
        assert Decimal(line['returnable_quantity']) == Decimal('3.3')
        assert Decimal(line['returnable_on_shelf']) == Decimal('3.3')

        refused = _correct(client, doc_auth_headers, receipt, '-4')
        assert refused.status_code == status.HTTP_400_BAD_REQUEST, refused.text
        assert refused.json()['detail']['code'] == 'DOCUMENT_CORRECTION_BELOW_ZERO', (
            refused.text
        )

    def test_the_line_names_the_draft_that_holds_it(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        receipt = _receipt(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
        )

        drafted = _correct(client, doc_auth_headers, receipt, '-2')
        assert drafted.status_code == status.HTTP_201_CREATED, drafted.text
        draft = drafted.json()
        assert draft['status'] == 'DRAFT'

        read = client.get(f'{DOCUMENTS}/{receipt["id"]}', headers=doc_auth_headers)
        assert read.status_code == status.HTTP_200_OK, read.text
        line = read.json()['lines'][0]
        assert Decimal(line['returnable_quantity']) == Decimal('3')
        assert line['returnable_held_by'] == {
            'id': draft['id'],
            'number': draft['number'],
            'type': 'CORRECTION',
            'status': 'DRAFT',
        }


@pytest.mark.integration
class TestARefusedDraftCanBeRemovedByItsAuthor:
    def test_a_member_deletes_the_correction_the_shelf_refused(
        self,
        client: TestClient,
        h: Any,
        doc_auth_headers: dict[str, str],
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        db_session: Session,
    ) -> None:
        receipt = _receipt(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
        )
        author = h.create_user(doc_org, email='corrector@example.com', role='user')
        h.grant_permissions(author, ['warehouse:read', 'warehouse:write'])
        authored = h.get_auth_headers(author)
        other = h.create_user(doc_org, email='other-member@example.com', role='user')
        h.grant_permissions(other, ['warehouse:read', 'warehouse:write'])

        drafted = _correct(client, authored, receipt, '-2')
        assert drafted.status_code == status.HTTP_201_CREATED, drafted.text
        draft = drafted.json()

        # Another member's draft stays a manager's to remove.
        refused_other = client.delete(
            f'{DOCUMENTS}/{draft["id"]}', headers=h.get_auth_headers(other)
        )
        assert refused_other.status_code == status.HTTP_403_FORBIDDEN

        # Something consumed the stock after the draft was written: the
        # confirmation now refuses the correction.
        record = db_session.get(Item, UUID(receipt['lines'][0]['item_id']))
        assert record is not None
        record.quantity = Decimal('1')
        db_session.commit()
        refused = client.patch(f'{DOCUMENTS}/{draft["id"]}/confirm', headers=authored)
        assert refused.status_code == status.HTTP_400_BAD_REQUEST, refused.text
        still_there = client.get(f'{DOCUMENTS}/{draft["id"]}', headers=authored)
        assert still_there.json()['status'] == 'DRAFT'

        removed = client.delete(f'{DOCUMENTS}/{draft["id"]}', headers=authored)
        assert removed.status_code == status.HTTP_204_NO_CONTENT, removed.text
        gone = client.get(f'{DOCUMENTS}/{draft["id"]}', headers=doc_auth_headers)
        assert gone.status_code == status.HTTP_404_NOT_FOUND, gone.text
