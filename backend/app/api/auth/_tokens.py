from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any
from uuid import uuid4

import jwt
from fastapi import APIRouter, Cookie, Depends, Request, Response, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.deps import get_async_db
from app.core.exceptions import AppException
from app.core.limiter import limiter
from app.core.logging import get_logger
from app.core.network import get_client_ip
from app.core.token_blacklist import token_blacklist
from app.i18n.service import (
    Language,
    get_current_lang,
    get_error_message,
    get_lang_from_header,
)
from app.schemas._common import LogoutResponse
from app.schemas.user import Token
from app.services.auth_service import authenticate_user_async
from app.services.outside_identity_service import (
    Newcomer,
    OutsideIdentity,
    account_for_outside_identity_async,
)
from app.services.sign_in_provider_service import (
    SIGNED_IN_AT,
    THROUGH_PROVIDER,
    refuse_while_passwords_are_off_async,
    sign_in_is_too_old_async,
    sign_in_option_async,
)
from app.services.token_service import (
    create_access_token,
    create_refresh_token,
    verify_token_async,
)

logger = get_logger(__name__)

router = APIRouter()

#: Left in a browser that was signed out of: the next sign-in through a provider
#: has the provider ask who it is, whatever session the provider still holds.
ASK_WHO_COOKIE = 'sign_in_ask_who'
PROVIDER_PATH = '/api/v1/auth/provider'
#: The longest a browser keeps a cookie.
_ASK_WHO_SECONDS = 400 * 24 * 60 * 60

REFRESH_REUSE_GRACE_SECONDS = 10
REFRESH_ABSOLUTE_EXPIRY_GRACE_SECONDS = 86400  # 1-day grace window


def _login_limit(_key: str | None = None) -> str:
    """Resolve the login limit per request, so tests can override the setting.

    slowapi calls limit providers with no arguments or with the bucket key, depending on
    the path, hence the optional parameter.
    """
    return settings.RATE_LIMIT_LOGIN


def _refresh_limit(_key: str | None = None) -> str:
    """Same lazy-resolution pattern as ``_login_limit`` for /auth/refresh."""
    return settings.RATE_LIMIT_REFRESH


@router.post('/login', response_model=Token)
@limiter.limit(_login_limit)
async def login(
    request: Request,
    response: Response,
    form_data: Annotated[OAuth2PasswordRequestForm, Depends()],
    lang: Language = Depends(get_lang_from_header),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """User login (returns JWT token and sets refresh cookie)."""
    await refuse_while_passwords_are_off_async(db)
    user = await authenticate_user_async(
        db,
        form_data.username,
        form_data.password,
        client_ip=get_client_ip(request),
    )
    if not user:
        # The failed attempt just counted has to outlast the 401: the exception unwinds
        # the request's session before its own commit.
        await db.commit()
        raise AppException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code='INVALID_CREDENTIALS',
            message=get_error_message('invalid_credentials', lang),
        )
    return await start_session(response, str(user.id))


async def start_session(
    response: Response, user_id: str, *, through_provider: bool = False
) -> Token:
    """Sign an authenticated account in: a new session's tokens and its cookie.

    Shared by the password login, the sign-in through an outside provider and
    the demo's one-click sandbox, so all hand the browser the same kind of
    session.
    """
    session_id = str(uuid4())

    await token_blacklist.clear_user_family(user_id, session_id)

    access_token_expires = timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    access_token = create_access_token(
        data={'sub': user_id, 'sid': session_id},
        expires_delta=access_token_expires,
    )

    sign_in = {SIGNED_IN_AT: int(datetime.now(UTC).timestamp())}
    if through_provider:
        sign_in[THROUGH_PROVIDER] = True
    refresh_token = create_refresh_token(
        data={'sub': user_id, 'sid': session_id, **sign_in}
    )

    response.set_cookie(
        key='refresh_token',
        value=refresh_token,
        httponly=True,
        secure=not (settings.DEBUG or settings.TESTING),
        samesite='lax',
        path='/',
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60,
    )

    return Token(access_token=access_token, token_type='bearer')


async def start_session_for_outside_identity(
    response: Response,
    db: AsyncSession,
    identity: OutsideIdentity,
    *,
    invite_code: str | None = None,
    newcomer: Newcomer | None = None,
) -> Token:
    """Sign in the person a verified outside identity belongs to."""
    user = await account_for_outside_identity_async(
        db, identity, invite_code=invite_code, newcomer=newcomer
    )
    return await start_session(response, str(user.id), through_provider=True)


async def _refuse_a_sign_in_too_old_async(
    db: AsyncSession, session: Mapping[str, object]
) -> None:
    """Ask for a new sign-in once the provider's last word is too old."""
    if not await sign_in_is_too_old_async(db, session):
        return
    # The way there, for the app to take the person; none while it is hidden.
    option = await sign_in_option_async(db)
    raise AppException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        code='SIGN_IN_AGAIN',
        message=get_error_message('sign_in_again', get_current_lang()),
        extra={'start_url': option.start_url} if option else None,
    )


@router.post(
    '/refresh',
    response_model=Token,
    responses={
        204: {'description': 'No session to refresh — the caller holds no cookie'}
    },
)
@limiter.limit(_refresh_limit)
async def refresh_token(
    request: Request,
    response: Response,
    refresh_token: str | None = Cookie(None),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Token | Response:
    """Refresh JWT token using HttpOnly cookie.

    Implements refresh token rotation: the old refresh token is blacklisted and a new
    one is issued. Reuse of a blacklisted one revokes the entire token family for that
    user, unless it occurs within a short grace window (concurrent requests from a React
    StrictMode double-mount, mobile reloads or several tabs).

    A session opened through the sign-in provider, and every session while passwords
    are off, is renewed for 7 days from its sign-in: after that the answer is 401
    ``SIGN_IN_AGAIN``, with the provider's ``start_url`` while its button is shown.

    A caller with no cookie gets 204: the app asks on every load, before a session
    exists. An unreadable, revoked or expired token is a 401.
    """
    if not refresh_token:
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    is_revoked = await token_blacklist.is_revoked(refresh_token)
    user_id_from_token: str | None = None
    session_id_from_token: str | None = None
    refresh_expires_at: datetime | None = None
    payload: dict[str, Any] = {}
    try:
        payload = jwt.decode(
            refresh_token,
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
            options={'verify_exp': False},
        )
        user_id_from_token = payload.get('sub')
        session_id_from_token = payload.get('sid', user_id_from_token or '')
        exp_ts = payload.get('exp')
        if exp_ts:
            refresh_expires_at = datetime.fromtimestamp(exp_ts, tz=UTC)
        refresh_iat = payload.get('iat')
        if refresh_iat:
            token_age = datetime.now(tz=UTC).timestamp() - refresh_iat
            max_age_seconds = (
                settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 3600
                + REFRESH_ABSOLUTE_EXPIRY_GRACE_SECONDS
            )
            if token_age > max_age_seconds:
                raise AppException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    code='TOKEN_ABSOLUTE_EXPIRY',
                    message=get_error_message(
                        'refresh_token_expired_grace', get_current_lang()
                    ),
                )
    except (jwt.PyJWTError, ValueError) as exc:
        logger.warning('Failed to decode refresh token for refresh: %s', exc)

    is_session_family_revoked = bool(
        user_id_from_token
        and session_id_from_token
        and await token_blacklist.is_user_revoked(
            user_id_from_token, session_id_from_token
        )
    )
    if is_revoked:
        revoked_at = await token_blacklist.get_revoked_at(refresh_token)
        if (
            not is_session_family_revoked
            and revoked_at
            and (datetime.now(tz=UTC) - revoked_at).total_seconds()
            < REFRESH_REUSE_GRACE_SECONDS
        ):
            is_revoked = False

    if is_revoked or is_session_family_revoked:
        if user_id_from_token:
            await token_blacklist.revoke_user_family(
                user_id_from_token, session_id_from_token or ''
            )
        response.delete_cookie(
            'refresh_token',
            path='/',
            secure=not (settings.DEBUG or settings.TESTING),
            httponly=True,
            samesite='lax',
        )
        raise AppException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code='TOKEN_REVOKED',
            message=get_error_message('refresh_token_revoked', get_current_lang()),
        )

    # This endpoint is the one place a refresh token is legitimate.
    user = await verify_token_async(refresh_token, db, expected_type='refresh')
    await _refuse_a_sign_in_too_old_async(db, payload)

    if refresh_expires_at:
        await token_blacklist.revoke(refresh_token, refresh_expires_at)

    access_token_expires = timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    access_token = create_access_token(
        data={'sub': str(user.id), 'sid': session_id_from_token or str(user.id)},
        expires_delta=access_token_expires,
    )

    sign_in = {
        claim: payload[claim]
        for claim in (SIGNED_IN_AT, THROUGH_PROVIDER)
        if claim in payload
    }
    new_refresh = create_refresh_token(
        data={
            'sub': str(user.id),
            'sid': session_id_from_token or str(user.id),
            **sign_in,
        }
    )
    response.set_cookie(
        key='refresh_token',
        value=new_refresh,
        httponly=True,
        secure=not (settings.DEBUG or settings.TESTING),
        samesite='lax',
        path='/',
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60,
    )

    return Token(access_token=access_token, token_type='bearer')


def _family_from(payload: dict[str, Any]) -> tuple[str, str] | None:
    """The (user, session) pair a token names, or ``None`` if it names neither.

    ``sid`` falls back to the user id for tokens minted without that claim, the same
    fallback ``/auth/refresh`` makes.
    """
    user_id = payload.get('sub')
    if not user_id:
        return None
    return str(user_id), str(payload.get('sid') or user_id)


@router.post('/logout', response_model=LogoutResponse)
async def logout(
    response: Response,
    request: Request,
    session_ended: bool = False,
) -> LogoutResponse:
    """User logout.

    - Clears the ``refresh_token`` HttpOnly cookie.
    - Adds the Bearer access token, when one is sent, to the Redis blacklist, so
      it is refused before it expires.
    - Revokes the whole session family: everything else minted under the same
      ``sid`` dies with it, which blacklisting the two tokens of this request
      does not do.
    - Leaves a cookie that has the next sign-in through a provider ask who is
      signing in. Not with ``session_ended``, which the app sends when a session
      ran out and nobody chose to sign out.
    """
    auth_header = request.headers.get('Authorization', '')
    token: str | None = None
    if auth_header.startswith('Bearer '):
        token = auth_header.removeprefix('Bearer ').strip() or None

    family: tuple[str, str] | None = None

    if token:
        try:
            payload = jwt.decode(
                token,
                settings.SECRET_KEY,
                algorithms=[settings.ALGORITHM],
                options={'verify_exp': False},
            )
            family = _family_from(payload) or family
            exp_ts = payload.get('exp')
            if exp_ts:
                expires_at = datetime.fromtimestamp(exp_ts, tz=UTC)
                await token_blacklist.revoke(token, expires_at)
        except jwt.PyJWTError:  # best-effort logout; a bad token must not block
            pass

    rt = request.cookies.get('refresh_token')
    if rt:
        try:
            rt_payload = jwt.decode(
                rt,
                settings.SECRET_KEY,
                algorithms=[settings.ALGORITHM],
                options={'verify_exp': False},
            )
            family = family or _family_from(rt_payload)
            rt_exp = rt_payload.get('exp')
            if rt_exp:
                rt_expires_at = datetime.fromtimestamp(rt_exp, tz=UTC)
                await token_blacklist.revoke(rt, rt_expires_at)
        except jwt.PyJWTError:  # best-effort logout; a bad token must not block
            pass

    if family is not None:
        # Only this session: another device signed in as the same person has its own
        # `sid` and stays signed in.
        await token_blacklist.revoke_user_family(*family)

    response.delete_cookie(
        'refresh_token',
        path='/',
        secure=not (settings.DEBUG or settings.TESTING),
        httponly=True,
        samesite='lax',
    )
    if not session_ended:
        response.set_cookie(
            key=ASK_WHO_COOKIE,
            value='1',
            max_age=_ASK_WHO_SECONDS,
            path=PROVIDER_PATH,
            secure=not (settings.DEBUG or settings.TESTING),
            httponly=True,
            samesite='lax',
        )
    return LogoutResponse(message='Logged out successfully')
