"""The date a provider's client secret expires: kept, and warned about."""

from __future__ import annotations

import asyncio
from datetime import UTC, date, datetime, timedelta
from typing import Any
from unittest.mock import MagicMock

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app._lifespan import _register_background_jobs
from app.core import db_facade
from app.core.testing import auth_headers_for
from app.models.notification import Notification
from app.models.sign_in_provider import SignInProvider
from app.models.user import User
from app.services import oidc_client, sign_in_provider_service

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

ADMIN = '/api/v1/admin/sign-in-provider'


@pytest.fixture(autouse=True)
def provider_answers(monkeypatch: pytest.MonkeyPatch) -> None:
    async def accepted(*_: Any) -> None:
        return None

    monkeypatch.setattr(oidc_client, 'check_connection_async', accepted)


@pytest.fixture
def superuser(db_session, test_user) -> User:
    test_user.is_superuser = True
    test_user.preferred_language = 'pl'
    db_session.commit()
    return test_user


def _save(client, admin: User, **changes) -> dict[str, Any]:
    given = {
        'name': 'Company login',
        'issuer': 'https://login.microsoftonline.com/0b1c/v2.0',
        'client_id': 'inventari',
        'client_secret': 'first-secret',
        'is_enabled': True,
    } | changes
    answer = client.put(ADMIN, json=given, headers=auth_headers_for(admin))
    assert answer.status_code == 200, answer.text
    return answer.json()


def _today() -> date:
    return datetime.now(UTC).date()


def _in_days(days: int) -> str:
    return (_today() + timedelta(days=days)).isoformat()


class TestTheDateIsKept:
    def test_it_is_saved_and_read_back(self, client, superuser):
        saved = _save(client, superuser, client_secret_expires_on=_in_days(90))
        assert saved['client_secret_expires_on'] == _in_days(90)

        read = client.get(ADMIN, headers=auth_headers_for(superuser)).json()
        assert read['client_secret_expires_on'] == _in_days(90)

    @pytest.mark.parametrize('given', [None, 'first-secret'])
    def test_a_save_that_keeps_the_secret_keeps_the_date(
        self, client, superuser, given
    ):
        _save(client, superuser, client_secret_expires_on=_in_days(90))

        saved = _save(client, superuser, client_secret=given, name='Work account')

        assert saved['client_secret_expires_on'] == _in_days(90)

    def test_a_new_secret_clears_it(self, client, superuser):
        _save(client, superuser, client_secret_expires_on=_in_days(90))

        saved = _save(client, superuser, client_secret='second-secret')

        assert saved['client_secret_expires_on'] is None

    def test_a_new_secret_takes_the_date_given_with_it(self, client, superuser):
        _save(client, superuser, client_secret_expires_on=_in_days(90))

        saved = _save(
            client,
            superuser,
            client_secret='second-secret',
            client_secret_expires_on=_in_days(720),
        )

        assert saved['client_secret_expires_on'] == _in_days(720)

    def test_it_can_be_taken_away(self, client, superuser):
        _save(client, superuser, client_secret_expires_on=_in_days(90))

        saved = _save(
            client, superuser, client_secret=None, client_secret_expires_on=None
        )

        assert saved['client_secret_expires_on'] is None


class TestTheAdministratorsAreWarned:
    @pytest.fixture
    def check(self, db_session, async_engine_fixture, monkeypatch):
        """Run the hourly job; every notification there is afterwards."""
        monkeypatch.setattr(
            db_facade,
            'AsyncSessionLocal',
            async_sessionmaker(async_engine_fixture, expire_on_commit=False),
        )

        def run() -> list[Notification]:
            db_session.commit()
            asyncio.run(sign_in_provider_service.run_secret_expiry_check_once())
            db_session.expire_all()
            return list(
                db_session.scalars(
                    select(Notification).order_by(Notification.created_at)
                )
            )

        return run

    def test_fourteen_days_before_and_on_the_day(
        self, client, superuser, test_user2, check, frozen_clock
    ):
        _save(client, superuser, client_secret_expires_on=_in_days(15))
        assert check() == []

        frozen_clock.shift(timedelta(days=1))
        soon = check()
        assert [n.user_id for n in soon] == [superuser.id]
        assert soon[0].link == '/settings/sign-in'
        assert soon[0].title == 'Sekret logowania wkrótce wygaśnie'
        assert 'Company login' in soon[0].content

        frozen_clock.shift(timedelta(days=13))
        assert len(check()) == 1

        frozen_clock.shift(timedelta(days=1))
        assert [n.title for n in check()][1:] == ['Koniec ważności sekretu logowania']
        frozen_clock.shift(timedelta(days=40))
        assert len(check()) == 2

    def test_deleting_the_notice_does_not_bring_it_back(
        self, client, superuser, check, db_session
    ):
        _save(client, superuser, client_secret_expires_on=_in_days(3))
        for notice in check():
            db_session.delete(notice)
        db_session.commit()

        assert check() == []

    def test_a_date_already_past_is_told_once(self, client, superuser, check):
        _save(client, superuser, client_secret_expires_on=_in_days(-2))

        check()
        told = check()

        assert [n.title for n in told] == ['Koniec ważności sekretu logowania']

    def test_a_new_date_is_warned_about_again(self, client, superuser, check):
        _save(client, superuser, client_secret_expires_on=_in_days(3))
        check()

        _save(client, superuser, client_secret_expires_on=_in_days(5))

        assert len(check()) == 2

    def test_a_hidden_button_and_an_unknown_date_warn_nobody(
        self, client, superuser, check, db_session
    ):
        _save(client, superuser, client_secret_expires_on=_in_days(1))
        _save(client, superuser, is_enabled=False)
        assert check() == []

        _save(client, superuser, client_secret_expires_on=None)
        assert check() == []
        assert db_session.scalar(select(SignInProvider.is_enabled)) is True


def test_the_check_runs_every_hour_with_or_without_redis():
    scheduler, bus = MagicMock(_redis=None), MagicMock(redis=None)

    _register_background_jobs(scheduler, bus)

    registered = {
        call.kwargs['name']: call.kwargs for call in scheduler.register.mock_calls
    }
    check = registered['sign_in_secret_check']
    assert check['interval'] == timedelta(hours=1)
    assert check['handler'] is sign_in_provider_service.run_secret_expiry_check_once
