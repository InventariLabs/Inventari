"""Signing in through a real OpenID Connect provider, from the settings screen
to an open session.

Canaille, an identity server, runs beside the tests and is asked over HTTP. The
browser is played by hand: every redirect is followed one step at a time.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock
from urllib.parse import parse_qs, urlsplit

import pytest
import pytest_iam
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from typer.testing import CliRunner

from app.api.auth._provider import _SAID_AS_IS
from app.cli.commands_user import user_app
from app.config import settings
from app.core.contributions import contribution_registry
from app.core.testing import auth_headers_for, bearer
from app.core.token_blacklist import token_blacklist
from app.i18n import MAINTAINED_LANGUAGES
from app.models.audit_log import AuditLog
from app.models.organization import OrganizationInvitation
from app.models.sign_in_provider import SignInProvider
from app.models.user import UNUSABLE_HASH, User
from app.models.user_identity import UserIdentity
from app.services import oidc_client
from app.services.token_service import create_refresh_token
from tests.integration._fake_token_store import FakeTokenStore

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

ADMIN = '/api/v1/admin/sign-in-provider'
AUTH = '/api/v1/auth'
SECRET = 'the-client-secret'
#: What a sentence that speaks of a password cannot do without.
PASSWORD_WORDS = {
    'en': 'password',
    'pl': 'hasł',
    'de': 'passwort',
    'es': 'contraseña',
    'fr': 'mot de passe',
    'pt': 'senha',
}

# Its fixtures, taken by hand: pytest.ini keeps the plugin out of every other file.
iam_configuration = pytest_iam.iam_configuration
iam_restore_login = pytest_iam.iam_restore_login
iam_server = pytest_iam.iam_server
iam_server_port = pytest_iam.iam_server_port


@pytest.fixture(autouse=True)
def token_store(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(token_blacklist, '_redis', FakeTokenStore())


@pytest.fixture
def verified(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """What the provider says of an address; Canaille itself says nothing."""
    from canaille.oidc import provider

    said: dict[str, Any] = {'email_verified': True}
    real = provider.generate_user_claims
    monkeypatch.setattr(
        provider, 'generate_user_claims', lambda *given: {**real(*given), **said}
    )
    return said


@pytest.fixture
def superuser(db_session, test_user) -> User:
    test_user.is_superuser = True
    db_session.commit()
    return test_user


@pytest.fixture
def registered(iam_server):
    """Inventari as the provider knows it."""
    known = iam_server.models.Client(
        client_id=f'inventari-{uuid.uuid4().hex[:6]}',
        client_name='Inventari',
        client_uri='http://inventari.test',
        client_secret=SECRET,
        redirect_uris=[f'{settings.FRONTEND_URL}{AUTH}/provider/callback'],
        grant_types=['authorization_code'],
        response_types=['code'],
        token_endpoint_auth_method='client_secret_basic',
        scope=['openid', 'profile', 'email'],
    )
    iam_server.backend.save(known)
    known.audience = [known]
    iam_server.backend.save(known)
    return known


class Browser:
    """One person's browser, standing between Inventari and the provider."""

    def __init__(self, client: TestClient, iam, registered) -> None:
        self.client = client
        self.iam = iam
        self.registered = registered

    def given(self, **changes) -> dict[str, Any]:
        return {
            'name': 'Company login',
            'issuer': self.iam.url.rstrip('/'),
            'client_id': self.registered.client_id,
            'client_secret': SECRET,
            'is_enabled': True,
        } | changes

    def save(self, admin: User, **changes):
        return self.client.put(
            ADMIN, json=self.given(**changes), headers=auth_headers_for(admin)
        )

    def start(self, **query) -> str:
        """The provider's address the button leads to."""
        answer = self.client.get(
            f'{AUTH}/provider/start', params=query, follow_redirects=False
        )
        assert answer.status_code == 303
        return answer.headers['location']

    def at_the_provider(self, address: str, email: str, **claims) -> str:
        """Sign in there; the address it sends the browser back to."""
        return self.signs_in_there(
            address, self.iam.random_user(emails=[email], **claims)
        )

    def signs_in_there(self, address: str, person) -> str:
        self.iam.login(person)
        self.iam.consent(person, self.registered)
        answer = self.iam.test_client.get(address)
        assert answer.status_code in (302, 303), answer.text
        return answer.location

    def back(self, address: str) -> str:
        """Follow the provider's answer; where in the app it ends."""
        parts = urlsplit(address)
        answer = self.client.get(f'{parts.path}?{parts.query}', follow_redirects=False)
        assert answer.status_code == 303
        landed = answer.headers['location']
        assert landed.startswith(settings.FRONTEND_URL)
        return landed.removeprefix(settings.FRONTEND_URL)

    def sign_in(self, email: str, *, claims: dict | None = None, **query) -> str:
        return self.back(
            self.at_the_provider(self.start(**query), email, **(claims or {}))
        )

    def sign_out(self, **query) -> None:
        """Leave Inventari; the session at the provider stays open."""
        access = self.client.post(f'{AUTH}/refresh').json()['access_token']
        answer = self.client.post(
            f'{AUTH}/logout', params=query, headers=bearer(access)
        )
        assert answer.status_code == 200

    def session(self) -> dict[str, Any] | None:
        """Whom the browser's cookie is signed in as."""
        answer = self.client.post(f'{AUTH}/refresh')
        if answer.status_code != 200:
            return None
        return self.client.get(
            f'{AUTH}/me', headers=bearer(answer.json()['access_token'])
        ).json()


@pytest.fixture
def browser(client, iam_server, registered, verified) -> Browser:
    return Browser(client, iam_server, registered)


@pytest.fixture
def set_up(browser, superuser) -> Browser:
    """The provider is saved and turned on."""
    answer = browser.save(superuser)
    assert answer.status_code == 200, answer.text
    return browser


class TestTheAdministratorSetsItUp:
    def test_a_tested_connection_is_saved_with_its_secret_sealed(
        self, browser, superuser, db_session
    ):
        headers = auth_headers_for(superuser)
        connection = {
            key: browser.given()[key]
            for key in ('issuer', 'client_id', 'client_secret')
        }
        tested = browser.client.post(f'{ADMIN}/test', json=connection, headers=headers)
        assert tested.status_code == 204, tested.text
        assert db_session.scalar(select(func.count(SignInProvider.id))) == 0

        saved = browser.save(superuser)

        assert saved.status_code == 200, saved.text
        assert saved.json()['is_enabled'] is True
        assert saved.json()['passwords_enabled'] is True
        assert saved.json()['creates_members'] is False
        assert SECRET not in saved.text
        stored = db_session.scalar(select(SignInProvider))
        assert SECRET not in stored.client_secret_enc
        entry = db_session.scalar(
            select(AuditLog).where(AuditLog.target_type == 'sign_in_provider')
        )
        assert SECRET not in str(entry.snapshot)

        shown = browser.client.get(f'{AUTH}/init-status').json()
        assert shown['sign_in_provider']['name'] == 'Company login'
        assert shown['passwords_enabled'] is True

    def test_a_wrong_secret_is_refused_and_nothing_is_turned_on(
        self, browser, superuser, db_session
    ):
        answer = browser.save(superuser, client_secret='another-secret')

        assert answer.status_code == 400
        assert answer.json()['detail']['code'] == 'SIGN_IN_CLIENT_REFUSED'
        db_session.expire_all()
        assert db_session.scalar(select(func.count(SignInProvider.id))) == 0
        assert browser.start() == (
            f'{settings.FRONTEND_URL}/login?signInError=sign_in_provider_off'
        )

    def test_the_stored_secret_does_not_go_to_another_issuer(self, set_up, superuser):
        answer = set_up.save(
            superuser, client_secret=None, issuer='https://elsewhere.example.test'
        )
        assert answer.json()['detail']['code'] == 'SIGN_IN_SECRET_REQUIRED'

    def test_the_public_demo_takes_none(self, browser, superuser, monkeypatch):
        monkeypatch.setattr(settings, 'INVENTARI_DEMO', True)
        saved = browser.save(superuser)
        assert saved.json()['detail']['code'] == 'DEMO_CREDENTIALS_LOCKED'
        tested = browser.client.post(
            f'{ADMIN}/test', json=browser.given(), headers=auth_headers_for(superuser)
        )
        assert tested.json()['detail']['code'] == 'DEMO_CREDENTIALS_LOCKED'

    def test_only_the_superuser_may(self, browser, test_user):
        headers = auth_headers_for(test_user)
        assert browser.client.get(ADMIN, headers=headers).status_code == 403
        assert browser.save(test_user).status_code == 403
        tested = browser.client.post(
            f'{ADMIN}/test', json=browser.given(), headers=headers
        )
        assert tested.status_code == 403


class TestAPersonSignsIn:
    def test_a_member_lands_where_they_were_going(self, set_up, test_user2):
        assert set_up.sign_in(test_user2.email, next='/items?q=salt') == '/items?q=salt'

        me = set_up.session()
        assert me['id'] == str(test_user2.id)
        assert me['has_password'] is True

    @pytest.mark.parametrize(
        'elsewhere', ['https://evil.test', '//evil.test', '/\\evil.test', '/x\n']
    )
    def test_nobody_is_sent_to_another_site(self, set_up, test_user2, elsewhere):
        assert set_up.sign_in(test_user2.email, next=elsewhere) == '/'

    def test_an_invited_person_joins_without_a_password(
        self, set_up, superuser, db_session
    ):
        db_session.add(_invitation(superuser, invited_email='new@example.com'))
        db_session.commit()

        assert set_up.sign_in('new@example.com') == '/'

        me = set_up.session()
        assert (me['email'], me['role']) == ('new@example.com', 'manager')
        assert me['has_password'] is False

    def test_an_invitation_link_is_carried_through_the_provider(
        self, set_up, superuser, db_session
    ):
        invitation = _invitation(superuser, invited_email=None)
        db_session.add(invitation)
        db_session.commit()

        assert 'not_invited' in set_up.sign_in('new@example.com')
        assert set_up.sign_in('new@example.com', invite=invitation.code) == '/'
        assert set_up.session()['role'] == 'manager'

    def test_a_member_elsewhere_is_taken_to_the_invitation(
        self, set_up, superuser, test_user2, db_session
    ):
        invitation = _invitation(superuser, invited_email=test_user2.email)
        db_session.add(invitation)
        db_session.commit()

        landed = set_up.sign_in(test_user2.email, invite=invitation.code)

        assert landed == f'/join?code={invitation.code}'

    def test_a_stranger_is_refused_and_leaves_nothing(self, set_up, db_session):
        landed = set_up.sign_in('stranger@example.com')

        assert landed == '/login?signInError=outside_identity_not_invited'
        assert set_up.session() is None
        assert db_session.scalar(select(func.count(UserIdentity.id))) == 0

    def test_an_unverified_address_opens_nobodys_account(
        self, set_up, test_user2, verified
    ):
        verified['email_verified'] = False

        landed = set_up.sign_in(test_user2.email)

        assert landed == '/login?signInError=outside_email_unverified'
        assert set_up.session() is None


class SharedComputer(Browser):
    """One whose person signed in on the provider's own form, so the provider
    remembers them; ``login`` of the plugin fakes a new sign-in at every request."""

    def __init__(self, browser: Browser, email: str) -> None:
        super().__init__(browser.client, browser.iam, browser.registered)
        self.there = self.iam.app.test_client()
        person = self.iam.random_user(emails=[email], password='Correct-Horse-7')
        self.iam.consent(person, self.registered)
        self.there.post('/login', data={'login': person.user_name})
        self.there.post('/auth/password', data={'password': 'Correct-Horse-7'})
        self.person = person

    def press(self, **query) -> str:
        """Press the button and type nothing: where the provider sends then."""
        return self.there.get(self.start(**query)).location


class TestASharedComputer:
    """The provider keeps its own session when somebody signs out of Inventari."""

    @pytest.fixture
    def computer(self, set_up, test_user2, frozen_clock) -> SharedComputer:
        """Signed in once, a minute ago."""
        computer = SharedComputer(set_up, test_user2.email)
        assert computer.back(computer.press()) == '/'
        # The provider takes a sign-in of this very second for a fresh one.
        frozen_clock.shift(timedelta(minutes=1))
        return computer

    def test_after_signing_out_the_provider_asks_who_is_signing_in(self, computer):
        computer.sign_out()

        assert 'code=' not in computer.press()
        assert computer.session() is None

    @pytest.mark.parametrize('next_page', ['/', '/settings/sign-in'])
    def test_who_did_not_sign_out_is_not_asked(self, computer, next_page):
        assert 'code=' in computer.press(next=next_page)

    def test_a_session_that_ran_out_is_no_sign_out(self, computer):
        computer.sign_out(session_ended=True)

        assert 'code=' in computer.press()

    def test_it_stops_asking_once_somebody_has_said_who_they_are(
        self, computer, test_user2
    ):
        def asked() -> bool:
            return 'prompt' in parse_qs(urlsplit(computer.start()).query)

        computer.sign_out()
        assert asked()

        # A sign-in given up at the provider has said nothing.
        state = parse_qs(urlsplit(computer.start()).query)['state'][0]
        computer.back(f'{AUTH}/provider/callback?error=access_denied&state={state}')
        assert asked()

        computer.client.post(
            f'{AUTH}/login',
            data={'username': test_user2.email, 'password': 'testpassword123'},
        )
        assert asked()

        address = computer.signs_in_there(computer.start(), computer.person)
        assert computer.back(address) == '/'
        assert not asked()


class TestGoogleVouchesOnlyForItsOwnAddresses:
    """The test provider stands in for Google, whose rule goes by the issuer."""

    @pytest.fixture
    def google(self, set_up, monkeypatch) -> Browser:
        monkeypatch.setattr(oidc_client, '_GOOGLE', set_up.iam.url.rstrip('/'))
        return set_up

    @pytest.fixture(params=['a member', 'an invited person', 'the administrator'])
    def address(self, request, superuser, test_user2, db_session) -> str:
        if request.param == 'a member':
            return test_user2.email
        if request.param == 'the administrator':
            return superuser.email
        db_session.add(_invitation(superuser, invited_email='new@example.com'))
        db_session.commit()
        return 'new@example.com'

    def test_an_address_of_a_personal_account_opens_nothing(
        self, google, address, db_session, client
    ):
        landed = google.sign_in(address)

        assert landed == '/login?signInError=outside_email_unverified'
        assert google.session() is None
        assert db_session.scalar(select(func.count(UserIdentity.id))) == 0
        said = client.get(
            f'{AUTH}/provider/refusal',
            params={'code': 'outside_email_unverified'},
            headers={'Accept-Language': 'en'},
        ).json()['message']
        assert 'Sign in with your password, or ask your administrator.' in said

    @pytest.fixture
    def workspace(self, monkeypatch) -> dict[str, str]:
        """``hd`` in the token; the test provider sends only the standard claims."""
        added = {'hd': 'example.com'}
        read = oidc_client._claims
        monkeypatch.setattr(
            oidc_client, '_claims', lambda *given: {**read(*given), **added}
        )
        return added

    def test_a_workspace_address_gets_in(self, google, address, workspace):
        assert google.sign_in(address) == '/'
        assert google.session()['email'] == address

    def test_who_is_connected_already_keeps_signing_in(
        self, google, test_user2, workspace
    ):
        person = google.iam.random_user(emails=[test_user2.email])
        assert google.back(google.signs_in_there(google.start(), person)) == '/'
        workspace.clear()
        google.client.cookies.clear()

        assert google.back(google.signs_in_there(google.start(), person)) == '/'

        assert google.session()['id'] == str(test_user2.id)


class TestMicrosoftSaysWhatIsMissing:
    """The test provider stands in for Microsoft, whose rule goes by the host."""

    @pytest.fixture
    def microsoft(self, set_up, verified, monkeypatch) -> Browser:
        host = urlsplit(set_up.iam.url).hostname
        monkeypatch.setattr(oidc_client, '_MICROSOFT_HOSTS', frozenset({host}))
        del verified['email_verified']
        return set_up

    @pytest.fixture
    def claimed(self, monkeypatch) -> dict[str, Any]:
        """``xms_edov`` in the token; the test provider sends no such claim."""
        added: dict[str, Any] = {}
        read = oidc_client._claims
        monkeypatch.setattr(
            oidc_client, '_claims', lambda *given: {**read(*given), **added}
        )
        return added

    def _said(self, client, code: str, **query) -> str:
        return client.get(
            f'{AUTH}/provider/refusal',
            params={'code': code, **query},
            headers={'Accept-Language': 'en'},
        ).json()['message']

    @pytest.mark.parametrize(
        ('claims', 'code'),
        [
            ({}, 'outside_email_claim_missing'),
            ({'email': None}, 'outside_email_missing'),
            ({'xms_edov': False}, 'outside_email_domain_unverified'),
        ],
        ids=['no claim', 'no address', 'a guest'],
    )
    def test_each_cause_is_refused_and_logged_as_itself(
        self, microsoft, claimed, test_user2, db_session, caplog, claims, code
    ):
        claimed.update(claims)

        landed = microsoft.sign_in(test_user2.email)

        assert landed == f'/login?signInError={code}'
        assert microsoft.session() is None
        assert db_session.scalar(select(func.count(UserIdentity.id))) == 0
        line = next(m for m in caplog.messages if m.startswith('Sign-in through'))
        assert line.endswith(f'refused: {code}')
        assert test_user2.email not in line

    def test_a_verified_address_gets_in(self, microsoft, claimed, test_user2):
        claimed['xms_edov'] = True

        assert microsoft.sign_in(test_user2.email) == '/'

        assert microsoft.session()['id'] == str(test_user2.id)

    def test_the_administrator_is_told_what_to_add_and_the_person_whom_to_tell(
        self, client
    ):
        code = 'outside_email_claim_missing'
        screen = self._said(client, code)
        settings_page = self._said(client, code, trial=True)

        assert 'tell your administrator' in screen.lower()
        assert 'xms_edov' not in screen
        assert 'manifest' not in screen.lower()
        assert 'xms_edov' in settings_page


class TestNewMembers:
    def test_the_named_domain_lets_a_stranger_in(self, browser, superuser, db_session):
        saved = browser.save(
            superuser,
            creates_members=True,
            member_role='viewer',
            member_domains=['Company.Test'],
        )
        assert saved.json()['member_domains'] == ['company.test']

        assert 'not_invited' in browser.sign_in('ada@other.test')
        assert 'not_invited' in browser.sign_in('ada@sub.company.test')
        assert browser.sign_in('ada@company.test') == '/'

        assert browser.session()['role'] == 'viewer'
        joined = db_session.scalar(select(User).where(User.email == 'ada@company.test'))
        assert joined.organization_id == superuser.organization_id
        assert joined.hashed_password == UNUSABLE_HASH

    def test_a_removed_person_does_not_walk_back_in(
        self, browser, superuser, db_session, test_user2
    ):
        browser.save(superuser, creates_members=True, member_domains=['example.com'])
        test_user2.organization_id = None
        db_session.commit()

        assert 'not_invited' in browser.sign_in(test_user2.email)

    def test_a_full_organization_takes_nobody_more(
        self, browser, superuser, monkeypatch, db_session
    ):
        browser.save(superuser, creates_members=True, member_domains=['company.test'])
        monkeypatch.setattr(
            contribution_registry, 'check_quota', AsyncMock(return_value=False)
        )

        landed = browser.sign_in('ada@company.test')

        assert landed == '/login?signInError=organization_member_limit'
        assert not db_session.scalar(select(User).where(User.email.like('ada@%')))

    @pytest.mark.parametrize(
        ('domains', 'code'),
        [([], 'SIGN_IN_DOMAINS_REQUIRED'), (['not a domain'], 'not a domain')],
    )
    def test_the_domain_has_to_be_named(self, browser, superuser, domains, code):
        answer = browser.save(superuser, creates_members=True, member_domains=domains)
        assert answer.status_code in (400, 422)
        assert code in answer.text


class TestTheRefusalIsSaidInWords:
    def _said(self, client, code: str) -> str:
        answer = client.get(
            f'{AUTH}/provider/refusal',
            params={'code': code},
            headers={'Accept-Language': 'en'},
        )
        assert answer.status_code == 200
        return answer.json()['message']

    def test_every_code_has_a_finished_sentence_of_its_own(self, client):
        said = {code: self._said(client, code) for code in _SAID_AS_IS}
        assert len(set(said.values())) == len(said)
        for code, sentence in said.items():
            assert sentence != code
            assert '{' not in sentence

    def test_a_code_nobody_wrote_gets_the_general_one(self, client):
        general = self._said(client, 'sign_in_answer_invalid')
        assert self._said(client, 'call +48 123 and give your password') == general
        assert self._said(client, 'item_not_found') == general


class TestTheFlowBelongsToOneBrowser:
    def test_an_answer_works_once(self, set_up, test_user2):
        address = set_up.at_the_provider(set_up.start(), test_user2.email)
        assert set_up.back(address) == '/'
        assert 'sign_in_expired' in set_up.back(address)

    def test_a_replayed_code_is_refused_by_the_provider(self, set_up, test_user2):
        address = set_up.at_the_provider(set_up.start(), test_user2.email)
        kept = next(
            cookie
            for cookie in set_up.client.cookies.jar
            if cookie.name.startswith('sign_in_flow_')
        )
        assert set_up.back(address) == '/'
        set_up.client.cookies.set(
            kept.name, kept.value, domain=kept.domain, path=kept.path
        )
        assert 'sign_in_answer_invalid' in set_up.back(address)

    def test_an_answer_somebody_else_asked_for_is_refused(self, set_up, test_user2):
        """A link carrying the attacker's own answer must not sign the reader in."""
        address = set_up.at_the_provider(set_up.start(), test_user2.email)
        set_up.client.cookies.clear()  # the reader's browser, with a flow of its own
        set_up.start()
        assert 'sign_in_expired' in set_up.back(address)
        assert set_up.session() is None

    def test_a_code_from_another_flow_fails_on_the_verifier(self, set_up, test_user2):
        """The provider holds the code to the challenge it was asked with."""
        stolen = set_up.at_the_provider(set_up.start(), test_user2.email)
        own = parse_qs(urlsplit(set_up.start()).query)['state'][0]
        code = parse_qs(urlsplit(stolen).query)['code'][0]
        landed = set_up.back(f'{urlsplit(stolen).path}?code={code}&state={own}')
        assert 'sign_in_answer_invalid' in landed

    def test_it_ends_after_ten_minutes(self, set_up, test_user2, frozen_clock):
        address = set_up.at_the_provider(set_up.start(), test_user2.email)
        frozen_clock.shift(timedelta(minutes=11))
        assert 'sign_in_expired' in set_up.back(address)

    def test_an_answer_naming_another_provider_is_refused(self, set_up, test_user2):
        address = set_up.at_the_provider(set_up.start(), test_user2.email)
        query = {k: v[0] for k, v in parse_qs(urlsplit(address).query).items()}
        landed = set_up.back(
            f'{urlsplit(address).path}?code={query["code"]}&state={query["state"]}'
            '&iss=https://evil.test'
        )
        assert 'sign_in_answer_invalid' in landed

    def test_saying_no_at_the_provider_is_not_a_fault(self, set_up):
        state = parse_qs(urlsplit(set_up.start()).query)['state'][0]
        landed = set_up.back(
            f'{AUTH}/provider/callback?error=access_denied&state={state}'
        )
        assert landed == '/login?signInError=sign_in_cancelled'

    def test_a_trial_from_the_settings_returns_there(self, set_up):
        landed = set_up.sign_in('stranger@example.com', next='/settings/sign-in')
        assert landed == ('/settings/sign-in?signInError=outside_identity_not_invited')


class TestPasswordsAreTurnedOff:
    def test_only_after_a_superuser_came_in_through_the_provider(
        self, set_up, superuser, test_user2
    ):
        refused = set_up.save(superuser, passwords_enabled=False)
        assert refused.json()['detail']['code'] == 'SIGN_IN_PROOF_REQUIRED'

        set_up.sign_in(test_user2.email)
        refused = set_up.save(superuser, passwords_enabled=False)
        assert refused.json()['detail']['code'] == 'SIGN_IN_PROOF_REQUIRED'

        set_up.sign_in(superuser.email)
        saved = set_up.save(superuser, passwords_enabled=False)
        assert saved.json()['passwords_enabled'] is False
        assert saved.json()['people_not_connected'] == 0

    @pytest.fixture
    def off(self, set_up, superuser) -> Browser:
        set_up.sign_in(superuser.email)
        saved = set_up.save(superuser, passwords_enabled=False)
        assert saved.json()['passwords_enabled'] is False
        return set_up

    def test_no_refusal_sends_anybody_to_a_password(self, off):
        assert set(PASSWORD_WORDS) == set(MAINTAINED_LANGUAGES)
        for code in sorted(_SAID_AS_IS):
            said = {
                lang: off.client.get(
                    f'{AUTH}/provider/refusal',
                    params={'code': code},
                    headers={'Accept-Language': lang},
                ).json()['message']
                for lang in PASSWORD_WORDS
            }
            # A missing translation would answer in another language.
            assert len(set(said.values())) == len(said), (code, said)
            for lang, sentence in said.items():
                assert PASSWORD_WORDS[lang] not in sentence.lower(), (code, sentence)

    def test_every_door_that_takes_one_is_shut(
        self, off, superuser, test_user2, db_session
    ):
        db_session.add(_invitation(superuser, code='OPEN1234', invited_email=None))
        db_session.commit()
        new = 'A-new-Passw0rd'
        doors = {
            '/login': {
                'data': {'username': test_user2.email, 'password': 'testpassword123'}
            },
            '/register': {
                'json': {
                    'email': 'x@example.com',
                    'password': new,
                    'invite_code': 'OPEN1234',
                }
            },
            '/registration-request': {'json': {'email': 'x@example.com'}},
            '/register-complete': {'json': {'token': 'any', 'password': new}},
            '/password-reset/request': {'json': {'email': test_user2.email}},
            '/password-reset/check': {'json': {'token': 'any'}},
            '/password-reset/confirm': {'json': {'token': 'any', 'new_password': new}},
        }
        answers = {
            path: off.client.post(f'{AUTH}{path}', **body)
            for path, body in doors.items()
        }
        answers['/me'] = off.client.patch(
            f'{AUTH}/me',
            json={'password': new, 'current_password': 'testpassword123'},
            headers=auth_headers_for(test_user2),
        )
        assert {
            path: (answer.status_code, answer.json()['detail'].get('code'))
            for path, answer in answers.items()
        } == dict.fromkeys(answers, (403, 'PASSWORDS_TURNED_OFF'))
        assert off.client.get(f'{AUTH}/init-status').json()['passwords_enabled'] is (
            False
        )

    @pytest.mark.parametrize(
        'change', [{'is_enabled': False}, {'client_id': 'another'}]
    )
    def test_a_change_that_ends_the_proof_turns_them_back_on(
        self, off, superuser, test_user2, change, monkeypatch
    ):
        async def answers(*_):
            """The test of the connection, which the new client would fail."""

        monkeypatch.setattr('app.services.oidc_client.check_connection_async', answers)
        saved = off.save(superuser, passwords_enabled=False, **change)

        assert saved.status_code == 200, saved.text
        assert saved.json()['passwords_enabled'] is True
        login = off.client.post(
            f'{AUTH}/login',
            data={'username': test_user2.email, 'password': 'testpassword123'},
        )
        assert login.status_code == 200

    @pytest.fixture
    def server(self, db_session, monkeypatch):
        """The command line on the server, writing to the test's database."""
        monkeypatch.setattr('app.database.SessionLocal', lambda: db_session)
        monkeypatch.setattr(db_session, 'close', lambda: None)

        def run(*command: str):
            result = CliRunner().invoke(user_app, command)
            db_session.expire_all()
            return result

        return run

    def test_the_server_turns_them_back_on(self, off, server, test_user2):
        login = {'username': test_user2.email, 'password': 'testpassword123'}
        assert off.client.post(f'{AUTH}/login', data=login).status_code == 403

        assert server('allow-passwords').exit_code == 0

        assert off.client.post(f'{AUTH}/login', data=login).status_code == 200
        assert off.start().startswith(off.iam.url)
        assert 'already allowed' in server('allow-passwords').output

    def test_a_new_administrator_is_told_the_password_is_not_enough(self, off, server):
        command = ('create-admin', '--email', 'second@example.com')
        made = server(*command, '--password', 'Correct-Horse-7')
        assert made.exit_code == 0, made.output
        assert 'allow-passwords' in made.output

        server('allow-passwords')
        made = server(*command, '--password', 'Correct-Horse-8')
        assert 'allow-passwords' not in made.output

    def test_an_account_made_again_at_the_provider_is_let_in_after_disconnecting(
        self, off, server, superuser
    ):
        assert 'other_subject' in off.sign_in(superuser.email)

        assert server('disconnect-sign-in', '--email', superuser.email).exit_code == 0

        assert off.sign_in(superuser.email) == '/'
        nobody = server('disconnect-sign-in', '--email', 'nobody@example.com')
        assert nobody.exit_code == 1

    def test_a_changed_client_forgets_who_was_who(
        self, off, superuser, db_session, monkeypatch
    ):
        async def answers(*_):
            """The test of the connection, which the new client would fail."""

        monkeypatch.setattr('app.services.oidc_client.check_connection_async', answers)
        assert db_session.scalar(select(func.count(UserIdentity.id))) == 1
        off.save(superuser, client_id='another')
        db_session.expire_all()
        assert db_session.scalar(select(func.count(UserIdentity.id))) == 0


class TestASessionNeedsAFreshSignIn:
    """Somebody blocked at the provider is not asked about again until they sign
    in there, so a session does not outlast that sign-in by more than 7 days."""

    DAY = timedelta(days=1)
    SECOND = timedelta(seconds=1)

    @staticmethod
    def refresh(browser: Browser) -> tuple[int, str | None]:
        answer = browser.client.post(f'{AUTH}/refresh')
        detail = answer.json().get('detail') or {}
        return answer.status_code, detail.get('code')

    @staticmethod
    def signed_in_with_a_password(browser: Browser, user: User) -> str:
        """The refresh cookie of a password session."""
        answer = browser.client.post(
            f'{AUTH}/login',
            data={'username': user.email, 'password': 'testpassword123'},
        )
        assert answer.status_code == 200, answer.text
        return answer.cookies['refresh_token']

    @staticmethod
    def holding(browser: Browser, cookie: str) -> Browser:
        browser.client.cookies.clear()
        browser.client.cookies.set(
            'refresh_token', cookie, domain='testserver.local', path='/'
        )
        return browser

    def turn_passwords_off(self, browser: Browser, superuser: User) -> None:
        browser.sign_in(superuser.email)
        saved = browser.save(superuser, passwords_enabled=False)
        assert saved.json()['passwords_enabled'] is False

    def test_through_the_provider_it_is_renewed_for_seven_days(
        self, set_up, test_user2, frozen_clock
    ):
        set_up.sign_in(test_user2.email)
        for _ in range(3):
            frozen_clock.shift(2 * self.DAY)
            assert set_up.session()['id'] == str(test_user2.id)
        frozen_clock.shift(self.DAY - self.SECOND)
        assert self.refresh(set_up) == (200, None)

        frozen_clock.shift(self.SECOND)
        refused = set_up.client.post(f'{AUTH}/refresh')

        assert refused.status_code == 401
        assert refused.json()['detail']['code'] == 'SIGN_IN_AGAIN'
        assert refused.json()['detail']['start_url'] == (
            f'{settings.FRONTEND_URL}{AUTH}/provider/start'
        )

    def test_the_cookie_alone_opens_no_files_after_them(
        self, set_up, test_user2, frozen_clock
    ):
        set_up.sign_in(test_user2.email)
        # No such file: 404 is the answer to somebody let in, 401 to anybody else.
        frozen_clock.shift(7 * self.DAY - self.SECOND)
        assert set_up.client.get('/uploads/nothing.png').status_code == 404

        frozen_clock.shift(self.SECOND)
        assert set_up.client.get('/uploads/nothing.png').status_code == 401

    def test_a_new_sign_in_starts_the_seven_days_again(
        self, set_up, superuser, test_user2, frozen_clock
    ):
        set_up.sign_in(test_user2.email)
        frozen_clock.shift(8 * self.DAY)
        set_up.sign_in(superuser.email)
        frozen_clock.shift(6 * self.DAY)
        assert set_up.session()['id'] == str(superuser.id)

    def test_with_the_button_hidden_there_is_no_way_there_to_name(
        self, set_up, superuser, test_user2, frozen_clock
    ):
        set_up.sign_in(test_user2.email)
        set_up.save(superuser, is_enabled=False)
        frozen_clock.shift(8 * self.DAY)

        refused = set_up.client.post(f'{AUTH}/refresh')

        assert refused.json()['detail']['code'] == 'SIGN_IN_AGAIN'
        assert 'start_url' not in refused.json()['detail']

    def test_with_passwords_off_a_password_session_ends_the_same_way(
        self, set_up, superuser, test_user2, frozen_clock
    ):
        cookie = self.signed_in_with_a_password(set_up, test_user2)
        self.turn_passwords_off(set_up, superuser)
        self.holding(set_up, cookie)

        frozen_clock.shift(7 * self.DAY - self.SECOND)
        assert self.refresh(set_up) == (200, None)
        frozen_clock.shift(self.SECOND)
        assert self.refresh(set_up) == (401, 'SIGN_IN_AGAIN')

    def test_with_passwords_on_a_password_session_goes_on(
        self, set_up, test_user2, frozen_clock
    ):
        self.signed_in_with_a_password(set_up, test_user2)
        for _ in range(15):
            frozen_clock.shift(25 * self.DAY)
            assert set_up.session()['id'] == str(test_user2.id)

    def test_a_session_that_says_nothing_of_its_start_is_old_once_they_are_off(
        self, set_up, superuser, test_user2
    ):
        cookie = create_refresh_token({'sub': str(test_user2.id), 'sid': 'earlier'})
        assert self.refresh(self.holding(set_up, cookie)) == (200, None)
        renewed = set_up.client.cookies['refresh_token']
        self.turn_passwords_off(set_up, superuser)

        answer = self.refresh(self.holding(set_up, renewed))

        assert answer == (401, 'SIGN_IN_AGAIN')

    def test_two_tabs_sent_to_the_provider_at_once_both_get_in(
        self, set_up, superuser, test_user2
    ):
        first = set_up.start(next='/items')
        second = set_up.start(next='/warehouse')

        landed = [
            set_up.back(set_up.at_the_provider(address, person.email))
            for address, person in ((first, test_user2), (second, superuser))
        ]

        assert landed == ['/items', '/warehouse']


def _invitation(inviter: User, **changes) -> OrganizationInvitation:
    return OrganizationInvitation(
        **(
            {
                'organization_id': inviter.organization_id,
                'code': uuid.uuid4().hex[:8],
                'created_by': inviter.id,
                'role': 'manager',
                'expires_at': datetime.now(UTC) + timedelta(days=1),
            }
            | changes
        )
    )
