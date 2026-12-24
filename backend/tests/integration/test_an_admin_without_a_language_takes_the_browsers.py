"""An administrator made without a language is not pinned to English.

The terminal of a server names no language, so ``create-admin`` is given none.
The account says so (``preferred_language`` is null) until the first sign-in
stores the language of the browser. An instance that names a default language
of its own still gives it to the account.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.cli.commands_user import provision_admin
from app.core.public_api.users import _to_dto
from app.core.testing import auth_headers_for
from app.i18n import service as i18n_service
from app.models import user as user_model
from app.models.user import User

pytestmark = pytest.mark.integration


@pytest.fixture
def default_language(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> Iterator[str]:
    caches = (user_model.get_default_language, i18n_service.get_default_language)
    monkeypatch.setenv('DEFAULT_LANGUAGE', request.param)
    for cached in caches:
        cached.cache_clear()
    yield request.param
    for cached in caches:
        cached.cache_clear()


def _provision(db: Session, monkeypatch: pytest.MonkeyPatch, **options: str) -> User:
    monkeypatch.setattr('app.database.SessionLocal', lambda: db)
    monkeypatch.setattr(db, 'close', lambda: None)
    email = f'admin_{uuid.uuid4().hex[:8]}@example.com'
    provision_admin(email=email, password='Correct-Horse-7', **options)
    db.expire_all()
    return db.scalars(select(User).where(User.email == email)).one()


@pytest.mark.parametrize('default_language', ['en'], indirect=True)
def test_no_language_is_stored_and_the_first_choice_is_kept(
    db_session: Session,
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    default_language: str,
) -> None:
    admin = _provision(db_session, monkeypatch)
    assert admin.preferred_language is None
    # Modules are promised a language whatever the account says.
    assert _to_dto(admin).preferred_language == 'en'

    headers = auth_headers_for(admin)
    me = client.get('/api/v1/auth/me', headers=headers)
    assert me.status_code == 200, me.text
    assert me.json()['preferred_language'] is None

    saved = client.post(
        '/api/v1/auth/me/language', json={'language': 'pl'}, headers=headers
    )
    assert saved.status_code == 200, saved.text
    me = client.get('/api/v1/auth/me', headers=headers)
    assert me.json()['preferred_language'] == 'pl'


@pytest.mark.parametrize('default_language', ['de'], indirect=True)
def test_the_instances_own_default_is_given_to_the_account(
    db_session: Session, monkeypatch: pytest.MonkeyPatch, default_language: str
) -> None:
    assert _provision(db_session, monkeypatch).preferred_language == 'de'


@pytest.mark.parametrize('default_language', ['en'], indirect=True)
def test_a_language_named_is_stored_english_included(
    db_session: Session, monkeypatch: pytest.MonkeyPatch, default_language: str
) -> None:
    assert _provision(db_session, monkeypatch, lang='en').preferred_language == 'en'
