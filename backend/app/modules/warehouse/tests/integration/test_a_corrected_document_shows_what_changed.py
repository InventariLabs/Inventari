"""A corrected document says what changed and what the line stands at now.

A completed correction restates the original line, but the stored lines keep
what was first booked. The document read names the applied change and the
resulting quantity, and the corrections list names each correction's change
and what the line stands at after it.
"""

from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi import status
from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)

API = '/api/v1/warehouse'


def _receipt(
    client: TestClient,
    headers: dict[str, str],
    partner: Partner,
    target: StorageLocation,
    template: ProductTemplate,
    quantities: list[str],
) -> dict[str, Any]:
    """A completed receipt, read back through the document endpoint."""
    created = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(target.id),
            'lines': [
                {
                    'product_template_id': str(template.id),
                    'expected_quantity': quantity,
                }
                for quantity in quantities
            ],
        },
    )
    confirm_document(client, headers, created['id'])
    complete_document(client, headers, created['id'])
    read = client.get(f'{API}/documents/{created["id"]}', headers=headers)
    assert read.status_code == status.HTTP_200_OK, read.text
    return cast(dict[str, Any], read.json())


def _create_correction(
    client: TestClient,
    headers: dict[str, str],
    original_id: str,
    line_number: int,
    delta: str,
) -> dict[str, Any]:
    response = client.post(
        f'{API}/corrections',
        headers=headers,
        json={
            'corrects_document_id': original_id,
            'reason_code': 'WRONG_QUANTITY',
            'lines': [
                {
                    'original_line_number': line_number,
                    'quantity_delta': delta,
                }
            ],
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return cast(dict[str, Any], response.json())


def _read_document(
    client: TestClient, headers: dict[str, str], document_id: str
) -> dict[str, Any]:
    response = client.get(f'{API}/documents/{document_id}', headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    return cast(dict[str, Any], response.json())


def _list_corrections(
    client: TestClient, headers: dict[str, str], document_id: str
) -> list[dict[str, Any]]:
    response = client.get(f'{API}/documents/{document_id}/corrections', headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    return cast(list[dict[str, Any]], response.json()['items'])


@pytest.mark.integration
class TestACorrectedDocumentNamesWhatChanged:
    def test_a_completed_correction_restates_the_original_line(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
    ) -> None:
        original = _receipt(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
            ['50'],
        )
        line = original['lines'][0]
        assert Decimal(str(line['correction_delta'])) == Decimal('0')
        assert Decimal(str(line['corrected_quantity'])) == Decimal('50')

        correction = _create_correction(
            client,
            doc_auth_headers,
            original['id'],
            line['line_number'],
            '-45',
        )
        # A draft has not been applied, so the receipt still stands at 50;
        # the list names the change a draft proposes and no resulting figure.
        draft_read = _read_document(client, doc_auth_headers, original['id'])
        assert Decimal(str(draft_read['lines'][0]['corrected_quantity'])) == (
            Decimal('50')
        )
        draft_rows = _list_corrections(client, doc_auth_headers, original['id'])
        assert draft_rows[0]['status'] == 'DRAFT'
        assert Decimal(str(draft_rows[0]['lines'][0]['quantity_delta'])) == (
            Decimal('-45')
        )
        assert draft_rows[0]['lines'][0]['resulting_quantity'] is None

        confirm_document(client, doc_auth_headers, correction['id'])
        complete_document(client, doc_auth_headers, correction['id'])

        read = _read_document(client, doc_auth_headers, original['id'])
        read_line = read['lines'][0]
        # The read restates the booked line to what it stands at now and names
        # the completed correction's change beside it.
        assert Decimal(str(read_line['done_quantity'])) == Decimal('5')
        assert Decimal(str(read_line['correction_delta'])) == Decimal('-45')
        assert Decimal(str(read_line['corrected_quantity'])) == Decimal('5')

        rows = _list_corrections(client, doc_auth_headers, original['id'])
        assert rows[0]['status'] == 'COMPLETED'
        summary_line = rows[0]['lines'][0]
        assert summary_line['line_number'] == 1
        assert summary_line['name'] == line['name']
        assert Decimal(str(summary_line['quantity_delta'])) == Decimal('-45')
        assert Decimal(str(summary_line['resulting_quantity'])) == Decimal('5')

    def test_the_correction_row_names_the_original_line_number(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
    ) -> None:
        original = _receipt(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
            ['10', '20'],
        )
        correction = _create_correction(
            client, doc_auth_headers, original['id'], 2, '-5'
        )
        confirm_document(client, doc_auth_headers, correction['id'])
        complete_document(client, doc_auth_headers, correction['id'])

        read = _read_document(client, doc_auth_headers, original['id'])
        by_number = {line['line_number']: line for line in read['lines']}
        assert Decimal(str(by_number[1]['corrected_quantity'])) == Decimal('10')
        assert Decimal(str(by_number[2]['corrected_quantity'])) == Decimal('15')

        rows = _list_corrections(client, doc_auth_headers, original['id'])
        summary_line = rows[0]['lines'][0]
        # The correction's own line is numbered 1; the row belongs to the
        # original second line it restates.
        assert summary_line['line_number'] == 2
        assert Decimal(str(summary_line['resulting_quantity'])) == Decimal('15')

    def test_each_row_prints_what_the_line_stood_at_after_it(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
    ) -> None:
        original = _receipt(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
            ['50'],
        )
        first = _create_correction(client, doc_auth_headers, original['id'], 1, '-45')
        first_confirmed = confirm_document(client, doc_auth_headers, first['id'])
        complete_document(client, doc_auth_headers, first['id'])

        second = _create_correction(client, doc_auth_headers, original['id'], 1, '-2')
        second_confirmed = confirm_document(client, doc_auth_headers, second['id'])
        complete_document(client, doc_auth_headers, second['id'])

        read = _read_document(client, doc_auth_headers, original['id'])
        assert Decimal(str(read['lines'][0]['correction_delta'])) == Decimal('-47')
        assert Decimal(str(read['lines'][0]['corrected_quantity'])) == Decimal('3')

        rows = _list_corrections(client, doc_auth_headers, original['id'])
        by_number = {row['number']: row for row in rows}
        assert Decimal(
            str(by_number[first_confirmed['number']]['lines'][0]['resulting_quantity'])
        ) == Decimal('5')
        assert Decimal(
            str(by_number[second_confirmed['number']]['lines'][0]['resulting_quantity'])
        ) == Decimal('3')

    def test_an_undo_reversal_names_its_change_and_no_resulting_quantity(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
    ) -> None:
        """A reversal does not restate the line, so no row may count it."""
        original = _receipt(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
            ['5'],
        )
        undone = client.post(
            f'{API}/documents/{original["id"]}/undo', headers=doc_auth_headers
        )
        assert undone.status_code == status.HTTP_200_OK, undone.text
        assert undone.json()['status'] == 'COMPLETED'

        reversal_line = _list_corrections(client, doc_auth_headers, original['id'])[0][
            'lines'
        ][0]
        assert Decimal(str(reversal_line['quantity_delta'])) == Decimal('-5')
        assert reversal_line['resulting_quantity'] is None

        later = _create_correction(client, doc_auth_headers, original['id'], 1, '3')
        later_confirmed = confirm_document(client, doc_auth_headers, later['id'])
        complete_document(client, doc_auth_headers, later['id'])

        read = _read_document(client, doc_auth_headers, original['id'])
        rows = _list_corrections(client, doc_auth_headers, original['id'])
        by_number = {row['number']: row for row in rows}
        later_line = by_number[later_confirmed['number']]['lines'][0]
        assert Decimal(str(read['lines'][0]['corrected_quantity'])) == Decimal('8')
        assert Decimal(str(later_line['resulting_quantity'])) == Decimal('8')
