"""An attestation puts a question to everybody who holds something.

Launching one sends a link to every assignee in scope; cancelling one voids
every link already sitting in somebody's inbox. Both were acts nothing
outside this module could see -- the campaign screen showed a status, and
the organization log showed nothing at all, so "who asked the whole company
to confirm their kit, and when did we call it off" had no answer.

A campaign deleted before launch is the deletion case: it is a draft, so
there are no answers to preserve, and the record of what was set up goes
with it unless the log keeps it.
"""

from __future__ import annotations

import logging
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.organization import Organization

CAMPAIGNS_URL = '/api/v1/equipment/campaigns'


def _entries(db_session: Session, org_id: UUID) -> list[AuditLog]:
    return list(
        db_session.scalars(
            select(AuditLog)
            .where(
                AuditLog.organization_id == org_id,
                AuditLog.target_type == 'equipment_attestation',
            )
            .order_by(AuditLog.created_at.asc())
        ).all()
    )


def _checkout(client: TestClient, headers: dict[str, str], item_id: Any) -> None:
    response = client.post(
        '/api/v1/equipment/assignments',
        headers=headers,
        json={
            'item_id': str(item_id),
            'assigned_to_name': 'Alice',
            'assigned_to_email': 'alice@example.com',
        },
    )
    response.raise_for_status()


def _campaign(client: TestClient, headers: dict[str, str]) -> str:
    deadline = (datetime.now(UTC) + timedelta(days=14)).isoformat()
    response = client.post(
        CAMPAIGNS_URL,
        headers=headers,
        json={'name': 'Q3 attestation', 'deadline': deadline},
    )
    assert response.status_code == 201, response.text
    return str(response.json()['id'])


@pytest.mark.integration
class TestTheLogSeesAnAttestation:
    def test_setting_one_up_and_sending_it_out_are_two_entries(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_item: Item,
        db_session: Session,
    ) -> None:
        _checkout(client, eq_auth_headers, eq_item.id)
        campaign_id = _campaign(client, eq_auth_headers)

        launched = client.post(
            f'{CAMPAIGNS_URL}/{campaign_id}/launch', headers=eq_auth_headers
        )
        assert launched.status_code == 200, launched.text

        db_session.expire_all()
        created, sent = _entries(db_session, eq_org.id)
        assert created.action == 'CREATE'
        assert created.snapshot is not None
        assert created.snapshot['name'] == 'Q3 attestation'
        assert created.snapshot['status'] == 'DRAFT'
        # The journal summarises an entry by its first fields: what happened,
        # then to which campaign.
        assert list(created.snapshot)[:2] == ['event', 'name']
        assert created.snapshot['event'] == 'CAMPAIGN_CREATED'

        assert sent.action == 'UPDATE'
        assert sent.snapshot is not None
        assert sent.snapshot['old_status'] == 'DRAFT'
        assert sent.snapshot['new_status'] == 'ACTIVE'
        # How far it went: an attestation nobody could be reached about is a
        # different event from one that went to everybody.
        assert sent.snapshot['responses_created'] == 1
        assert list(sent.snapshot)[:2] == ['event', 'name']
        assert sent.snapshot['event'] == 'CAMPAIGN_LAUNCHED'
        assert 'scope_type' not in sent.snapshot
        assert 'deadline' not in sent.snapshot

    def test_calling_it_off_says_what_it_was(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_item: Item,
        db_session: Session,
    ) -> None:
        _checkout(client, eq_auth_headers, eq_item.id)
        campaign_id = _campaign(client, eq_auth_headers)
        client.post(f'{CAMPAIGNS_URL}/{campaign_id}/launch', headers=eq_auth_headers)

        cancelled = client.post(
            f'{CAMPAIGNS_URL}/{campaign_id}/cancel', headers=eq_auth_headers
        )
        assert cancelled.status_code == 200, cancelled.text

        db_session.expire_all()
        entry = _entries(db_session, eq_org.id)[-1]
        assert entry.snapshot is not None
        assert entry.snapshot['old_status'] == 'ACTIVE'
        assert entry.snapshot['new_status'] == 'CANCELLED'
        assert entry.snapshot['event'] == 'CAMPAIGN_CANCELLED'

    def test_deleting_a_draft_keeps_what_was_set_up(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        db_session: Session,
    ) -> None:
        campaign_id = _campaign(client, eq_auth_headers)

        deleted = client.delete(
            f'{CAMPAIGNS_URL}/{campaign_id}', headers=eq_auth_headers
        )
        assert deleted.status_code == 204, deleted.text

        db_session.expire_all()
        _created, removed = _entries(db_session, eq_org.id)
        assert removed.action == 'HARD_DELETE'
        assert removed.snapshot is not None
        assert removed.snapshot['name'] == 'Q3 attestation'
        assert removed.snapshot['deadline'] is not None
        assert removed.snapshot['event'] == 'CAMPAIGN_DELETED'

    @pytest.mark.usefixtures('frozen_clock')
    def test_the_deadline_is_the_day_that_was_entered(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        db_session: Session,
    ) -> None:
        eq_org.timezone = 'Europe/Warsaw'
        db_session.commit()
        day = (date.today() + timedelta(days=30)).isoformat()

        created = client.post(
            CAMPAIGNS_URL,
            headers=eq_auth_headers,
            json={'name': 'Winter', 'deadline': f'{day}T12:00:00+01:00'},
        )
        assert created.status_code == 201, created.text
        deleted = client.delete(
            f'{CAMPAIGNS_URL}/{created.json()["id"]}', headers=eq_auth_headers
        )
        assert deleted.status_code == 204, deleted.text

        db_session.expire_all()
        assert [
            entry.snapshot['deadline']
            for entry in _entries(db_session, eq_org.id)
            if entry.snapshot is not None
        ] == [day, day]


def _holders_token(
    client: TestClient,
    headers: dict[str, str],
    item_id: Any,
    db_session: Session,
) -> str:
    """Launch an attestation for one assignee and return their link's token."""
    from app.modules.equipment.models import AuditResponse

    _checkout(client, headers, item_id)
    campaign_id = _campaign(client, headers)
    client.post(f'{CAMPAIGNS_URL}/{campaign_id}/launch', headers=headers)
    db_session.expire_all()
    return str(db_session.scalars(select(AuditResponse.token)).one())


@pytest.mark.integration
class TestTheLogSeesAHoldersAnswer:
    """The holder's page has no session; the entry names the holder instead."""

    def test_confirming_names_the_holder_and_the_asset(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_item: Item,
        db_session: Session,
    ) -> None:
        token = _holders_token(client, eq_auth_headers, eq_item.id, db_session)

        answered = client.post(f'/public/equipment/attestation/{token}/confirm')
        assert answered.status_code == 200, answered.text

        db_session.expire_all()
        entry = _entries(db_session, eq_org.id)[-1]
        assert entry.user_id is None
        assert entry.action == 'UPDATE'
        assert entry.snapshot is not None
        assert entry.snapshot['answer'] == 'CONFIRMED'
        assert entry.snapshot['holder'] == 'Alice'
        assert entry.snapshot['holder_email'] == 'alice@example.com'
        # The row is about the campaign, by name, and says who answered so
        # the screen does not read it as an unknown user.
        assert entry.snapshot['name'] == 'Q3 attestation'
        assert entry.meta_data is not None
        assert entry.meta_data['actor'] == {
            'type': 'holder',
            'name': 'Alice',
            'email': 'alice@example.com',
        }
        # Names the asset the way every equipment entry does: a holder of two
        # laptops that share a name must be able to say which one.
        assert len(entry.snapshot['assets']) == 1
        assert entry.snapshot['assets'][0].startswith(eq_item.name)

        # The same link opened again answers nothing new.
        before = len(_entries(db_session, eq_org.id))
        client.post(f'/public/equipment/attestation/{token}/confirm')
        db_session.expire_all()
        assert len(_entries(db_session, eq_org.id)) == before

    def test_reporting_a_problem_says_what_and_why(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_item: Item,
        db_session: Session,
    ) -> None:
        token = _holders_token(client, eq_auth_headers, eq_item.id, db_session)

        answered = client.post(
            f'/public/equipment/attestation/{token}/dispute',
            json={'dispute_type': 'MISSING', 'reason': 'Left in the van'},
        )
        assert answered.status_code == 200, answered.text

        db_session.expire_all()
        entry = _entries(db_session, eq_org.id)[-1]
        assert entry.user_id is None
        assert entry.snapshot is not None
        assert entry.snapshot['answer'] == 'DISPUTED'
        assert entry.snapshot['dispute_type'] == 'MISSING'
        assert entry.snapshot['reason'] == 'Left in the van'
        assert entry.snapshot['holder'] == 'Alice'
        assert len(entry.snapshot['assets']) == 1
        assert entry.snapshot['assets'][0].startswith(eq_item.name)


@pytest.mark.integration
class TestTheAccessLogMasksTheAttestationKey:
    @pytest.mark.parametrize('action', ['open', 'confirm', 'dispute'])
    def test_the_key_never_reaches_the_access_log(
        self,
        action: str,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_item: Item,
        db_session: Session,
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        token = _holders_token(client, eq_auth_headers, eq_item.id, db_session)
        caplog.clear()
        with caplog.at_level(logging.INFO, logger='app.middleware'):
            if action == 'open':
                response = client.get(f'/public/equipment/attestation/{token}')
            elif action == 'confirm':
                response = client.post(f'/public/equipment/attestation/{token}/confirm')
            else:
                response = client.post(
                    f'/public/equipment/attestation/{token}/dispute',
                    json={'dispute_type': 'MISSING', 'reason': 'Left in the van'},
                )
        assert response.status_code == 200, response.text

        messages = [
            record.getMessage()
            for record in caplog.records
            if record.name == 'app.middleware'
        ]
        assert messages
        assert all(token not in message for message in messages)
        assert any(
            '/public/equipment/attestation/redacted' in message for message in messages
        )
