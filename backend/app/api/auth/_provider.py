"""Signing in through the installation's OpenID Connect provider.

Two browser navigations, not API calls: ``/start`` sends the person to the
provider and ``/callback`` takes them back into the app. Neither answers with
JSON; a refusal returns to the sign-in screen with its code in the address.
"""

import re
import secrets
from dataclasses import asdict
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode

import jwt
from fastapi import APIRouter, Depends, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.deps import get_async_db
from app.core.exceptions import ServiceRejectionError
from app.core.limiter import limiter
from app.i18n.service import get_current_lang, get_error_message
from app.services import oidc_client
from app.services._org_membership import open_invitation
from app.services.sign_in_provider_service import (
    client_of,
    enabled_provider_async,
    newcomer_for,
    note_proof_async,
    passwords_are_off_async,
    redirect_uri,
)

from ._tokens import (
    ASK_WHO_COOKIE,
    PROVIDER_PATH,
    _login_limit,
    start_session_for_outside_identity,
)

router = APIRouter()

_COOKIE = 'sign_in_flow'
_FLOW_TYPE = 'sign_in_flow'
_FLOW_LIFETIME = timedelta(minutes=10)
#: An address inside the app, never another site's.
_IN_APP = re.compile(r'/(?![/\\])[^\x00-\x20\\]*')
#: The settings page, where a superuser tries the provider while signed in.
_TRIAL_PAGE = '/settings/sign-in'
#: Refusals whose sentence holds no value of its own; any other gets the general one.
_SAID_AS_IS = frozenset(
    {
        'account_inactive',
        'invitation_code_invalid',
        'invitation_other_address',
        'organization_member_limit',
        'outside_email_ambiguous',
        'outside_email_claim_missing',
        'outside_email_domain_unverified',
        'outside_email_missing',
        'outside_email_unverified',
        'outside_identity_incomplete',
        'outside_identity_not_invited',
        'outside_identity_other_subject',
        'outside_identity_several_invitations',
        'sign_in_cancelled',
        'sign_in_client_refused',
        'sign_in_expired',
        'sign_in_issuer_unreachable',
        'sign_in_provider_off',
        'sign_in_secret_unreadable',
    }
)
#: Refusals the administrator trying the provider is told more about.
_SAID_ON_TRIAL = {'outside_email_claim_missing': 'outside_email_claim_missing_trial'}
#: Refusals that advise a password, as they are said while passwords are off.
_SAID_WITHOUT_PASSWORDS = {
    code: f'{code}_passwords_off'
    for code in (
        'outside_email_ambiguous',
        'outside_email_claim_missing',
        'outside_email_domain_unverified',
        'outside_email_missing',
        'outside_email_unverified',
        'outside_identity_other_subject',
    )
}


def _in_app(path: str) -> str:
    return f'{settings.FRONTEND_URL.rstrip("/")}{path}'


def _cookie_of(state: str) -> str:
    """One cookie per flow: two tabs sent to the provider at once both finish."""
    return f'{_COOKIE}_{state[:16]}'


def _to_app(
    path: str, *, refusal: str | None = None, spent: str | None = None
) -> RedirectResponse:
    """Into the app, dropping the cookie of the flow that is over."""
    if refusal:
        page = _TRIAL_PAGE if path == _TRIAL_PAGE else '/login'
        path = f'{page}?{urlencode({"signInError": refusal})}'
    response = RedirectResponse(_in_app(path), status_code=303)
    if spent:
        response.delete_cookie(
            spent,
            path=PROVIDER_PATH,
            secure=not (settings.DEBUG or settings.TESTING),
            httponly=True,
            samesite='lax',
        )
    response.headers['Cache-Control'] = 'no-store'
    return response


def _seal(flow: oidc_client.Flow, path: str, invite: str | None) -> str:
    return jwt.encode(
        {
            **asdict(flow),
            'next': path,
            'invite': invite,
            'type': _FLOW_TYPE,
            'exp': datetime.now(UTC) + _FLOW_LIFETIME,
        },
        settings.SECRET_KEY,
        algorithm=settings.ALGORITHM,
    )


def _unseal(cookie: str | None) -> tuple[oidc_client.Flow, str, str | None] | None:
    """The flow this browser started, or None when it started none."""
    try:
        kept = jwt.decode(
            cookie or '',
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
            options={'require': ['exp']},
        )
    except jwt.PyJWTError:
        return None
    if kept.get('type') != _FLOW_TYPE:
        return None
    flow = oidc_client.Flow(kept['state'], kept['nonce'], kept['verifier'])
    return flow, kept['next'], kept['invite']


class SignInRefusal(BaseModel):
    message: str


@router.get('/refusal', response_model=SignInRefusal)
async def read_sign_in_refusal(
    code: str,
    trial: bool = False,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> SignInRefusal:
    """The sentence for a refusal code the sign-in screen was opened with.

    The address carries a code, not the sentence, so a crafted link cannot put
    words of its own on the sign-in screen. *trial* asks for the words meant for
    the administrator who tried the provider from its settings.
    """
    key = code if code in _SAID_AS_IS else 'sign_in_answer_invalid'
    if trial:
        key = _SAID_ON_TRIAL.get(key, key)
    if key in _SAID_WITHOUT_PASSWORDS and await passwords_are_off_async(db):
        key = _SAID_WITHOUT_PASSWORDS[key]
    return SignInRefusal(message=get_error_message(key, get_current_lang()))


@router.get('/start', status_code=303, response_class=RedirectResponse)
@limiter.limit(_login_limit)
async def start_provider_sign_in(
    request: Request,
    next: str = '/',
    invite: str | None = None,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> RedirectResponse:
    """Send the browser to the sign-in provider."""
    path = next if _IN_APP.fullmatch(next) else '/'
    provider = await enabled_provider_async(db)
    if provider is None:
        return _to_app(path, refusal='sign_in_provider_off')
    flow = oidc_client.Flow.new()
    try:
        address = await oidc_client.authorization_url_async(
            client_of(provider),
            flow,
            redirect_uri(),
            ask_who=ASK_WHO_COOKIE in request.cookies,
        )
    except ServiceRejectionError as refused:
        return _to_app(path, refusal=refused.key)
    response = RedirectResponse(address, status_code=303)
    response.set_cookie(
        _cookie_of(flow.state),
        _seal(flow, path, invite),
        max_age=int(_FLOW_LIFETIME.total_seconds()),
        path=PROVIDER_PATH,
        secure=not (settings.DEBUG or settings.TESTING),
        httponly=True,
        # Lax, not strict: the answer arrives as a navigation from the provider.
        samesite='lax',
    )
    response.headers['Cache-Control'] = 'no-store'
    return response


@router.get('/callback', status_code=303, response_class=RedirectResponse)
@limiter.limit(_login_limit)
async def finish_provider_sign_in(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    iss: str | None = None,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> RedirectResponse:
    """Check the provider's answer and open a session for the person it names."""
    cookie = _cookie_of(state or '')
    kept = _unseal(request.cookies.get(cookie))
    if kept is None:
        return _to_app('/', refusal='sign_in_expired')
    flow, path, invite = kept
    # The cookie's name holds only the start of the state.
    if not secrets.compare_digest(flow.state.encode(), (state or '').encode()):
        return _to_app(path, refusal='sign_in_expired')

    def refused_with(key: str) -> RedirectResponse:
        return _to_app(path, refusal=key, spent=cookie)

    provider = await enabled_provider_async(db)
    if provider is None:
        return refused_with('sign_in_provider_off')
    if error == 'access_denied':
        return refused_with('sign_in_cancelled')
    # RFC 9207: a provider that names itself in the answer must be this one.
    if not code or iss not in (None, provider.issuer):
        return refused_with('sign_in_answer_invalid')
    response = _to_app(path, spent=cookie)
    try:
        answer = await oidc_client.read_answer_async(
            client_of(provider), flow, code, redirect_uri()
        )
        await start_session_for_outside_identity(
            response,
            db,
            answer.identity,
            invite_code=invite,
            newcomer=newcomer_for(provider, answer),
        )
        await note_proof_async(db, provider, answer.identity)
        # Somebody has said who they are since the last sign-out.
        response.delete_cookie(
            ASK_WHO_COOKIE,
            path=PROVIDER_PATH,
            secure=not (settings.DEBUG or settings.TESTING),
            httponly=True,
            samesite='lax',
        )
        if invite and await open_invitation(db, invite):
            # Somebody who had an account already: /join spends the invitation.
            response.headers['Location'] = _in_app(
                f'/join?{urlencode({"code": invite})}'
            )
    except ServiceRejectionError as refused:
        # Answered, not raised, so what was written before it must be undone here.
        await db.rollback()
        blocked = refused.key == 'user_blocked'
        return refused_with('account_inactive' if blocked else refused.key)
    return response
