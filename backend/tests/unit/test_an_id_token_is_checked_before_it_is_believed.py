"""What the provider's answer must prove before it names a person.

The answers here are forged with keys of our own, because a real provider does
not send them; the flow against a real provider is in
``tests/integration/test_signing_in_through_a_provider.py``.
"""

from __future__ import annotations

import hmac
import json
import time
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from jwt.algorithms import ECAlgorithm, RSAAlgorithm
from jwt.utils import base64url_encode

from app.core.exceptions import ServiceRejectionError
from app.services import oidc_client

pytestmark = [
    pytest.mark.unit,
    pytest.mark.asyncio,
    pytest.mark.usefixtures('frozen_clock'),
]

REDIRECT = 'https://stock.example.test/api/v1/auth/provider/callback'
FLOW = oidc_client.Flow('the-state', 'the-nonce', 'the-verifier')
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
EC_KEY = ec.generate_private_key(ec.SECP256R1())
MICROSOFT = 'https://login.microsoftonline.com/0b1c/v2.0'


def _jwk(key, kid: str, **extra) -> dict:
    kind = ECAlgorithm if isinstance(key, ec.EllipticCurvePrivateKey) else RSAAlgorithm
    return {**json.loads(kind.to_jwk(key.public_key())), 'kid': kid, **extra}


class Provider:
    """A provider that answers with whatever the test puts in it."""

    def __init__(self, issuer: str = 'https://id.example.test') -> None:
        self.issuer = issuer
        self.metadata: dict = {
            'issuer': issuer,
            'authorization_endpoint': 'https://id.example.test/authorize',
            'token_endpoint': 'https://id.example.test/token',
            'jwks_uri': 'https://id.example.test/keys',
            'response_types_supported': ['code'],
            'token_endpoint_auth_methods_supported': ['client_secret_post'],
        }
        self.keys = [_jwk(KEY, 'k1')]
        self.token = httpx.Response(200, json={})
        self.asked: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(request)
        if request.url.path.endswith('openid-configuration'):
            return httpx.Response(200, json=self.metadata)
        if request.url.path == '/keys':
            return httpx.Response(200, json={'keys': self.keys})
        return self.token

    @property
    def client(self) -> oidc_client.Client:
        return oidc_client.Client(self.issuer, 'inventari', 's3cret/+')

    def claims(self, **changes) -> dict:
        now = int(time.time())
        claims = {
            'iss': self.issuer,
            'aud': 'inventari',
            'sub': 'person-1',
            'iat': now,
            'exp': now + 300,
            'nonce': FLOW.nonce,
            'email': 'ada@example.test',
            'email_verified': True,
            'name': 'Ada',
        } | changes
        return {name: value for name, value in claims.items() if value is not None}

    async def answers(
        self, *, key=KEY, algorithm: str = 'RS256', kid: str | None = 'k1', **changes
    ) -> oidc_client.Answer:
        return await self.answers_with(
            jwt.encode(
                self.claims(**changes),
                key,
                algorithm=algorithm,
                headers={'kid': kid} if kid else None,
            )
        )

    async def answers_with(self, id_token: object) -> oidc_client.Answer:
        self.token = httpx.Response(200, json={'id_token': id_token})
        return await oidc_client.read_answer_async(
            self.client, FLOW, 'the-code', REDIRECT
        )


@pytest.fixture
def provider(monkeypatch: pytest.MonkeyPatch) -> Provider:
    return _served(monkeypatch, Provider())


def _served(monkeypatch: pytest.MonkeyPatch, provider: Provider) -> Provider:
    real = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        'AsyncClient',
        lambda **given: real(transport=httpx.MockTransport(provider), **given),
    )
    return provider


async def _refused(awaitable, key: str) -> ServiceRejectionError:
    with pytest.raises(ServiceRejectionError) as refusal:
        await awaitable
    assert refusal.value.key == key
    return refusal.value


class TestTheAnswer:
    async def test_a_whole_answer_names_the_person(self, provider):
        answer = await provider.answers()

        assert (answer.identity.issuer, answer.identity.subject) == (
            provider.issuer,
            'person-1',
        )
        assert answer.identity.email == 'ada@example.test'
        assert answer.identity.email_verified is True
        assert answer.domain == 'example.test'

    async def test_the_code_is_exchanged_with_the_verifier_and_the_secret(
        self, provider
    ):
        await provider.answers()

        sent = next(r for r in provider.asked if r.url.path == '/token')
        form = {name: v[0] for name, v in parse_qs(sent.content.decode()).items()}
        assert form == {
            'grant_type': 'authorization_code',
            'code': 'the-code',
            'redirect_uri': REDIRECT,
            'code_verifier': FLOW.verifier,
            'client_id': 'inventari',
            'client_secret': 's3cret/+',
        }

    @pytest.mark.parametrize(
        'advertised', [None, ['client_secret_post', 'client_secret_basic']]
    )
    async def test_a_provider_that_takes_the_secret_in_the_header_gets_it_there(
        self, provider, advertised
    ):
        if advertised is None:
            del provider.metadata['token_endpoint_auth_methods_supported']
        else:
            provider.metadata['token_endpoint_auth_methods_supported'] = advertised
        await provider.answers()

        sent = next(r for r in provider.asked if r.url.path == '/token')
        expected = httpx.BasicAuth('inventari', 's3cret%2F%2B')
        assert sent.headers['authorization'] == expected._auth_header
        assert b'client_secret' not in sent.content

    @pytest.mark.parametrize(
        'forged',
        [
            {'iss': 'https://elsewhere.example.test'},
            {'aud': 'another-client'},
            {'aud': ['inventari', 'another-client']},
            {'aud': ['inventari', 'another-client'], 'azp': 'another-client'},
            {'azp': 'another-client'},
            {'nonce': 'another-nonce'},
            {'nonce': None},
            {'exp': 1_000_000_000},
            {'exp': None},
            {'iat': None},
            {'sub': None},
        ],
        ids=lambda changes: ' '.join(f'{k}={v}' for k, v in changes.items()),
    )
    async def test_a_claim_that_is_not_ours_is_refused(self, provider, forged):
        await _refused(provider.answers(**forged), 'sign_in_answer_invalid')

    async def test_another_key_under_our_key_id_is_refused(self, provider):
        await _refused(provider.answers(key=OTHER_KEY), 'sign_in_answer_invalid')

    async def test_a_key_id_the_provider_does_not_publish_is_refused(self, provider):
        await _refused(provider.answers(kid='k2'), 'sign_in_answer_invalid')

    async def test_an_encryption_key_does_not_sign(self, provider):
        provider.keys = [_jwk(KEY, 'k1', use='enc')]
        await _refused(provider.answers(), 'sign_in_answer_invalid')

    async def test_an_unsigned_answer_is_refused(self, provider):
        unsigned = jwt.encode(
            provider.claims(), None, algorithm='none', headers={'kid': 'k1'}
        )
        await _refused(provider.answers_with(unsigned), 'sign_in_answer_invalid')

    @pytest.mark.parametrize('secret', ['client secret', 'public key'])
    async def test_a_shared_secret_signature_is_refused(self, provider, secret):
        """HS256 would let anybody who has the public key sign as the provider."""
        key = provider.client.client_secret.encode()
        if secret == 'public key':
            key = KEY.public_key().public_bytes(Encoding.PEM, PublicFormat.PKCS1)
        # Signed by hand: PyJWT will not sign with a public key.
        parts = ({'alg': 'HS256', 'kid': 'k1'}, provider.claims())
        body = b'.'.join(base64url_encode(json.dumps(part).encode()) for part in parts)
        signature = hmac.digest(key, body, 'sha256')
        forged = (body + b'.' + base64url_encode(signature)).decode()
        await _refused(provider.answers_with(forged), 'sign_in_answer_invalid')

    async def test_an_algorithm_of_another_kind_of_key_is_refused(self, provider):
        """The key id names an RSA key, the header an elliptic curve."""
        await _refused(
            provider.answers(key=EC_KEY, algorithm='ES256'), 'sign_in_answer_invalid'
        )

    async def test_an_elliptic_curve_provider_signs_too(self, provider):
        provider.keys = [_jwk(EC_KEY, 'k1')]
        answer = await provider.answers(key=EC_KEY, algorithm='ES256')
        assert answer.identity.subject == 'person-1'

    @pytest.mark.parametrize('id_token', ['not.a.token', '', None, 7])
    async def test_what_is_no_token_is_refused(self, provider, id_token):
        await _refused(provider.answers_with(id_token), 'sign_in_answer_invalid')


class TestTheAddress:
    @pytest.mark.parametrize('said', [None, False, 'true', 1])
    async def test_only_a_plain_yes_verifies_it(self, provider, said):
        answer = await provider.answers(email_verified=said)
        assert answer.identity.email_verified is False

    @pytest.mark.parametrize(
        ('claims', 'verified'),
        [
            ({'email_verified': True}, False),
            ({'xms_edov': True}, True),
            ({'xms_edov': '1'}, True),
            ({'xms_edov': 'false'}, False),
        ],
        ids=['email_verified alone', 'edov', 'edov as text', 'edov denied'],
    )
    async def test_microsoft_verifies_it_only_by_its_own_claim(
        self, monkeypatch, claims, verified
    ):
        provider = _served(monkeypatch, Provider(MICROSOFT))
        answer = await provider.answers(**claims)
        assert answer.identity.email_verified is verified

    @pytest.mark.parametrize(
        ('claims', 'why'),
        [
            ({}, 'no_claim'),
            ({'email': None}, 'no_address'),
            ({'email': None, 'xms_edov': True}, 'no_address'),
            ({'xms_edov': False}, 'domain'),
        ],
        ids=['no claim', 'no address', 'no address beside the claim', 'a guest'],
    )
    async def test_microsoft_says_which_of_three_things_is_missing(
        self, monkeypatch, claims, why
    ):
        provider = _served(monkeypatch, Provider(MICROSOFT))

        answer = await provider.answers(**claims)

        assert answer.identity.unverified_because == why

    async def test_another_provider_has_one_answer(self, provider):
        answer = await provider.answers(email=None, email_verified=None)

        assert answer.identity.unverified_because == 'unsaid'

    @pytest.mark.parametrize(
        ('email', 'claims', 'verified'),
        [
            ('ada@gmail.com', {}, True),
            ('Ada@GMail.com', {}, True),
            ('office@company.test', {'hd': 'company.test'}, True),
            ('office@company.test', {}, False),
            ('office@company.test', {'hd': ''}, False),
            ('ada@notgmail.com', {}, False),
            ('ada@gmail.com.evil.test', {}, False),
            ('ada@gmail.com', {'email_verified': False}, False),
            (
                'office@company.test',
                {'hd': 'company.test', 'email_verified': False},
                False,
            ),
        ],
    )
    async def test_google_answers_only_for_gmail_and_a_workspace(
        self, monkeypatch, email, claims, verified
    ):
        provider = _served(monkeypatch, Provider('https://accounts.google.com'))

        answer = await provider.answers(email=email, **claims)

        assert answer.identity.email_verified is verified

    async def test_a_personal_google_account_belongs_to_no_domain(self, monkeypatch):
        provider = _served(monkeypatch, Provider('https://accounts.google.com'))

        assert (await provider.answers()).domain is None
        assert (await provider.answers(hd='Example.test')).domain == 'example.test'


class TestTheConnection:
    async def test_the_browser_is_sent_with_state_nonce_and_challenge(self, provider):
        address = await oidc_client.authorization_url_async(
            provider.client, FLOW, REDIRECT
        )

        query = {k: v[0] for k, v in parse_qs(urlsplit(address).query).items()}
        assert query == {
            'response_type': 'code',
            'client_id': 'inventari',
            'redirect_uri': REDIRECT,
            'scope': 'openid email profile',
            'state': 'the-state',
            'nonce': 'the-nonce',
            # printf the-verifier | openssl dgst -sha256 -binary | base64url
            'code_challenge': 'sP6XQ2T7IHwj7eBkdcI9xyC8WxEik0RMQk0tVGDKZPI',
            'code_challenge_method': 'S256',
        }

    @pytest.mark.parametrize(
        ('issuer', 'prompt'),
        [
            ('https://accounts.google.com', 'select_account'),
            ('https://login.microsoftonline.com/0b1c/v2.0', 'select_account'),
            ('https://login.microsoftonline.us/0b1c/v2.0', 'select_account'),
            # Keycloak signs the open session straight in on `select_account`.
            ('https://id.example.test/realms/home', 'login'),
        ],
    )
    async def test_asking_who_is_signing_in_takes_the_providers_own_word(
        self, monkeypatch, issuer, prompt
    ):
        provider = _served(monkeypatch, Provider(issuer))

        address = await oidc_client.authorization_url_async(
            provider.client, FLOW, REDIRECT, ask_who=True
        )

        assert parse_qs(urlsplit(address).query)['prompt'] == [prompt]

    async def test_a_secret_the_provider_does_not_know_fails_the_test(self, provider):
        provider.token = httpx.Response(401, json={'error': 'invalid_client'})
        await _refused(
            oidc_client.check_connection_async(provider.client, REDIRECT),
            'sign_in_client_refused',
        )

    async def test_a_known_client_passes_it(self, provider):
        provider.token = httpx.Response(400, json={'error': 'invalid_grant'})
        await oidc_client.check_connection_async(provider.client, REDIRECT)

    async def test_an_issuer_with_another_name_is_told_its_own(self, provider):
        provider.metadata['issuer'] = 'https://id.example.test/'
        refusal = await _refused(
            oidc_client.check_connection_async(provider.client, REDIRECT),
            'sign_in_issuer_mismatch',
        )
        assert 'https://id.example.test/' in str(refusal)

    async def test_microsofts_shared_address_asks_for_the_tenant(self, provider):
        provider.metadata['issuer'] = (
            'https://login.microsoftonline.com/{tenantid}/v2.0'
        )
        await _refused(
            oidc_client.check_connection_async(provider.client, REDIRECT),
            'sign_in_issuer_needs_tenant',
        )

    async def test_a_list_that_is_no_list_counts_as_left_out(self, provider):
        provider.metadata['response_types_supported'] = 7
        provider.metadata['token_endpoint_auth_methods_supported'] = 7
        provider.token = httpx.Response(400, json={'error': 'invalid_grant'})
        await oidc_client.check_connection_async(provider.client, REDIRECT)
        assert provider.asked[-1].headers['Authorization'].startswith('Basic ')

    async def test_a_redirecting_provider_is_not_followed(self, monkeypatch):
        _served(
            monkeypatch,
            lambda _: httpx.Response(302, headers={'Location': 'https://evil.test/'}),
        )
        await _refused(
            oidc_client.check_connection_async(Provider().client, REDIRECT),
            'sign_in_issuer_unreachable',
        )

    @pytest.mark.parametrize(
        ('address', 'key'),
        [
            ('http://93.184.216.34', 'sign_in_issuer_insecure'),
            ('ftp://id.example.test', 'sign_in_issuer_insecure'),
            ('https://user@id.example.test', 'sign_in_issuer_unsuitable'),
            ('id.example.test', 'sign_in_issuer_unsuitable'),
        ],
    )
    async def test_an_open_or_odd_address_is_refused(self, provider, address, key):
        client = oidc_client.Client(address, 'inventari', 's3cret')
        await _refused(oidc_client.check_connection_async(client, REDIRECT), key)
        assert provider.asked == []

    async def test_an_endpoint_on_the_open_network_must_be_https(self, provider):
        """The issuer's own address does not vouch for where it sends the secret."""
        provider.metadata['token_endpoint'] = 'http://93.184.216.34/token'
        await _refused(
            oidc_client.check_connection_async(provider.client, REDIRECT),
            'sign_in_issuer_insecure',
        )
        assert [r.url.path for r in provider.asked if r.method == 'POST'] == []

    async def test_plain_http_works_inside_the_private_network(self, monkeypatch):
        provider = _served(monkeypatch, Provider('http://10.0.0.5:8080/realms/home'))
        provider.token = httpx.Response(400, json={'error': 'invalid_grant'})
        await oidc_client.check_connection_async(provider.client, REDIRECT)
