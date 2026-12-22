"""A document number finds its document, and the list row carries its date.

A number names one document whenever it was filed, so the register's search
by number reads every date. The documents list filters by number alone, and
each of its rows states the day the register files the document under.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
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

pytestmark = pytest.mark.usefixtures('frozen_clock')

LAST_MONTH_DAYS = 45


@pytest.fixture
def receipts(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    doc_template: ProductTemplate,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """An old receipt and a recent one, whose notes quote the old number."""

    def receive(scheduled_date: str | None, notes: str) -> dict[str, Any]:
        draft = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'scheduled_date': scheduled_date,
                'notes': notes,
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': '2',
                    }
                ],
            },
        )
        confirmed = confirm_document(client, doc_auth_headers, draft['id'])
        complete_document(client, doc_auth_headers, draft['id'])
        return {'id': draft['id'], 'number': confirmed['number']}

    then = datetime.now(UTC).date() - timedelta(days=LAST_MONTH_DAYS)
    old = receive(then.isoformat(), 'first delivery')
    old['date'] = then.isoformat()
    recent = receive(None, f'the rest of {old["number"]}')
    return old, recent


def _today_window() -> dict[str, str]:
    today = datetime.now(UTC).date().isoformat()
    return {'date_from': today, 'date_to': today}


def _get(
    client: TestClient, headers: dict[str, str], path: str, params: dict[str, Any]
) -> Any:
    resp = client.get(f'/api/v1/warehouse/{path}', headers=headers, params=params)
    assert resp.status_code == status.HTTP_200_OK, resp.text
    return resp


@pytest.mark.integration
class TestANumberFindsItsDocument:
    def test_the_register_finds_a_number_outside_the_window(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        receipts: tuple[dict[str, Any], dict[str, Any]],
    ) -> None:
        old, _recent = receipts
        searched = {**_today_window(), 'number': f' {old["number"].lower()} '}

        summary = _get(client, doc_auth_headers, 'register/summary', searched).json()
        rows = _get(
            client,
            doc_auth_headers,
            'register/rows',
            {**searched, 'group_key': 'IN'},
        ).json()
        csv_file = _get(client, doc_auth_headers, 'register', searched)

        assert summary['summary']['total_documents'] == 1
        assert [row['number'] for row in rows['items']] == [old['number']]
        lines = csv_file.text.strip().splitlines()
        assert len(lines) == 2
        assert old['number'] in lines[1]
        assert 'register_search.csv' in csv_file.headers['content-disposition']

    def test_without_a_number_the_window_holds(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        receipts: tuple[dict[str, Any], dict[str, Any]],
    ) -> None:
        _old, recent = receipts

        rows = _get(
            client,
            doc_auth_headers,
            'register/rows',
            {**_today_window(), 'group_key': 'IN', 'number': '  '},
        ).json()

        assert [row['number'] for row in rows['items']] == [recent['number']]

    def test_the_list_filtered_by_number_reads_the_number_alone(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        receipts: tuple[dict[str, Any], dict[str, Any]],
    ) -> None:
        old, _recent = receipts

        rows = _get(
            client, doc_auth_headers, 'documents', {'number': old['number']}
        ).json()['items']

        assert [row['id'] for row in rows] == [old['id']]

    def test_a_list_row_states_the_day_it_is_filed_under(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        receipts: tuple[dict[str, Any], dict[str, Any]],
    ) -> None:
        old, recent = receipts

        rows = _get(client, doc_auth_headers, 'documents', {}).json()['items']

        days = {row['id']: row['document_date'] for row in rows}
        assert days == {
            cast(str, old['id']): old['date'],
            cast(str, recent['id']): datetime.now(UTC).date().isoformat(),
        }
