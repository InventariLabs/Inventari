"""The register accounts for every number it handed out.

A number that is confirmed or cancelled is listed with its status, so a gap in
the series is never silent. Only completed documents are money: the rest add
nothing to any total, on the screen or in the file.
"""

from __future__ import annotations

import csv
import io
from datetime import date
from typing import Any, cast

import pytest
from fastapi import status
from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.approvals.models import ApprovalWorkflow

from ._documents import (
    DOCUMENTS,
    complete_document,
    confirm_document,
    create_document,
)

pytestmark = pytest.mark.usefixtures('frozen_clock')

REGISTER = '/api/v1/warehouse/register'


@pytest.fixture
def numbers(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
) -> dict[str, str]:
    """One receipt each: completed, confirmed, cancelled and an unsent draft."""

    def draft() -> dict[str, Any]:
        return create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': '2',
                        'unit_price': '5.00',
                    }
                ],
            },
        )

    completed, confirmed, cancelled, unsent = draft(), draft(), draft(), draft()
    done = confirm_document(client, doc_auth_headers, completed['id'])
    complete_document(client, doc_auth_headers, completed['id'])
    waiting = confirm_document(client, doc_auth_headers, confirmed['id'])
    dropped = confirm_document(client, doc_auth_headers, cancelled['id'])
    response = client.patch(
        f'{DOCUMENTS}/{cancelled["id"]}/cancel', headers=doc_auth_headers
    )
    assert response.status_code == status.HTTP_200_OK, response.text
    return {
        'completed': done['number'],
        'confirmed': waiting['number'],
        'cancelled': dropped['number'],
        'unsent': unsent['number'],
    }


def _today() -> dict[str, str]:
    today = date.today().isoformat()
    return {'date_from': today, 'date_to': today}


def _get(
    client: TestClient, headers: dict[str, str], path: str, **params: Any
) -> dict[str, Any]:
    response = client.get(path, headers=headers, params={**_today(), **params})
    assert response.status_code == status.HTTP_200_OK, response.text
    return cast(dict[str, Any], response.json())


@pytest.mark.integration
class TestTheRegisterListsEveryNumberedDocument:
    def test_unfinished_and_cancelled_numbers_are_listed_with_their_status(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        numbers: dict[str, str],
    ) -> None:
        rows = _get(client, doc_auth_headers, f'{REGISTER}/rows', group_key='IN')[
            'items'
        ]

        assert {row['number']: row['status'] for row in rows} == {
            numbers['completed']: 'COMPLETED',
            numbers['confirmed']: 'CONFIRMED',
            numbers['cancelled']: 'CANCELLED',
        }
        money = {row['number']: row['total_net'] for row in rows}
        assert money == {
            numbers['completed']: '10.00',
            numbers['confirmed']: None,
            numbers['cancelled']: None,
        }

    def test_only_completed_documents_are_money(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        numbers: dict[str, str],
    ) -> None:
        data = _get(client, doc_auth_headers, f'{REGISTER}/summary')

        summary = data['summary']
        assert summary['total_documents'] == 3
        assert summary['documents_not_counted'] == 2
        assert summary['total_net'] == '10.00'
        (direction,) = summary['totals_by_direction']
        assert (direction['document_count'], direction['total_net']) == (1, '10.00')
        (group,) = data['groups']
        assert group['document_count'] == 3
        assert group['documents_not_counted'] == 2
        assert group['total_net'] == '10.00'

    def test_the_file_lists_them_and_its_amounts_add_up_to_the_totals(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        numbers: dict[str, str],
    ) -> None:
        response = client.get(REGISTER, headers=doc_auth_headers, params=_today())

        assert response.status_code == status.HTTP_200_OK, response.text
        rows = list(csv.DictReader(io.StringIO(response.text.lstrip('\ufeff'))))
        assert {
            (row['Document Number'], row['Status'], row['Net']) for row in rows
        } == {
            (numbers['completed'], 'Completed', '10.00'),
            (numbers['confirmed'], 'Confirmed', ''),
            (numbers['cancelled'], 'Cancelled', ''),
        }

    def test_a_status_asked_for_lists_and_counts_that_status_alone(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        numbers: dict[str, str],
    ) -> None:
        summary = _get(
            client, doc_auth_headers, f'{REGISTER}/summary', status='CONFIRMED'
        )['summary']

        assert summary['total_documents'] == 1
        assert summary['documents_not_counted'] == 0
        assert summary['total_net'] == '10.00'

    def test_a_document_waiting_for_approval_is_found_by_its_status(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        doc_template: ProductTemplate,
        # The workflow holds every receipt, so it comes after the ones that
        # were completed without it.
        numbers: dict[str, str],
        doc_approval_workflow: ApprovalWorkflow,
    ) -> None:
        draft = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': '5',
                        'unit_price': '50.00',
                    }
                ],
            },
        )
        held = confirm_document(client, doc_auth_headers, draft['id'])
        assert held['status'] == 'PENDING_APPROVAL'
        asked = {'status': 'PENDING_APPROVAL'}

        rows = _get(
            client, doc_auth_headers, f'{REGISTER}/rows', group_key='IN', **asked
        )['items']
        assert [(row['number'], row['status']) for row in rows] == [
            (held['number'], 'PENDING_APPROVAL')
        ]
        summary = _get(client, doc_auth_headers, f'{REGISTER}/summary', **asked)[
            'summary'
        ]
        assert summary['total_documents'] == 1
        assert summary['documents_not_counted'] == 0
        assert summary['total_net'] == '250.00'
        file = client.get(
            REGISTER, headers=doc_auth_headers, params={**_today(), **asked}
        )
        assert file.status_code == status.HTTP_200_OK, file.text
        lines = list(csv.DictReader(io.StringIO(file.text.lstrip('\ufeff'))))
        assert [line['Document Number'] for line in lines] == [held['number']]
