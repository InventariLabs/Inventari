"""A document written without a date belongs to the organization's day.

The period guard, the register, the list, the work queue and the purge
blocker each answered "what day is this document for?" for themselves. An
undated one fell back to the server's UTC day, so a draft written just after
local midnight in Warsaw was accepted on the organization's new month and
then read as the previous, closed one: it could never be confirmed,
completed, edited or cancelled. Every reader now asks one rule.
"""

from __future__ import annotations

from calendar import monthrange
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

import pytest
import time_machine
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import auth_headers_for
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)
from app.modules.warehouse.tests.integration.test_a_correction_is_refused_before_a_closed_month import (
    _a_completed_receipt,
    _a_correction_body,
)
from app.modules.warehouse.tests.integration.test_opening_stock_lands_as_one_draft_receipt import (
    _row,
    _upload,
)

pytestmark = pytest.mark.usefixtures('frozen_clock')

API = '/api/v1/warehouse'
DOCUMENTS = f'{API}/documents'


def _close(client: TestClient, headers: dict[str, str], year: int, month: int) -> None:
    closed = client.post(
        f'{API}/periods/{year}/{month}/close',
        headers=headers,
    )
    assert closed.status_code == status.HTTP_200_OK, closed.text


def _last_day_of_this_month() -> date:
    """The server's last day, held relative to the clock the test runs on."""
    today = date.today()
    return today.replace(day=monthrange(today.year, today.month)[1])


def _an_instant_after_local_midnight(
    side: str,
) -> tuple[datetime, tuple[int, int], date]:
    """A moment the server's day and the organization's name different months.

    East of UTC the server is on the last day of its month while the
    organization has just entered the next one; west of UTC the server has
    entered the month while the organization is still on its last day. The
    closed month is the one the server's clock names.
    """
    last_day = _last_day_of_this_month()
    if side == 'east':
        at_utc = datetime.combine(last_day, time(23, 30), tzinfo=UTC)
        local_day = last_day + timedelta(days=1)
    else:
        at_utc = datetime.combine(last_day.replace(day=1), time(1, 0), tzinfo=UTC)
        local_day = last_day.replace(day=1) - timedelta(days=1)
    return at_utc, (last_day.year, last_day.month), local_day


def _create_draft(
    client: TestClient,
    headers: dict[str, str],
    partner_id: Any,
    location_id: Any,
    template_id: Any,
) -> str:
    created = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner_id),
            'target_location_id': str(location_id),
            'lines': [
                {
                    'product_template_id': str(template_id),
                    'expected_quantity': 1,
                    'done_quantity': 1,
                }
            ],
        },
    )
    return str(created['id'])


@pytest.mark.integration
class TestAnUndatedDocumentKeepsTheOrganizationsDay:
    @pytest.mark.parametrize(
        ('zone', 'side'),
        [
            pytest.param('Europe/Warsaw', 'east', id='east-of-utc'),
            pytest.param('America/New_York', 'west', id='west-of-utc'),
        ],
    )
    def test_a_draft_written_after_local_midnight_keeps_that_day_everywhere(
        self,
        client: TestClient,
        doc_user: User,
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        db_session: Session,
        frozen_clock: time_machine.Traveller,
        zone: str,
        side: str,
    ) -> None:
        """The closed month is the one the server's clock reads; the open one
        is where the organization is. Creation was accepted on the local day
        and confirmation read the server's, which sat in the closed month."""
        at_utc, closed_period, local_day = _an_instant_after_local_midnight(side)
        frozen_clock.move_to(at_utc)
        doc_org.timezone = zone
        db_session.commit()
        headers = auth_headers_for(doc_user)
        _close(client, headers, *closed_period)

        doc_id = _create_draft(
            client,
            headers,
            doc_partner.id,
            doc_target_location.id,
            doc_template.id,
        )

        local_month = client.get(
            f'{API}/periods/{local_day.year}/{local_day.month}/open-documents',
            headers=headers,
        )
        assert local_month.status_code == status.HTTP_200_OK, local_month.text
        assert doc_id in {row['id'] for row in local_month.json()['documents']}

        server_month = client.get(
            f'{API}/periods/{closed_period[0]}/{closed_period[1]}/open-documents',
            headers=headers,
        )
        assert server_month.status_code == status.HTTP_200_OK, server_month.text
        assert doc_id not in {row['id'] for row in server_month.json()['documents']}

        confirm_document(client, headers, doc_id)

        todo = client.get(
            f'{API}/todo',
            headers=headers,
            params={'date_to': local_day.isoformat(), 'limit': 200},
        )
        assert todo.status_code == status.HTTP_200_OK, todo.text
        task = next(
            (
                item
                for item in todo.json()['work_items']['items']
                if item['source_id'] == doc_id
            ),
            None,
        )
        assert task is not None, todo.text
        assert task['due_date'] == local_day.isoformat()

        complete_document(client, headers, doc_id)

        window = {'date_from': local_day.isoformat(), 'date_to': local_day.isoformat()}
        listed = client.get(DOCUMENTS, headers=headers, params=window)
        assert listed.status_code == status.HTTP_200_OK, listed.text
        assert doc_id in {row['id'] for row in listed.json()['items']}

        registered = client.get(
            f'{API}/register/rows',
            headers=headers,
            params={**window, 'group_by': 'type', 'group_key': 'IN'},
        )
        assert registered.status_code == status.HTTP_200_OK, registered.text
        rows = [row for row in registered.json()['items'] if row['id'] == doc_id]
        assert rows, registered.text
        assert rows[0]['date'] == local_day.isoformat()

    def test_a_correction_written_after_local_midnight_can_be_confirmed(
        self,
        client: TestClient,
        doc_user: User,
        doc_org: Organization,
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        db_session: Session,
        frozen_clock: time_machine.Traveller,
    ) -> None:
        """A correction carries no editable date. Written just after local
        midnight on 1 January it belongs to the open January; read on the
        server's 31 December it could never be confirmed."""
        receipt = _a_completed_receipt(
            client,
            auth_headers_for(doc_user),
            doc_partner,
            doc_target_location,
            doc_template,
        )
        at_utc, closed_period, _local_day = _an_instant_after_local_midnight('east')
        frozen_clock.move_to(at_utc)
        doc_org.timezone = 'Europe/Warsaw'
        db_session.commit()
        headers = auth_headers_for(doc_user)
        _close(client, headers, *closed_period)

        created = client.post(
            f'{API}/corrections',
            headers=headers,
            json=_a_correction_body(receipt['id']),
        )
        assert created.status_code == status.HTTP_201_CREATED, created.text

        confirmed = client.patch(
            f'{DOCUMENTS}/{created.json()["id"]}/confirm', headers=headers
        )
        assert confirmed.status_code == status.HTTP_200_OK, confirmed.text

    def test_an_opening_stock_sheet_written_after_local_midnight_can_be_posted(
        self,
        client: TestClient,
        doc_user: User,
        doc_org: Organization,
        doc_target_location: StorageLocation,
        db_session: Session,
        frozen_clock: time_machine.Traveller,
    ) -> None:
        """The sheet enters the open January just after local midnight; the
        server's closed December must not leave it a draft nobody can post."""
        at_utc, closed_period, _local_day = _an_instant_after_local_midnight('east')
        frozen_clock.move_to(at_utc)
        doc_org.timezone = 'Europe/Warsaw'
        db_session.commit()
        headers = auth_headers_for(doc_user)
        _close(client, headers, *closed_period)

        uploaded = _upload(
            client,
            headers,
            [_row('Mąka pszenna', 2, '3.00')],
            doc_target_location,
        )
        assert uploaded.status_code == status.HTTP_200_OK, uploaded.text
        doc_id = uploaded.json()['document_id']

        confirmed = client.patch(f'{DOCUMENTS}/{doc_id}/confirm', headers=headers)
        assert confirmed.status_code == status.HTTP_200_OK, confirmed.text
        completed = client.patch(
            f'{DOCUMENTS}/{doc_id}/complete',
            headers=headers,
            json={'complete_as_planned': True},
        )
        assert completed.status_code == status.HTTP_200_OK, completed.text
