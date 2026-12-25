"""An assistant never approves or rejects, whatever a workflow says.

It cannot be named as an approver, and a workflow that names one anyway — a
row written by another path — still gets no decision from it. It can be named
among those whose submissions a workflow holds, like a person.
"""

from typing import Any

import pytest
from fastapi import status
from sqlalchemy import select, update
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.role import Role, UserRole
from app.models.user import User
from app.modules.approvals.models import ApprovalWorkflow

BASE = '/api/v1/approvals'
TARGET = '00000000-0000-4000-8000-000000000001'


@pytest.fixture
def approval_org(h: ModuleTestHelper) -> Any:
    return h.create_org('Assistant Approvals', ['core', 'approvals', 'api_keys'])


@pytest.fixture
def assistant(client: TestClient, approval_auth2: dict[str, str]) -> dict[str, Any]:
    added = client.post(
        '/api/v1/api-keys/assistants',
        headers=approval_auth2,
        json={'name': 'n8n', 'role': 'user'},
    )
    assert added.status_code == status.HTTP_201_CREATED, added.text
    account: dict[str, Any] = added.json()
    return account


def _grant(db: Session, org_id: Any, assistant_id: str, grants: list[str]) -> None:
    """Write a role straight onto the assistant, past what the API would allow."""
    role = Role(organization_id=org_id, name='Approvers', permissions=grants)
    db.add(role)
    db.flush()
    account = db.scalar(select(User).where(User.id == assistant_id))
    assert account is not None
    db.add(UserRole(user_id=account.id, role_id=role.id))
    db.commit()


def _naming(payload: dict[str, Any], assistant_id: str) -> dict[str, Any]:
    stage = {**payload['stages'][0], 'approver_user_ids': [assistant_id]}
    return {**payload, 'stages': [stage]}


@pytest.mark.integration
class TestAnAssistantNeverDecides:
    def test_it_cannot_be_named_as_an_approver(
        self,
        client: TestClient,
        approval_auth2: dict[str, str],
        assistant: dict[str, Any],
        single_stage_workflow_payload: dict[str, Any],
    ) -> None:
        assistant_id = assistant['assistant']['id']

        created = client.post(
            f'{BASE}/workflows',
            headers=approval_auth2,
            json=_naming(single_stage_workflow_payload, assistant_id),
        )
        open_stage = client.post(
            f'{BASE}/workflows',
            headers=approval_auth2,
            json=single_stage_workflow_payload,
        ).json()
        changed = client.patch(
            f'{BASE}/workflows/{open_stage["id"]}',
            headers=approval_auth2,
            json=_naming(single_stage_workflow_payload, assistant_id),
        )

        for refused in (created, changed):
            assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
            assert refused.json()['detail']['code'] == 'APPROVAL_ASSISTANT_APPROVER'
        approvers = client.get(f'{BASE}/workflows/approvers', headers=approval_auth2)
        assert assistant_id not in approvers.text

    def test_it_is_named_among_those_whose_submissions_are_held(
        self,
        client: TestClient,
        approval_auth2: dict[str, str],
        assistant: dict[str, Any],
        single_stage_workflow_payload: dict[str, Any],
    ) -> None:
        scope = {
            'everyone': False,
            'user_ids': [assistant['assistant']['id']],
            'role_ids': [],
        }

        created = client.post(
            f'{BASE}/workflows',
            headers=approval_auth2,
            json={**single_stage_workflow_payload, 'requester_scope': scope},
        )

        assert created.status_code == status.HTTP_201_CREATED, created.text
        listed = client.get(f'{BASE}/workflows', headers=approval_auth2).json()['items']
        assert [r['name'] for r in listed[0]['requesters']] == ['n8n (assistant)']

    @pytest.mark.parametrize('verb', ['approve', 'reject'])
    def test_a_stage_naming_it_anyway_takes_no_decision_from_it(
        self,
        client: TestClient,
        db_session: Session,
        approval_org: Any,
        approval_auth2: dict[str, str],
        requester_auth: dict[str, str],
        assistant: dict[str, Any],
        single_stage_workflow_payload: dict[str, Any],
        verb: str,
    ) -> None:
        # Enough for a person named on a stage to decide it.
        _grant(
            db_session,
            approval_org.id,
            assistant['assistant']['id'],
            ['approvals:read'],
        )
        workflow = client.post(
            f'{BASE}/workflows',
            headers=approval_auth2,
            json=single_stage_workflow_payload,
        ).json()
        raised = client.post(
            f'{BASE}/requests',
            headers=requester_auth,
            json={'target_type': 'document', 'target_id': TARGET},
        ).json()
        # Past the door that refuses it: the row says the assistant decides.
        stages = _naming(single_stage_workflow_payload, assistant['assistant']['id'])
        db_session.execute(
            update(ApprovalWorkflow)
            .where(ApprovalWorkflow.id == workflow['id'])
            .values(stages=stages['stages'])
        )
        db_session.commit()

        decided = client.post(
            f'{BASE}/requests/{raised["id"]}/{verb}',
            headers={'X-API-Key': assistant['key']['raw_key']},
            json={},
        )

        assert decided.status_code == status.HTTP_400_BAD_REQUEST, decided.text
        code = decided.json()['detail']['code']
        assert code == 'APPROVAL_ASSISTANT_CANNOT_DECIDE'
        still = client.get(f'{BASE}/requests/{raised["id"]}', headers=approval_auth2)
        assert still.json()['status'] == 'PENDING'
        # Nor is it counted as somebody the request is waiting on.
        assert still.json()['solvable'] is False

    def test_an_approving_role_forced_onto_it_decides_nothing(
        self,
        client: TestClient,
        db_session: Session,
        approval_org: Any,
        approval_auth2: dict[str, str],
        requester_auth: dict[str, str],
        assistant: dict[str, Any],
        single_stage_workflow_payload: dict[str, Any],
    ) -> None:
        client.post(
            f'{BASE}/workflows',
            headers=approval_auth2,
            json=single_stage_workflow_payload,
        )
        raised = client.post(
            f'{BASE}/requests',
            headers=requester_auth,
            json={'target_type': 'document', 'target_id': TARGET},
        ).json()
        _grant(
            db_session,
            approval_org.id,
            assistant['assistant']['id'],
            ['approvals:read', 'approvals:approve'],
        )

        decided = client.post(
            f'{BASE}/requests/{raised["id"]}/approve',
            headers={'X-API-Key': assistant['key']['raw_key']},
            json={},
        )

        assert decided.status_code == status.HTTP_403_FORBIDDEN, decided.text
