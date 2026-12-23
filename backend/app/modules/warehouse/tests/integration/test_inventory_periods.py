"""Integration tests for inventory period closure (month-end lock)."""

import uuid
from calendar import monthrange
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

import pytest
import time_machine
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError as SyncIntegrityError
from sqlalchemy.orm import Session

from app.core.testing import auth_headers_for
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.warehouse.tests.integration._documents import (
    DOCUMENTS,
    complete_document,
    confirm_document,
    create_document,
)

pytestmark = pytest.mark.usefixtures('frozen_clock')


@pytest.mark.integration
class TestInventoryPeriodClosure:
    """Tests for period closure and document workflow guards."""

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _create_doc(
        client: TestClient,
        auth_headers: dict[str, str],
        doc_type: str,
        partner_id: uuid.UUID,
        location_id: uuid.UUID,
        lines: list[dict[str, Any]],
        scheduled_date: str | None = None,
    ) -> str:
        payload = {
            'type': doc_type,
            'partner_id': str(partner_id),
            'lines': lines,
            'target_location_id': str(location_id),
        }
        if scheduled_date:
            payload['scheduled_date'] = scheduled_date
        resp = create_document(client, auth_headers, payload)
        data = resp
        assert isinstance(data, dict)
        doc_id = data['id']
        assert isinstance(doc_id, str)
        return doc_id

    @staticmethod
    def _confirm_and_complete(
        client: TestClient,
        auth_headers: dict[str, str],
        doc_id: str,
    ) -> None:
        confirm_document(client, auth_headers, doc_id)
        complete_document(client, auth_headers, doc_id)

    def test_a_draft_with_no_date_is_guarded_on_the_organizations_day(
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
        """At 22:30 UTC on 31 December Auckland is already in January, so a
        draft with no date belongs to the open month there. On the server's
        day it fell into December, which this test closes."""
        today = date.today()
        last_day = today.replace(day=monthrange(today.year, today.month)[1])
        frozen_clock.move_to(datetime.combine(last_day, time(22, 30), tzinfo=UTC))
        doc_org.timezone = 'Pacific/Auckland'
        db_session.commit()
        headers = auth_headers_for(doc_user)
        closed = client.post(
            f'/api/v1/warehouse/periods/{today.year}/{today.month}/close',
            headers=headers,
        )
        assert closed.status_code == status.HTTP_200_OK, closed.text

        response = client.post(
            DOCUMENTS,
            headers=headers,
            json={
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 1,
                        'done_quantity': 1,
                    }
                ],
            },
        )

        assert response.status_code == status.HTTP_201_CREATED, response.text

    # ------------------------------------------------------------------
    # Period CRUD
    # ------------------------------------------------------------------

    def test_close_period_success(
        self, client: TestClient, doc_auth_headers: dict[str, str]
    ) -> None:
        """Admin can close a period."""
        resp = client.post(
            '/api/v1/warehouse/periods/2026/5/close',
            headers=doc_auth_headers,
        )
        assert resp.status_code == status.HTTP_200_OK, resp.text
        data = resp.json()
        assert data['year'] == 2026
        assert data['month'] == 5
        assert data['closed_at'] is not None
        assert data['closed_by'] is not None

    def test_close_period_user_role_forbidden(
        self,
        client: TestClient,
        h: Any,
        doc_org: Any,
    ) -> None:
        """Only admin/manager can close inventory periods."""
        user = h.create_user(doc_org, email='period-user@example.com', role='user')
        headers = h.get_auth_headers(user)
        resp = client.post(
            '/api/v1/warehouse/periods/2026/11/close',
            headers=headers,
        )
        assert resp.status_code == status.HTTP_403_FORBIDDEN

    def test_reopen_period_user_role_forbidden(
        self,
        client: TestClient,
        h: Any,
        doc_org: Any,
    ) -> None:
        """Only admin/manager can reopen inventory periods."""
        user = h.create_user(doc_org, email='period-user2@example.com', role='user')
        headers = h.get_auth_headers(user)
        resp = client.post(
            '/api/v1/warehouse/periods/2026/11/reopen',
            headers=headers,
        )
        assert resp.status_code == status.HTTP_403_FORBIDDEN

    def test_unique_constraint_org_year_month(
        self,
        db_session: Session,
        doc_org: Any,
    ) -> None:
        """DB enforces one inventory period per (org, year, month).

        A UNIQUE constraint backstops the advisory lock.
        """
        from app.modules.warehouse.models import InventoryPeriod

        db_session.add(InventoryPeriod(organization_id=doc_org.id, year=2026, month=12))
        db_session.commit()

        db_session.add(InventoryPeriod(organization_id=doc_org.id, year=2026, month=12))
        with pytest.raises(SyncIntegrityError):
            db_session.commit()
        db_session.rollback()

    def test_close_same_period_twice_returns_409(
        self, client: TestClient, doc_auth_headers: dict[str, str]
    ) -> None:
        """Closing an already closed period returns 409."""
        client.post(
            '/api/v1/warehouse/periods/2026/6/close',
            headers=doc_auth_headers,
        )
        resp = client.post(
            '/api/v1/warehouse/periods/2026/6/close',
            headers=doc_auth_headers,
        )
        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text
        assert resp.json()['detail']['code'] == 'PERIOD_ALREADY_CLOSED'

    def test_reopen_period_success(
        self, client: TestClient, doc_auth_headers: dict[str, str]
    ) -> None:
        """Admin can reopen a closed period."""
        client.post(
            '/api/v1/warehouse/periods/2026/7/close',
            headers=doc_auth_headers,
        )
        resp = client.post(
            '/api/v1/warehouse/periods/2026/7/reopen',
            headers=doc_auth_headers,
        )
        assert resp.status_code == status.HTTP_200_OK, resp.text
        data = resp.json()
        # `closed_at` stays set here, so the evidence that the month was closed
        # is kept; the reopen is its own field.
        assert data['is_closed'] is False
        assert data['closed_at'] is not None
        assert data['reopened_at'] is not None

    def test_reopen_open_period_returns_409(
        self, client: TestClient, doc_auth_headers: dict[str, str]
    ) -> None:
        """Reopening an open period returns 409."""
        resp = client.post(
            '/api/v1/warehouse/periods/2026/8/reopen',
            headers=doc_auth_headers,
        )
        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text
        # Not PERIOD_CLOSED, which said the opposite of the sentence beside it.
        assert resp.json()['detail']['code'] == 'PERIOD_NOT_CLOSED'

    @pytest.mark.parametrize('action', ['close', 'reopen'])
    @pytest.mark.parametrize(
        ('year', 'month'),
        [(2026, 13), (2026, 0), (1999, 6), (2101, 6)],
    )
    def test_a_month_that_does_not_exist_is_refused_and_leaves_no_row(
        self,
        client: TestClient,
        db_session: Session,
        doc_auth_headers: dict[str, str],
        doc_org: Any,
        action: str,
        year: int,
        month: int,
    ) -> None:
        """The period row is made on its first touch, and nothing between the
        path and that insert asked whether the month exists: ``month=13``
        closed a thirteenth month. The year keeps the range the list's own
        filter takes."""
        from app.modules.warehouse.models import InventoryPeriod

        resp = client.post(
            f'/api/v1/warehouse/periods/{year}/{month}/{action}',
            headers=doc_auth_headers,
        )

        assert resp.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, resp.text
        rows = db_session.scalars(
            select(InventoryPeriod).where(InventoryPeriod.organization_id == doc_org.id)
        ).all()
        assert rows == []

    def test_the_refusals_reach_a_polish_reader_in_polish(
        self, client: TestClient, doc_auth_headers: dict[str, str]
    ) -> None:
        """The reader's language, on both period refusals, measured on the
        envelope the screen's toast prints. The server sentences follow the
        interface language, not a fixed English string."""
        pl = {'Accept-Language': 'pl', **doc_auth_headers}

        client.post('/api/v1/warehouse/periods/2026/9/close', headers=doc_auth_headers)
        resp = client.post('/api/v1/warehouse/periods/2026/9/close', headers=pl)
        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text
        detail = resp.json()['detail']
        assert detail['message'] == 'Okres wrzesień 2026 jest już zamknięty.'
        # The conflict envelope names the language it speaks, like the 400
        # path does — the stock-take refusal stamps `lang`, so the period
        # refusals do too.
        assert detail['lang'] == 'pl'

        resp = client.post('/api/v1/warehouse/periods/2026/9/reopen', headers=pl)
        assert resp.status_code == status.HTTP_200_OK, resp.text

        resp = client.post('/api/v1/warehouse/periods/2026/9/reopen', headers=pl)
        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text
        assert (
            resp.json()['detail']['message']
            == 'Okres wrzesień 2026 nie jest zamknięty.'
        )
        assert resp.json()['detail']['lang'] == 'pl'

        # The English reader keeps the English sentence.
        client.post(
            '/api/v1/warehouse/periods/2026/10/close',
            headers={**doc_auth_headers, 'Accept-Language': 'en'},
        )
        resp = client.post(
            '/api/v1/warehouse/periods/2026/10/close',
            headers={**doc_auth_headers, 'Accept-Language': 'en'},
        )
        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text
        assert (
            resp.json()['detail']['message'] == 'Period October 2026 is already closed.'
        )
        assert resp.json()['detail']['lang'] == 'en'

    def test_list_periods_returns_closed_and_open(
        self, client: TestClient, doc_auth_headers: dict[str, str]
    ) -> None:
        """List includes both closed and not-yet-closed periods."""
        client.post(
            '/api/v1/warehouse/periods/2026/9/close',
            headers=doc_auth_headers,
        )
        resp = client.get('/api/v1/warehouse/periods', headers=doc_auth_headers)
        assert resp.status_code == status.HTTP_200_OK, resp.text
        data = resp.json()['items']
        assert isinstance(data, list)
        closed = [p for p in data if p['year'] == 2026 and p['month'] == 9]
        assert len(closed) == 1
        assert closed[0]['closed_at'] is not None

    def test_list_periods_pages_past_twenty_four_months(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        db_session: Session,
        doc_org: Any,
    ) -> None:
        """The envelope counts and pages the whole collection, not a capped slice."""
        from app.modules.warehouse.models import InventoryPeriod

        for index in range(25):
            db_session.add(
                InventoryPeriod(
                    organization_id=doc_org.id,
                    year=2001 + index // 12,
                    month=index % 12 + 1,
                )
            )
        db_session.commit()

        resp = client.get(
            '/api/v1/warehouse/periods?limit=50', headers=doc_auth_headers
        )
        assert resp.status_code == status.HTTP_200_OK, resp.text
        body = resp.json()
        assert body['total'] == 25
        assert len(body['items']) == 25
        assert body['has_more'] is False

        resp = client.get(
            '/api/v1/warehouse/periods?limit=1&offset=24', headers=doc_auth_headers
        )
        body = resp.json()
        assert body['total'] == 25
        assert [(p['year'], p['month']) for p in body['items']] == [(2001, 1)]

    # ------------------------------------------------------------------
    # Workflow guards
    # ------------------------------------------------------------------

    def test_confirm_document_in_closed_period_blocked(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        """Confirming a document dated in a closed period is blocked."""
        # Dated March 2026, while March is still open — the month can no
        # longer be closed first, because creation is guarded too.
        doc_id = self._create_doc(
            client,
            doc_auth_headers,
            'IN',
            doc_partner.id,
            doc_target_location.id,
            [{'item_id': str(doc_item.id), 'expected_quantity': 5}],
            scheduled_date='2026-03-15',
        )
        # Close March 2026
        client.post(
            '/api/v1/warehouse/periods/2026/3/close',
            headers=doc_auth_headers,
        )
        resp = client.patch(
            f'/api/v1/warehouse/documents/{doc_id}/confirm', headers=doc_auth_headers
        )
        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text
        assert 'closed' in resp.json()['detail']['message'].lower()

    def test_complete_document_in_closed_period_blocked(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        """Completing a document dated in a closed period is blocked."""
        # Create and confirm document first
        doc_id = self._create_doc(
            client,
            doc_auth_headers,
            'IN',
            doc_partner.id,
            doc_target_location.id,
            [{'item_id': str(doc_item.id), 'expected_quantity': 5}],
            scheduled_date='2026-04-10',
        )
        client.patch(
            f'/api/v1/warehouse/documents/{doc_id}/confirm', headers=doc_auth_headers
        )
        # Close April 2026
        client.post(
            '/api/v1/warehouse/periods/2026/4/close',
            headers=doc_auth_headers,
        )
        # Try complete
        resp = client.patch(
            f'/api/v1/warehouse/documents/{doc_id}/complete',
            headers=doc_auth_headers,
            json={'complete_as_planned': True},
        )
        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text

    def test_cancel_document_in_closed_period_blocked(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        """Cancelling a document dated in a closed period is blocked."""
        doc_id = self._create_doc(
            client,
            doc_auth_headers,
            'IN',
            doc_partner.id,
            doc_target_location.id,
            [{'item_id': str(doc_item.id), 'expected_quantity': 5}],
            scheduled_date='2026-05-15',
        )
        client.patch(
            f'/api/v1/warehouse/documents/{doc_id}/confirm', headers=doc_auth_headers
        )
        # Close May 2026
        client.post(
            '/api/v1/warehouse/periods/2026/5/close',
            headers=doc_auth_headers,
        )
        resp = client.patch(
            f'/api/v1/warehouse/documents/{doc_id}/cancel', headers=doc_auth_headers
        )
        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text

    def test_update_document_in_closed_period_blocked(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        """Updating a document dated in a closed period is blocked."""
        doc_id = self._create_doc(
            client,
            doc_auth_headers,
            'IN',
            doc_partner.id,
            doc_target_location.id,
            [{'item_id': str(doc_item.id), 'expected_quantity': 5}],
            scheduled_date='2026-06-20',
        )
        # Close June 2026
        client.post(
            '/api/v1/warehouse/periods/2026/6/close',
            headers=doc_auth_headers,
        )
        resp = client.put(
            f'/api/v1/warehouse/documents/{doc_id}',
            headers=doc_auth_headers,
            json={'notes': 'changed'},
        )
        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text

    def test_a_draft_cannot_be_dated_into_a_closed_month(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        """Moving a draft's date into a closed month is refused at the edit.

        Creating a document there answers 409; the edit of the date answered
        200 and left a draft that could be neither confirmed nor changed.
        """
        doc_id = self._create_doc(
            client,
            doc_auth_headers,
            'IN',
            doc_partner.id,
            doc_target_location.id,
            [{'item_id': str(doc_item.id), 'expected_quantity': 5}],
            scheduled_date='2026-07-10',
        )
        client.post('/api/v1/warehouse/periods/2026/8/close', headers=doc_auth_headers)

        resp = client.put(
            f'/api/v1/warehouse/documents/{doc_id}',
            headers=doc_auth_headers,
            json={'scheduled_date': '2026-08-20'},
        )

        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text
        assert resp.json()['detail']['code'] == 'PERIOD_CLOSED'
        kept = client.get(
            f'/api/v1/warehouse/documents/{doc_id}', headers=doc_auth_headers
        ).json()
        assert kept['scheduled_date'].startswith('2026-07-10')

    def test_closing_names_the_documents_still_open_in_the_month(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        """The close dialog asks how many documents the lock would strand."""
        lines = [{'item_id': str(doc_item.id), 'expected_quantity': 5}]
        draft = self._create_doc(
            client,
            doc_auth_headers,
            'IN',
            doc_partner.id,
            doc_target_location.id,
            lines,
            scheduled_date='2026-09-05',
        )
        confirmed = self._create_doc(
            client,
            doc_auth_headers,
            'IN',
            doc_partner.id,
            doc_target_location.id,
            lines,
            scheduled_date='2026-09-12',
        )
        client.patch(
            f'/api/v1/warehouse/documents/{confirmed}/confirm',
            headers=doc_auth_headers,
        )
        done = self._create_doc(
            client,
            doc_auth_headers,
            'IN',
            doc_partner.id,
            doc_target_location.id,
            lines,
            scheduled_date='2026-09-14',
        )
        self._confirm_and_complete(client, doc_auth_headers, done)
        # A document of another month does not count.
        self._create_doc(
            client,
            doc_auth_headers,
            'IN',
            doc_partner.id,
            doc_target_location.id,
            lines,
            scheduled_date='2026-10-02',
        )

        resp = client.get(
            '/api/v1/warehouse/periods/2026/9/open-documents',
            headers=doc_auth_headers,
        )

        assert resp.status_code == status.HTTP_200_OK, resp.text
        body = resp.json()
        assert body['count'] == 2
        assert {d['id'] for d in body['documents']} == {draft, confirmed}
        assert {d['status'] for d in body['documents']} == {'DRAFT', 'CONFIRMED'}

    def test_the_open_documents_of_a_month_are_for_whoever_may_close_it(
        self, client: TestClient, h: Any, doc_org: Any
    ) -> None:
        user = h.create_user(doc_org, email='period-user3@example.com', role='user')
        resp = client.get(
            '/api/v1/warehouse/periods/2026/9/open-documents',
            headers=h.get_auth_headers(user),
        )
        assert resp.status_code == status.HTTP_403_FORBIDDEN

    # ------------------------------------------------------------------
    # Non-closed periods are fine
    # ------------------------------------------------------------------

    def test_confirm_document_in_open_period_allowed(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        """Confirming a document in an open period works fine."""
        # Close only February 2026
        client.post(
            '/api/v1/warehouse/periods/2026/2/close',
            headers=doc_auth_headers,
        )
        # July is open
        doc_id = self._create_doc(
            client,
            doc_auth_headers,
            'IN',
            doc_partner.id,
            doc_target_location.id,
            [{'item_id': str(doc_item.id), 'expected_quantity': 5}],
            scheduled_date='2026-07-10',
        )
        resp = client.patch(
            f'/api/v1/warehouse/documents/{doc_id}/confirm', headers=doc_auth_headers
        )
        assert resp.status_code == status.HTTP_200_OK, resp.text

    def test_full_workflow_after_reopening_period(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        """After reopening a period, documents can be processed again."""
        # Create document
        doc_id = self._create_doc(
            client,
            doc_auth_headers,
            'IN',
            doc_partner.id,
            doc_target_location.id,
            [{'item_id': str(doc_item.id), 'expected_quantity': 5}],
            scheduled_date='2026-08-15',
        )
        # Close August
        client.post(
            '/api/v1/warehouse/periods/2026/8/close',
            headers=doc_auth_headers,
        )
        # Blocked
        resp = client.patch(
            f'/api/v1/warehouse/documents/{doc_id}/confirm', headers=doc_auth_headers
        )
        assert resp.status_code == status.HTTP_409_CONFLICT

        # Reopen August
        client.post(
            '/api/v1/warehouse/periods/2026/8/reopen',
            headers=doc_auth_headers,
        )
        # Now works
        resp = client.patch(
            f'/api/v1/warehouse/documents/{doc_id}/confirm', headers=doc_auth_headers
        )
        assert resp.status_code == status.HTTP_200_OK

    # ------------------------------------------------------------------
    # A closed month refuses documents it does not yet have
    # ------------------------------------------------------------------

    def test_create_document_in_closed_period_blocked(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        """The dialog promises documents can no longer be *created*.

        The guard read the date off an existing document, so by definition it
        could not run before one existed: POST answered 201 and every later
        act on that document answered 409. The user got a document that was
        born unusable and only found out on the first thing they tried.
        """
        client.post(
            '/api/v1/warehouse/periods/2026/5/close',
            headers=doc_auth_headers,
        )

        resp = client.post(
            '/api/v1/warehouse/documents',
            headers=doc_auth_headers,
            json={
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [{'item_id': str(doc_item.id), 'expected_quantity': 5}],
                'scheduled_date': '2026-05-20',
            },
        )

        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text
        # The refusal names the month, so "change the date" is actionable.
        assert 'May 2026' in resp.text

    def test_a_one_press_post_in_a_closed_month_names_no_date_to_change(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        """The one-screen receipt has no date field to send the reader to."""
        today = datetime.now(UTC).date()
        client.post(
            f'/api/v1/warehouse/periods/{today.year}/{today.month}/close',
            headers=doc_auth_headers,
        )

        resp = client.post(
            '/api/v1/warehouse/documents/post',
            headers={**doc_auth_headers, 'Idempotency-Key': str(uuid.uuid4())},
            json={
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [{'item_id': str(doc_item.id), 'expected_quantity': 5}],
            },
        )

        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text
        assert 'who may reopen the period' in resp.text
        assert 'document date' not in resp.text

    def test_create_undated_document_in_closed_current_period_blocked(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_item: Item,
    ) -> None:
        """A document with no date of its own is dated today, and today counts."""
        today = datetime.now(UTC).date()
        client.post(
            f'/api/v1/warehouse/periods/{today.year}/{today.month}/close',
            headers=doc_auth_headers,
        )

        resp = client.post(
            '/api/v1/warehouse/documents',
            headers=doc_auth_headers,
            json={
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [{'item_id': str(doc_item.id), 'expected_quantity': 5}],
            },
        )

        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text


def _a_posted_issue_of_last_month(
    client: TestClient,
    headers: dict[str, str],
    item: Item,
    source: StorageLocation,
) -> tuple[str, date]:
    """A completed internal issue dated last month, and that date."""
    last_month = date.today().replace(day=1) - timedelta(days=1)
    document = create_document(
        client,
        headers,
        {
            'type': 'INTERNAL_OUT',
            'source_location_id': str(source.id),
            'scheduled_date': last_month.isoformat(),
            'lines': [{'item_id': str(item.id), 'expected_quantity': 1}],
        },
    )
    confirm_document(client, headers, document['id'])
    complete_document(client, headers, document['id'])
    return str(document['id']), last_month


def _close(client: TestClient, headers: dict[str, str], day: date) -> None:
    closed = client.post(
        f'/api/v1/warehouse/periods/{day.year}/{day.month}/close', headers=headers
    )
    assert closed.status_code == status.HTTP_200_OK, closed.text


@pytest.mark.integration
@pytest.mark.parametrize('closed', [False, True])
def test_a_copy_takes_today_only_when_the_originals_month_is_closed(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_stock_item: Item,
    doc_source_location: StorageLocation,
    closed: bool,
) -> None:
    original_id, last_month = _a_posted_issue_of_last_month(
        client, doc_auth_headers, doc_stock_item, doc_source_location
    )
    if closed:
        _close(client, doc_auth_headers, last_month)

    copy = client.post(f'{DOCUMENTS}/{original_id}/duplicate', headers=doc_auth_headers)

    assert copy.status_code == status.HTTP_201_CREATED, copy.text
    expected = date.today() if closed else last_month
    assert copy.json()['scheduled_date'] == expected.isoformat()


@pytest.mark.integration
def test_a_copy_refused_in_a_closed_current_month_asks_for_no_new_date(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_stock_item: Item,
    doc_source_location: StorageLocation,
) -> None:
    original_id, last_month = _a_posted_issue_of_last_month(
        client, doc_auth_headers, doc_stock_item, doc_source_location
    )
    _close(client, doc_auth_headers, last_month)
    _close(client, doc_auth_headers, date.today())

    refused = client.post(
        f'{DOCUMENTS}/{original_id}/duplicate', headers=doc_auth_headers
    )

    assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
    message = refused.json()['detail']['message']
    assert 'Change the document date' not in message
    assert 'reopen' in message
