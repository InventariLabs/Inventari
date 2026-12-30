"""The account that administers an installation cannot switch itself off.

Nobody else may unblock or reactivate it, so the doors that do either refuse
the caller's own id and leave the account usable.
"""

from __future__ import annotations

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.user import User

pytestmark = pytest.mark.integration


@pytest.fixture
def superuser(db_session: Session, test_user: User) -> User:
    test_user.is_superuser = True
    db_session.commit()
    return test_user


@pytest.mark.parametrize(
    ('door', 'code'),
    [
        ('block', 'CANNOT_BLOCK_YOURSELF'),
        ('activate', 'CANNOT_DEACTIVATE_YOURSELF'),
    ],
)
def test_a_superuser_is_refused_on_their_own_account(
    client: TestClient,
    db_session: Session,
    superuser: User,
    auth_headers: dict[str, str],
    door: str,
    code: str,
) -> None:
    response = client.post(
        f'/api/v1/users/{superuser.id}/{door}', headers=auth_headers, json={}
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert response.json()['detail']['code'] == code
    db_session.refresh(superuser)
    assert superuser.is_active
    assert not superuser.is_blocked


@pytest.mark.parametrize(
    ('door', 'flag', 'after'),
    [('block', 'is_blocked', True), ('activate', 'is_active', False)],
)
def test_a_superuser_still_shuts_another_account(
    client: TestClient,
    db_session: Session,
    h: ModuleTestHelper,
    superuser: User,
    auth_headers: dict[str, str],
    door: str,
    flag: str,
    after: bool,
) -> None:
    other = h.create_user(superuser.organization, email='other@example.com')

    response = client.post(
        f'/api/v1/users/{other.id}/{door}', headers=auth_headers, json={}
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    db_session.refresh(other)
    assert getattr(other, flag) is after
