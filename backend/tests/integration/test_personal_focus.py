"""A member's own focus module: it hides, and switches nothing on or off."""

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import auth_headers_for
from app.models.organization import Organization
from app.models.user import User
from app.services.token_service import get_password_hash

MINE = '/api/v1/modules/focus/mine'

ENABLED = ['core', 'items', 'locations', 'categories', 'stats', 'recipes', 'equipment']


def _headers_for_new_user(
    db_session: Session, organization: Organization | None, role: str, name: str
) -> dict[str, str]:
    user = User(
        email=f'{name}@example.com',
        hashed_password=get_password_hash('memberpass'),
        full_name=name,
        organization_id=organization.id if organization else None,
        role=role,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return auth_headers_for(user)


@pytest.fixture
def focus_org(db_session: Session) -> Organization:
    org = Organization(name='Own Focus Org', enabled_modules=list(ENABLED))
    db_session.add(org)
    db_session.commit()
    db_session.refresh(org)
    return org


@pytest.fixture
def member(db_session: Session, focus_org: Organization) -> dict[str, str]:
    return _headers_for_new_user(db_session, focus_org, 'user', 'own_focus_member')


@pytest.fixture
def admin(db_session: Session, focus_org: Organization) -> dict[str, str]:
    return _headers_for_new_user(db_session, focus_org, 'admin', 'own_focus_admin')


def _choose(client: TestClient, headers: dict[str, str], module: str | None) -> None:
    response = client.put(MINE, json={'focus_module': module}, headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json() == {'focus_module': module}


def _chosen(client: TestClient, headers: dict[str, str]) -> str | None:
    response = client.get(MINE, headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    return response.json()['focus_module']


@pytest.mark.integration
class TestOwnFocus:
    @pytest.mark.parametrize('role', ['viewer', 'user', 'admin'])
    def test_any_member_sets_reads_and_clears_their_own_focus(
        self,
        client: TestClient,
        db_session: Session,
        focus_org: Organization,
        role: str,
    ) -> None:
        headers = _headers_for_new_user(db_session, focus_org, role, 'own_focus')
        assert _chosen(client, headers) is None

        _choose(client, headers, 'equipment')
        assert _chosen(client, headers) == 'equipment'

        _choose(client, headers, None)
        assert _chosen(client, headers) is None

    def test_one_members_choice_leaves_anothers_alone(
        self,
        client: TestClient,
        member: dict[str, str],
        admin: dict[str, str],
    ) -> None:
        _choose(client, member, 'equipment')
        _choose(client, admin, 'recipes')

        assert _chosen(client, member) == 'equipment'
        assert _chosen(client, admin) == 'recipes'

    def test_choosing_and_clearing_switches_no_module(
        self,
        client: TestClient,
        member: dict[str, str],
        db_session: Session,
        focus_org: Organization,
    ) -> None:
        for module in ('equipment', None):
            _choose(client, member, module)

            db_session.refresh(focus_org)
            assert focus_org.enabled_modules == ENABLED
            assert focus_org.focus_module is None
            assert focus_org.pre_focus_enabled_modules is None

    @pytest.mark.parametrize(
        ('module', 'code'),
        [
            ('warehouse', 'focus_module_not_allowed'),
            ('no_such_module', 'unknown_module'),
            ('items', 'focus_module_always_on'),
        ],
    )
    def test_a_module_that_cannot_be_chosen_is_refused_with_a_reason(
        self,
        client: TestClient,
        member: dict[str, str],
        module: str,
        code: str,
    ) -> None:
        _choose(client, member, 'equipment')

        response = client.put(MINE, json={'focus_module': module}, headers=member)

        assert response.status_code == status.HTTP_409_CONFLICT, response.text
        assert response.json()['detail']['code'] == code
        assert module in response.json()['detail']['message']
        assert _chosen(client, member) == 'equipment'

    def test_a_request_that_names_no_choice_is_refused(
        self, client: TestClient, member: dict[str, str]
    ) -> None:
        """Clearing takes an explicit null: an empty body clears nothing."""
        _choose(client, member, 'equipment')

        response = client.put(MINE, json={}, headers=member)

        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
        assert _chosen(client, member) == 'equipment'

    def test_a_module_the_admin_disables_reads_back_as_no_focus(
        self,
        client: TestClient,
        member: dict[str, str],
        admin: dict[str, str],
    ) -> None:
        _choose(client, member, 'equipment')

        def switch(enabled: bool) -> None:
            response = client.post(
                '/api/v1/modules/toggle',
                json={'module_name': 'equipment', 'enabled': enabled},
                headers=admin,
            )
            assert response.status_code == status.HTTP_200_OK, response.text

        switch(False)
        assert _chosen(client, member) is None

        switch(True)
        assert _chosen(client, member) == 'equipment'

    def test_an_organization_focus_overrides_a_choice_outside_it(
        self,
        client: TestClient,
        member: dict[str, str],
        admin: dict[str, str],
    ) -> None:
        _choose(client, member, 'equipment')
        _choose(client, admin, 'recipes')

        entered = client.post(
            '/api/v1/modules/focus', json={'module_name': 'recipes'}, headers=admin
        )
        assert entered.status_code == status.HTTP_200_OK, entered.text

        assert _chosen(client, member) is None
        assert _chosen(client, admin) == 'recipes'

        refused = client.put(MINE, json={'focus_module': 'equipment'}, headers=member)
        assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
        assert refused.json()['detail']['code'] == 'already_in_focus'
        assert 'recipes' in refused.json()['detail']['message']
        _choose(client, member, 'recipes')
        _choose(client, member, None)

    def test_leaving_an_organization_focus_brings_the_stored_choice_back(
        self,
        client: TestClient,
        member: dict[str, str],
        admin: dict[str, str],
    ) -> None:
        _choose(client, member, 'equipment')
        client.post(
            '/api/v1/modules/focus', json={'module_name': 'recipes'}, headers=admin
        )
        assert _chosen(client, member) is None

        left = client.delete('/api/v1/modules/focus', headers=admin)
        assert left.status_code == status.HTTP_200_OK, left.text

        assert _chosen(client, member) == 'equipment'

    def test_an_account_without_an_organization_is_refused(
        self, client: TestClient, db_session: Session
    ) -> None:
        loner = _headers_for_new_user(db_session, None, 'user', 'own_focus_loner')

        assert client.get(MINE, headers=loner).status_code == status.HTTP_403_FORBIDDEN
        written = client.put(MINE, json={'focus_module': None}, headers=loner)
        assert written.status_code == status.HTTP_403_FORBIDDEN
