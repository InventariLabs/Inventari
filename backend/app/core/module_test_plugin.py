"""Pytest fixtures for tests marked ``@pytest.mark.module('name')``.

A test asking for one without the marker is skipped. Usage::

    @pytest.mark.module('equipment')
    def test_create_asset(module_client, module_auth_headers):
        resp = module_client.post(
            '/api/v1/equipment/assets',
            json={...},
            headers=module_auth_headers,
        )
        assert resp.status_code == 201
"""

from __future__ import annotations

import uuid
from typing import TYPE_CHECKING

import pytest

if TYPE_CHECKING:
    from collections.abc import Generator

    from fastapi.testclient import TestClient
    from sqlalchemy.orm import Session

    from app.models.organization import Organization
    from app.models.user import User

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _get_module_name(request: pytest.FixtureRequest) -> str:
    """The name given to the closest ``module`` marker; skips without one."""
    marker = request.node.get_closest_marker('module')
    if not marker:
        pytest.skip('Test is not marked with @pytest.mark.module — fixture unavailable')
    args = marker.args
    if not args:
        pytest.skip('@pytest.mark.module() requires a module name argument')
    return str(args[0])


# ---------------------------------------------------------------------------
# Core fixtures
# ---------------------------------------------------------------------------


@pytest.fixture
def module_org(
    request: pytest.FixtureRequest, db_session: Session
) -> Generator[Organization]:
    """Organization with the core modules and the marked module enabled."""
    from app.models.organization import Organization

    module_name = _get_module_name(request)
    org = Organization(
        name=f'{module_name.capitalize()} Test Org {uuid.uuid4().hex[:8]}',
        enabled_modules=['core', 'items', 'locations', 'categories', module_name],
    )
    db_session.add(org)
    db_session.commit()
    db_session.refresh(org)
    yield org


@pytest.fixture
def module_user(module_org: Organization, db_session: Session) -> Generator[User]:
    """Admin user in the ``module_org`` organization."""
    from app.models.user import User
    from app.services.auth_service import get_password_hash

    user = User(
        email=f'module_test_{uuid.uuid4().hex[:8]}@example.com',
        hashed_password=get_password_hash('testpassword123'),
        full_name='Module Test User',
        organization_id=module_org.id,
        role='admin',
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    yield user


@pytest.fixture
def module_auth_headers(module_user: User) -> dict[str, str]:
    """JWT ``Authorization`` headers for ``module_user``."""
    from app.services.token_service import create_access_token

    access_token = create_access_token(data={'sub': str(module_user.id)})
    return {'Authorization': f'Bearer {access_token}'}


@pytest.fixture
def module_client(client: TestClient) -> TestClient:
    """The root ``client``; pass ``module_auth_headers`` to authenticate."""
    return client
