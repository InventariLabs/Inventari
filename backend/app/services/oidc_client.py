"""The OpenID Connect side of signing in: authorization code flow with PKCE.

Knows the protocol and nothing of accounts: :func:`read_answer_async` turns a
provider's answer into an ``OutsideIdentity`` once every check has passed.
"""

import base64
import hashlib
import ipaddress
import json
import secrets
import socket
from dataclasses import dataclass
from functools import partial
from typing import Self
from urllib.parse import quote, urlencode, urlsplit

import httpx
import jwt

from app.core.async_utils import run_sync_in_thread
from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.ssrf_guard import _is_private_ip
from app.services.outside_identity_service import OutsideIdentity, Unverified

logger = get_logger(__name__)

SCOPE = 'openid email profile'
#: Never HS*: the client secret, or a public key read as one, would sign.
_ALGORITHMS = frozenset(
    {
        'RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512',
        'ES256', 'ES384', 'ES512', 'EdDSA',
    }
)  # fmt: skip
_CLOCK_SKEW_SECONDS = 60
_TIMEOUT = httpx.Timeout(10.0)
_MAX_BYTES = 1_000_000

_GOOGLE = 'https://accounts.google.com'
_MICROSOFT_HOSTS = frozenset(
    {
        'login.microsoftonline.com',
        'login.microsoftonline.us',
        'login.partner.microsoftonline.cn',
    }
)


@dataclass(frozen=True)
class Client:
    issuer: str
    client_id: str
    client_secret: str


@dataclass(frozen=True)
class Flow:
    """The secrets of one sign-in, kept by the browser that started it."""

    state: str
    nonce: str
    verifier: str

    @classmethod
    def new(cls) -> Self:
        return cls(*(secrets.token_urlsafe(48) for _ in range(3)))


@dataclass(frozen=True)
class Answer:
    identity: OutsideIdentity
    #: The organization's domain the provider places the person in, or None.
    domain: str | None


@dataclass(frozen=True)
class _Metadata:
    authorization_endpoint: str
    token_endpoint: str
    jwks_uri: str
    secret_in_body: bool


async def _refuse_open_transport(url: object) -> str:
    """*url*, when it is https, or http to a host on the private network."""
    parts = urlsplit(url) if isinstance(url, str) else None
    if parts is None or not parts.hostname or parts.username or parts.fragment:
        raise ServiceRejectionError('sign_in_issuer_unsuitable')
    if parts.scheme == 'https':
        return str(url)
    if parts.scheme == 'http':
        try:
            found = await run_sync_in_thread(
                partial(
                    socket.getaddrinfo,
                    parts.hostname,
                    parts.port,
                    type=socket.SOCK_STREAM,
                )
            )
        except OSError as exc:
            raise ServiceRejectionError('sign_in_issuer_unreachable') from exc
        addresses = [str(entry[4][0]).split('%')[0] for entry in found]
        if addresses and all(
            _is_private_ip(str(ipaddress.ip_address(address))) for address in addresses
        ):
            return str(url)
    raise ServiceRejectionError('sign_in_issuer_insecure')


async def _ask(
    method: str,
    url: str,
    *,
    form: dict[str, str] | None = None,
    login: httpx.Auth | None = None,
) -> tuple[int, dict[str, object] | None]:
    """Status and JSON object of an answer; None where the body is no object."""
    body = b''
    try:
        async with (
            httpx.AsyncClient(timeout=_TIMEOUT, follow_redirects=False) as http,
            http.stream(
                method,
                url,
                headers={'Accept': 'application/json'},
                data=form,
                auth=login,
            ) as response,
        ):
            async for chunk in response.aiter_bytes():
                body += chunk
                if len(body) > _MAX_BYTES:
                    raise ServiceRejectionError('sign_in_issuer_unsuitable')
    except (httpx.HTTPError, httpx.InvalidURL) as exc:
        logger.warning('Sign-in provider did not answer at %s: %s', url, exc)
        raise ServiceRejectionError('sign_in_issuer_unreachable') from exc
    try:
        parsed = json.loads(body)
    except ValueError:
        parsed = None
    return response.status_code, parsed if isinstance(parsed, dict) else None


def _listed(value: object) -> list[object]:
    return value if isinstance(value, list) else []


async def _discover(issuer: str) -> _Metadata:
    await _refuse_open_transport(issuer)
    status, found = await _ask(
        'GET', f'{issuer.rstrip("/")}/.well-known/openid-configuration'
    )
    if status != 200 or found is None:
        raise ServiceRejectionError('sign_in_issuer_unreachable')
    named = found.get('issuer')
    if named != issuer:
        # Microsoft's shared addresses name a template instead of a tenant.
        if isinstance(named, str) and '{tenantid}' in named:
            raise ServiceRejectionError('sign_in_issuer_needs_tenant')
        raise ServiceRejectionError('sign_in_issuer_mismatch', issuer=str(named)[:255])
    if 'code' not in (_listed(found.get('response_types_supported')) or ['code']):
        raise ServiceRejectionError('sign_in_issuer_unsuitable')
    methods = _listed(found.get('token_endpoint_auth_methods_supported'))
    return _Metadata(
        authorization_endpoint=await _refuse_open_transport(
            found.get('authorization_endpoint')
        ),
        token_endpoint=await _refuse_open_transport(found.get('token_endpoint')),
        jwks_uri=await _refuse_open_transport(found.get('jwks_uri')),
        # The header is the protocol's default; a provider says when it is not.
        secret_in_body='client_secret_basic' not in methods
        and 'client_secret_post' in methods,
    )


async def _signing_keys(jwks_uri: str) -> list[jwt.PyJWK]:
    status, found = await _ask('GET', jwks_uri)
    if status != 200 or found is None:
        raise ServiceRejectionError('sign_in_issuer_unreachable')
    try:
        keys = jwt.PyJWKSet.from_dict(found).keys
    except (jwt.PyJWTError, AttributeError, TypeError) as exc:
        raise ServiceRejectionError('sign_in_issuer_unsuitable') from exc
    return [key for key in keys if key.public_key_use in (None, 'sig')]


async def _exchange(
    client: Client, metadata: _Metadata, code: str, verifier: str, redirect_uri: str
) -> tuple[int, dict[str, object] | None]:
    form = {
        'grant_type': 'authorization_code',
        'code': code,
        'redirect_uri': redirect_uri,
        'code_verifier': verifier,
    }
    if metadata.secret_in_body:
        form |= {'client_id': client.client_id, 'client_secret': client.client_secret}
        return await _ask('POST', metadata.token_endpoint, form=form)
    # RFC 6749 §2.3.1: both halves are form-encoded before they are joined.
    login = httpx.BasicAuth(
        quote(client.client_id, safe=''), quote(client.client_secret, safe='')
    )
    return await _ask('POST', metadata.token_endpoint, form=form, login=login)


async def check_connection_async(client: Client, redirect_uri: str) -> None:
    """Raise unless the provider answers and knows this client and secret.

    The secret is tried with a code nobody issued: a provider that knows the
    client complains about the code. The redirect address and the claims are
    proved only by a real sign-in.
    """
    metadata = await _discover(client.issuer)
    if not await _signing_keys(metadata.jwks_uri):
        raise ServiceRejectionError('sign_in_issuer_unsuitable')
    status, answer = await _exchange(
        client, metadata, 'connection-test', secrets.token_urlsafe(48), redirect_uri
    )
    if status >= 500 or answer is None:
        raise ServiceRejectionError('sign_in_issuer_unreachable')
    if status == 401 or answer.get('error') in (
        'invalid_client',
        'unauthorized_client',
    ):
        raise ServiceRejectionError('sign_in_client_refused')


def _asking_who(issuer: str) -> str:
    """The ``prompt`` that makes the provider ask who is signing in although it
    still holds somebody's session.

    Google and Microsoft answer ``select_account`` with their account chooser. A
    provider may ignore that value, so any other one is told ``login``.
    """
    if issuer == _GOOGLE or urlsplit(issuer).hostname in _MICROSOFT_HOSTS:
        return 'select_account'
    return 'login'


async def authorization_url_async(
    client: Client, flow: Flow, redirect_uri: str, *, ask_who: bool = False
) -> str:
    """Where to send the browser to sign in; *ask_who* when the provider's open
    session must not decide who that is."""
    metadata = await _discover(client.issuer)
    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(flow.verifier.encode()).digest()
    )
    prompt = {'prompt': _asking_who(client.issuer)} if ask_who else {}
    query = urlencode(
        prompt
        | {
            'response_type': 'code',
            'client_id': client.client_id,
            'redirect_uri': redirect_uri,
            'scope': SCOPE,
            'state': flow.state,
            'nonce': flow.nonce,
            'code_challenge': challenge.rstrip(b'=').decode(),
            'code_challenge_method': 'S256',
        }
    )
    joint = '&' if urlsplit(metadata.authorization_endpoint).query else '?'
    return f'{metadata.authorization_endpoint}{joint}{query}'


def _claims(
    id_token: str, keys: list[jwt.PyJWK], client: Client, nonce: str
) -> dict[str, object]:
    """The ID token's claims, after signature, issuer, audience, expiry and nonce."""
    header = jwt.get_unverified_header(id_token)
    algorithm = header.get('alg')
    if algorithm not in _ALGORITHMS:
        raise jwt.InvalidAlgorithmError('signature algorithm not accepted')
    kid = header.get('kid')
    candidates = [key for key in keys if kid is None or key.key_id == kid]
    if len(candidates) != 1:
        raise jwt.InvalidKeyError('no single key signs this token')
    claims: dict[str, object] = jwt.decode(
        id_token,
        candidates[0].key,
        algorithms=[algorithm],
        issuer=client.issuer,
        audience=client.client_id,
        leeway=_CLOCK_SKEW_SECONDS,
        options={'require': ['iss', 'aud', 'sub', 'exp', 'iat']},
    )
    party = claims.get('azp')
    several = len(_listed(claims['aud'])) > 1
    if (party is not None or several) and party != client.client_id:
        raise jwt.InvalidAudienceError('issued to another client')
    given = claims.get('nonce')
    if not isinstance(given, str) or not secrets.compare_digest(
        given.encode(), nonce.encode()
    ):
        raise jwt.InvalidTokenError('nonce mismatch')
    return claims


def _vouches_for_address(issuer: str, claims: dict[str, object]) -> bool:
    """Whether the provider says the address is the person's own.

    Microsoft's ``email`` is whatever a tenant's administrator typed; there only
    ``xms_edov`` (the domain's owner is verified) counts, and it arrives as a
    boolean or as text.

    Google checked an address of somebody else's domain once, when the personal
    account was made, and it may have changed hands since. It answers only for
    Gmail and for a Workspace, which it names in ``hd``.
    """
    if urlsplit(issuer).hostname in _MICROSOFT_HOSTS:
        return str(claims.get('xms_edov')).lower() in ('true', '1')
    if claims.get('email_verified') is not True:
        return False
    if issuer != _GOOGLE:
        return True
    return bool(claims.get('hd')) or str(claims.get('email')).lower().endswith(
        '@gmail.com'
    )


def _why_unverified(
    issuer: str, email: str | None, claims: dict[str, object]
) -> Unverified:
    """What keeps an address from counting.

    Microsoft returns ``xms_edov`` only beside an ``email``, so a missing
    address is looked for first; a claim missing beside one is the
    application's to add.
    """
    if urlsplit(issuer).hostname not in _MICROSOFT_HOSTS:
        return 'unsaid'
    if not email:
        return 'no_address'
    if claims.get('xms_edov') is None:
        return 'no_claim'
    return 'domain'


def _domain(issuer: str, email: str | None, claims: dict[str, object]) -> str | None:
    """Google's ``hd``, because a personal Google account can carry any address;
    elsewhere the domain of the address."""
    if issuer == _GOOGLE:
        hosted = claims.get('hd')
        return hosted.lower() if isinstance(hosted, str) else None
    return email.rpartition('@')[2].lower() if email else None


async def read_answer_async(
    client: Client, flow: Flow, code: str, redirect_uri: str
) -> Answer:
    """Exchange *code* and return whom the checked ID token names."""
    metadata = await _discover(client.issuer)
    status, answer = await _exchange(
        client, metadata, code, flow.verifier, redirect_uri
    )
    id_token = (answer or {}).get('id_token')
    if status != 200 or not isinstance(id_token, str):
        logger.warning(
            'Sign-in provider refused the code: %s %s',
            status,
            (answer or {}).get('error'),
        )
        raise ServiceRejectionError('sign_in_answer_invalid')
    keys = await _signing_keys(metadata.jwks_uri)
    try:
        claims = _claims(id_token, keys, client, flow.nonce)
    except (jwt.PyJWTError, TypeError) as exc:
        # A key of another kind than the algorithm's is a TypeError.
        logger.warning('ID token refused: %s', exc)
        raise ServiceRejectionError('sign_in_answer_invalid') from exc
    email, name = claims.get('email'), claims.get('name')
    email = email if isinstance(email, str) else None
    return Answer(
        identity=OutsideIdentity(
            issuer=client.issuer,
            subject=str(claims['sub']),
            email=email,
            email_verified=_vouches_for_address(client.issuer, claims),
            full_name=name if isinstance(name, str) else None,
            unverified_because=_why_unverified(client.issuer, email, claims),
        ),
        domain=_domain(client.issuer, email, claims),
    )
