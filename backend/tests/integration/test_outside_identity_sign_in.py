"""Signing in with a verified outside identity.

The takeover attempts first: an outside e-mail address opens an account only
when the provider says it is verified and the person is a member or invited.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import Response
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.api.auth._tokens import start_session_for_outside_identity
from app.config import settings
from app.core.exceptions import (
    ForbiddenRejectionError,
    ServiceRejectionError,
    UnauthenticatedRejectionError,
)
from app.core.testing import bearer
from app.core.token_blacklist import token_blacklist
from app.models.audit_log import AuditLog
from app.models.organization import Organization, OrganizationInvitation
from app.models.user import UNUSABLE_HASH, User
from app.models.user_identity import UserIdentity
from app.services.auth_service import AuthService, authenticate_user_async
from app.services.gdpr_service import anonymize_user_async
from app.services.outside_identity_service import OutsideIdentity
from app.services.token_service import create_password_reset_token, verify_token_async
from tests.integration._fake_token_store import FakeTokenStore

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.usefixtures('frozen_clock'),
]

ISSUER = 'https://login.example.test'


@pytest.fixture(autouse=True)
def token_store(monkeypatch: pytest.MonkeyPatch) -> FakeTokenStore:
    store = FakeTokenStore()
    monkeypatch.setattr(token_blacklist, '_redis', store)
    return store


def _identity(email: str | None, **changes) -> OutsideIdentity:
    values = {
        'issuer': ISSUER,
        'subject': 'subject-1',
        'email': email,
        'email_verified': True,
        'full_name': 'Ada Outside',
    }
    return OutsideIdentity(**(values | changes))


async def _sign_in(db, identity: OutsideIdentity) -> User:
    """Open a session the way a sign-in route does; the user its token names."""
    token = await start_session_for_outside_identity(Response(), db, identity)
    await db.commit()
    return await verify_token_async(token.access_token, db)


async def _invite(
    db, inviter: User, email: str, *, organization_id=None, **changes
) -> OrganizationInvitation:
    values = {
        'organization_id': organization_id or inviter.organization_id,
        'code': uuid.uuid4().hex[:8],
        'created_by': inviter.id,
        'invited_email': email,
        'role': 'manager',
        'expires_at': datetime.now(UTC) + timedelta(days=1),
    }
    invitation = OrganizationInvitation(**(values | changes))
    db.add(invitation)
    await db.commit()
    return invitation


async def _links(db) -> int:
    return await db.scalar(select(func.count(UserIdentity.id)))


async def _accounts(db) -> int:
    return await db.scalar(select(func.count(User.id)))


async def _refused(db, identity: OutsideIdentity, key: str) -> None:
    """The sign-in is refused for *key*, and nothing is written."""
    before = await _links(db), await _accounts(db)
    with pytest.raises(ServiceRejectionError) as refusal:
        await start_session_for_outside_identity(Response(), db, identity)
    assert refusal.value.key == key
    assert str(refusal.value) != key
    assert '{' not in str(refusal.value)  # every placeholder is filled
    await db.rollback()
    assert (await _links(db), await _accounts(db)) == before


async def _member(db, user: User) -> str:
    """The member's address, committed so that a refusal's rollback keeps them."""
    await db.commit()
    await db.refresh(user)
    return user.email


class TestAMemberSignsIn:
    async def test_a_verified_address_links_the_member_in_any_case(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        email = await _member(db, async_test_user)

        user = await _sign_in(db, _identity(email.upper()))

        assert user.id == async_test_user.id
        linked = await db.scalar(select(UserIdentity))
        assert (linked.user_id, linked.issuer, linked.subject) == (
            user.id,
            ISSUER,
            'subject-1',
        )
        # The password keeps working beside it.
        assert await authenticate_user_async(db, email, 'testpassword123')

    async def test_the_link_is_journalled(self, real_async_db_session, async_test_user):
        db = real_async_db_session
        email = await _member(db, async_test_user)

        await _sign_in(db, _identity(email))

        entry = await db.scalar(
            select(AuditLog).where(AuditLog.target_id == async_test_user.id)
        )
        assert (entry.action, entry.target_type) == ('UPDATE', 'org_member')
        assert entry.user_id == async_test_user.id
        assert entry.snapshot == {'name': email, 'sign_in_provider': ISSUER}

    async def test_a_linked_identity_needs_no_address_the_second_time(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        email = await _member(db, async_test_user)
        await _sign_in(db, _identity(email))

        user = await _sign_in(db, _identity(None, email_verified=False))

        assert user.id == async_test_user.id
        assert await _links(db) == 1

    async def test_a_second_provider_links_to_the_same_account(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        email = await _member(db, async_test_user)
        await _sign_in(db, _identity(email))

        await _sign_in(db, _identity(email, issuer='https://other.example.test'))

        assert await _links(db) == 2

    async def test_a_lockout_from_guessed_passwords_leaves_it_open(
        self, real_async_db_session, async_test_user
    ):
        """Anybody can lock a password; that must not lock the provider out."""
        db = real_async_db_session
        async_test_user.failed_login_count = 10
        async_test_user.locked_until = datetime.now(UTC) + timedelta(minutes=5)
        email = await _member(db, async_test_user)

        assert (await _sign_in(db, _identity(email))).id == async_test_user.id


class TestAnInvitedPersonSignsIn:
    async def test_the_account_is_created_without_a_password(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        invitation = await _invite(db, async_test_user, 'New.Hire@example.com')

        user = await _sign_in(db, _identity('new.hire@example.com'))

        assert user.email == 'New.Hire@example.com'
        assert user.full_name == 'Ada Outside'
        assert user.organization_id == async_test_user.organization_id
        assert user.role == 'manager'
        assert user.is_active is True
        assert user.hashed_password == UNUSABLE_HASH
        await db.refresh(invitation)
        assert (invitation.is_used, invitation.used_by_user_id) == (True, user.id)

    async def test_a_former_member_who_is_invited_again_rejoins(
        self, real_async_db_session, async_test_user, async_test_user2
    ):
        db = real_async_db_session
        organization_id = async_test_user.organization_id
        async_test_user2.organization_id = None
        email = await _member(db, async_test_user2)
        await _invite(db, async_test_user, email)

        user = await _sign_in(db, _identity(email))

        assert user.id == async_test_user2.id
        assert user.organization_id == organization_id


class TestNobodyTakesOverAnAccount:
    @pytest.mark.parametrize('verified', [False, None, 'false', 'true'])
    async def test_an_unverified_address_links_nobody(
        self, real_async_db_session, async_test_user, verified
    ):
        db = real_async_db_session
        email = await _member(db, async_test_user)

        await _refused(
            db,
            _identity(email, email_verified=verified),
            'outside_email_unverified',
        )

    async def test_an_unverified_address_spends_no_invitation(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        await _invite(db, async_test_user, 'hire@example.com')

        await _refused(
            db,
            _identity('hire@example.com', email_verified=False),
            'outside_email_unverified',
        )

    async def test_a_stranger_gets_no_account(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        await _member(db, async_test_user)

        await _refused(
            db, _identity('stranger@example.com'), 'outside_identity_not_invited'
        )

    async def test_an_account_outside_every_organization_is_not_a_member(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        async_test_user.organization_id = None
        email = await _member(db, async_test_user)

        await _refused(db, _identity(email), 'outside_identity_not_invited')

    @pytest.mark.parametrize(
        'dead',
        [
            {'expires_at': datetime(2000, 1, 1, tzinfo=UTC)},
            {'revoked_at': datetime(2000, 1, 1, tzinfo=UTC)},
            {'is_used': True},
            {'invited_email': None},
        ],
        ids=['expired', 'withdrawn', 'spent', 'addressed to nobody'],
    )
    async def test_a_dead_invitation_invites_nobody(
        self, real_async_db_session, async_test_user, dead
    ):
        db = real_async_db_session
        await _invite(db, async_test_user, 'hire@example.com', **dead)

        await _refused(
            db, _identity('hire@example.com'), 'outside_identity_not_invited'
        )

    async def test_two_organizations_inviting_one_address_are_not_guessed_between(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        other = Organization(name='Other')
        db.add(other)
        await db.commit()
        await _invite(db, async_test_user, 'hire@example.com')
        await _invite(db, async_test_user, 'hire@example.com', organization_id=other.id)

        await _refused(
            db,
            _identity('hire@example.com'),
            'outside_identity_several_invitations',
        )

    async def test_a_reassigned_address_does_not_open_the_former_holders_account(
        self, real_async_db_session, async_test_user
    ):
        """One provider naming a second person at a linked address is refused."""
        db = real_async_db_session
        email = await _member(db, async_test_user)
        await _sign_in(db, _identity(email))

        await _refused(
            db,
            _identity(email, subject='subject-2'),
            'outside_identity_other_subject',
        )

    async def test_two_accounts_differing_in_case_are_not_guessed_between(
        self, real_async_db_session, async_test_user, async_test_user2
    ):
        db = real_async_db_session
        async_test_user.email = 'twin@example.com'
        async_test_user2.email = 'Twin@example.com'
        await db.commit()

        await _refused(db, _identity('twin@example.com'), 'outside_email_ambiguous')

    @pytest.mark.parametrize(
        ('stored', 'outside'),
        [
            # U+212A, the Kelvin sign, lowercases to "k".
            ('ada@bank.example', 'ada@ban\u212a.example'),
            ('ada@ban\u212a.example', 'ada@bank.example'),
        ],
    )
    async def test_a_look_alike_address_is_another_address(
        self, real_async_db_session, async_test_user, stored, outside
    ):
        db = real_async_db_session
        async_test_user.email = stored
        await _member(db, async_test_user)

        await _refused(db, _identity(outside), 'outside_identity_not_invited')

    async def test_an_assistant_has_no_outside_identity(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        async_test_user.is_assistant = True
        async_test_user.role = 'user'
        async_test_user.hashed_password = UNUSABLE_HASH
        email = await _member(db, async_test_user)

        await _refused(db, _identity(email), 'outside_identity_not_invited')

    async def test_one_identity_cannot_be_on_two_accounts(
        self, real_async_db_session, async_test_user, async_test_user2
    ):
        db = real_async_db_session
        db.add_all(
            [
                UserIdentity(user_id=user.id, issuer=ISSUER, subject='subject-1')
                for user in (async_test_user, async_test_user2)
            ]
        )

        with pytest.raises(IntegrityError):
            await db.flush()

    @pytest.mark.parametrize(
        'broken',
        [{'subject': ''}, {'issuer': ''}, {'subject': 's' * 256}],
    )
    async def test_an_identity_without_its_two_names_is_refused(self, broken):
        with pytest.raises(ForbiddenRejectionError) as refusal:
            _identity('ada@example.com', **broken)
        assert refusal.value.key == 'outside_identity_incomplete'

    async def test_the_public_demo_links_nothing(
        self, real_async_db_session, async_test_user, monkeypatch
    ):
        db = real_async_db_session
        email = await _member(db, async_test_user)
        monkeypatch.setattr(settings, 'INVENTARI_DEMO', True)

        await _refused(db, _identity(email), 'demo_credentials_locked')


class TestAClosedAccountStaysClosed:
    @pytest.mark.parametrize('linked', [False, True])
    @pytest.mark.parametrize(
        ('state', 'key'),
        [
            ({'is_blocked': True}, 'user_blocked'),
            ({'is_active': False}, 'account_inactive'),
        ],
    )
    async def test_blocked_and_inactive_accounts_are_refused(
        self, real_async_db_session, async_test_user, state, key, linked
    ):
        db = real_async_db_session
        email = await _member(db, async_test_user)
        if linked:
            await _sign_in(db, _identity(email))
        for name, value in state.items():
            setattr(async_test_user, name, value)
        await db.commit()

        await _refused(db, _identity(email), key)

    async def test_a_refusal_is_a_403(self, real_async_db_session):
        with pytest.raises(ForbiddenRejectionError):
            await start_session_for_outside_identity(
                Response(), real_async_db_session, _identity('who@example.com')
            )

    async def test_the_session_dies_with_the_accounts_other_credentials(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        email = await _member(db, async_test_user)
        response = Response()
        token = await start_session_for_outside_identity(response, db, _identity(email))
        await db.commit()
        assert 'refresh_token=' in response.headers['set-cookie']
        assert 'HttpOnly' in response.headers['set-cookie']

        await token_blacklist.mark_credentials_changed(str(async_test_user.id))

        with pytest.raises(UnauthenticatedRejectionError):
            await verify_token_async(token.access_token, db)


class TestAnAccountWithoutAPassword:
    async def _passwordless(self, db, user: User) -> str:
        user.hashed_password = UNUSABLE_HASH
        return await _member(db, user)

    async def test_the_password_form_answers_as_for_a_wrong_password(
        self, real_async_client, real_async_db_session, async_test_user
    ):
        email = await self._passwordless(real_async_db_session, async_test_user)

        response = await real_async_client.post(
            '/api/v1/auth/login',
            data={'username': email, 'password': 'testpassword123'},
        )

        assert response.status_code == 401
        assert response.json()['detail']['code'] == 'INVALID_CREDENTIALS'

    async def test_the_profile_cannot_set_one_and_says_how_to(
        self, real_async_client, real_async_db_session, async_test_user
    ):
        await self._passwordless(real_async_db_session, async_test_user)
        token = await start_session_for_outside_identity(
            Response(),
            real_async_db_session,
            _identity(async_test_user.email),
        )
        await real_async_db_session.commit()
        headers = bearer(token.access_token)

        renamed = await real_async_client.patch(
            '/api/v1/auth/me', headers=headers, json={'full_name': 'Ada'}
        )
        refused = await real_async_client.patch(
            '/api/v1/auth/me',
            headers=headers,
            json={'password': 'NewSecret123', 'current_password': 'anything'},
        )

        assert renamed.status_code == 200
        assert refused.status_code == 400
        assert refused.json()['detail']['code'] == 'ACCOUNT_HAS_NO_PASSWORD'

    async def test_a_reset_gives_it_one_and_keeps_the_identity(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        email = await self._passwordless(db, async_test_user)
        await _sign_in(db, _identity(email))
        assert await AuthService.request_password_reset_async(db, email)

        await AuthService.confirm_password_reset_async(
            db, create_password_reset_token(async_test_user.id), 'NewSecret123'
        )
        await db.commit()

        assert await authenticate_user_async(db, email, 'NewSecret123')
        assert await _links(db) == 1

    async def test_erasure_removes_the_identity(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        email = await self._passwordless(db, async_test_user)
        await _sign_in(db, _identity(email))

        erased = await anonymize_user_async(db, async_test_user.id)
        await db.commit()
        dead_address = erased.email

        assert await _links(db) == 0
        await _refused(db, _identity(email), 'outside_identity_not_invited')
        # The erased row answers the password form like any dead one.
        assert await authenticate_user_async(db, dead_address, 'x') is None
