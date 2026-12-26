from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import bcrypt
import jwt
from jwt.exceptions import PyJWTError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.exceptions import (
    ForbiddenRejectionError,
    ServiceRejectionError,
    UnauthenticatedRejectionError,
)
from app.i18n.service import get_current_lang, get_error_message
from app.models.user import UNUSABLE_HASH, User
from app.schemas.user import PASSWORD_MAX_BYTES, TokenData

#: A well-formed hash to spend a bcrypt round on where there is none to check.
DUMMY_HASH = '$2b$12$EixZaYVK1fsbw1ZfbX3OXePaWrn96pzvCpJQ7Z3tilM9UAVhQ.qAA'


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a password against a hash.

    One past the bcrypt byte ceiling answers False like any wrong password, and
    still pays a bcrypt round so timing does not tell them apart.
    """
    password_bytes = plain_password.encode('utf-8')
    if hashed_password == UNUSABLE_HASH:
        # No password on the account: refused like a wrong one, at the same cost.
        bcrypt.checkpw(b'no-password', DUMMY_HASH.encode('utf-8'))
        return False
    if len(password_bytes) > PASSWORD_MAX_BYTES:
        bcrypt.checkpw(b'past-the-bcrypt-ceiling', hashed_password.encode('utf-8'))
        return False
    return bcrypt.checkpw(password_bytes, hashed_password.encode('utf-8'))


def get_password_hash(password: str) -> str:
    """Hash a password, with minimal bcrypt rounds under TESTING to keep tests fast.

    One past the byte ceiling is refused with our coded error, not the library's,
    should a path miss its schema check.
    """
    password_bytes = password.encode('utf-8')
    if len(password_bytes) > PASSWORD_MAX_BYTES:
        raise ServiceRejectionError('password_too_long', max_bytes=PASSWORD_MAX_BYTES)
    salt = bcrypt.gensalt(rounds=4) if settings.TESTING else bcrypt.gensalt()
    hashed = bcrypt.hashpw(password_bytes, salt)
    return hashed.decode('utf-8')


# JWT ``type`` claim values (not secrets — ruff's S105 heuristic
# flags any constant whose name ends in TOKEN).
ACCESS_TOKEN_TYPE = 'access'  # noqa: S105
REFRESH_TOKEN_TYPE = 'refresh'  # noqa: S105


def create_access_token(
    data: dict[str, Any], expires_delta: timedelta | None = None
) -> str:
    """Create a new JWT token."""
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.now(UTC) + expires_delta
    else:
        expire = datetime.now(UTC) + timedelta(
            minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES
        )
    # ``iat`` lets a credential change invalidate only older tokens; ``type`` keeps
    # a refresh token from passing as a Bearer access token.
    to_encode.update(
        {'exp': expire, 'iat': datetime.now(UTC), 'type': ACCESS_TOKEN_TYPE}
    )
    encoded_jwt = jwt.encode(
        to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM
    )
    return encoded_jwt


def create_refresh_token(
    data: dict[str, Any], expires_delta: timedelta | None = None
) -> str:
    """Create a new Refresh Token."""
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.now(UTC) + expires_delta
    else:
        expire = datetime.now(UTC) + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    to_encode.update(  # iat drives credential-change checks, type the kind
        {'exp': expire, 'iat': datetime.now(UTC), 'type': REFRESH_TOKEN_TYPE}
    )
    to_encode.setdefault('jti', str(uuid4()))
    encoded_jwt = jwt.encode(
        to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM
    )
    return encoded_jwt


PASSWORD_RESET_TOKEN_EXPIRE_MINUTES = 30


def create_password_reset_token(user_id: UUID) -> str:
    """Short-lived JWT for password reset.

    Carries a ``type: 'password_reset'`` claim so the same secret key cannot
    be confused with access/refresh tokens. A unique ``jti`` lets us identify
    individual reset attempts in logs.
    """
    expire = datetime.now(UTC) + timedelta(minutes=PASSWORD_RESET_TOKEN_EXPIRE_MINUTES)
    to_encode = {
        'sub': str(user_id),
        'exp': expire,
        'type': 'password_reset',
        'jti': str(uuid4()),
    }
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


DEMO_SANDBOX_COOKIE_DAYS = 2


def create_demo_sandbox_token(user_id: UUID) -> str:
    """The way back into a demo visitor's own sandbox, kept in a cookie.

    Its own ``type`` keeps it from passing as an access or refresh token. It
    outlives the night on purpose: the reset deletes the account it names, and
    a token naming nobody simply leads to a fresh sandbox.
    """
    expire = datetime.now(UTC) + timedelta(days=DEMO_SANDBOX_COOKIE_DAYS)
    to_encode = {'sub': str(user_id), 'exp': expire, 'type': 'demo_sandbox'}
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def read_demo_sandbox_subject(token: str) -> UUID | None:
    """The account a sandbox cookie names, or None for anything else."""
    try:
        payload = jwt.decode(
            token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM]
        )
    except PyJWTError:
        return None
    if payload.get('type') != 'demo_sandbox':
        return None
    try:
        return UUID(str(payload.get('sub')))
    except ValueError:
        return None


def read_password_reset_claims(token: str) -> tuple[UUID, str, datetime] | None:
    """Return ``(user_id, jti, expires_at)`` for a valid reset token, else None.

    ``jti`` and expiry let the reset flow burn the token after first use, so a
    leaked link cannot be replayed.
    """
    try:
        payload = jwt.decode(
            token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM]
        )
    except PyJWTError:
        return None
    if payload.get('type') != 'password_reset':
        return None
    sub = payload.get('sub')
    jti = payload.get('jti')
    exp = payload.get('exp')
    if not isinstance(sub, str) or not sub or not isinstance(jti, str) or not exp:
        return None
    try:
        return UUID(sub), jti, datetime.fromtimestamp(exp, tz=UTC)
    except ValueError:
        return None


async def verify_token_async(
    token: str, db: AsyncSession, *, expected_type: str = ACCESS_TOKEN_TYPE
) -> User:
    """Resolve the user behind *token*, or refuse it (401; 403 if blocked).

    ``expected_type`` is enforced, or a refresh token would be a 30-day access
    token outside rotation. A token without ``type`` is rejected too.
    """
    credentials_exception = UnauthenticatedRejectionError('token_invalid')
    try:
        payload = jwt.decode(
            token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM]
        )
        user_id: str | None = payload.get('sub')
        if user_id is None:
            raise credentials_exception
        if payload.get('type') != expected_type:
            raise credentials_exception
        token_data = TokenData(user_id=UUID(user_id))
    except (PyJWTError, ValueError):
        raise credentials_exception from None

    # A password reset/change invalidates older tokens, a stolen refresh token
    # included. Imported here: token_blacklist pulls in app.config at call time.
    from app.core.token_blacklist import token_blacklist

    if await token_blacklist.is_issued_before_credential_change(
        user_id, payload.get('iat')
    ):
        raise credentials_exception

    # The session family too (reuse detection, GDPR delete): access tokens already
    # minted must not outlive it. Tokens without ``sid`` use the user-wide key.
    if await token_blacklist.is_user_revoked(user_id, payload.get('sid') or ''):
        raise credentials_exception

    result = await db.execute(select(User).where(User.id == token_data.user_id))
    user = result.scalar_one_or_none()
    # A session is a person's: an assistant has its keys and nothing else.
    if user is None or user.is_assistant:
        raise credentials_exception

    # Check if user is blocked (admin/SaaS block — fail-fast with a reason)
    if user.is_blocked:
        raise ForbiddenRejectionError(
            'user_blocked',
            reason=user.blocking_reason
            or get_error_message('user_blocked_no_reason', get_current_lang()),
        )

    # An issued token must not outlive deactivation.
    if not user.is_active:
        raise UnauthenticatedRejectionError('token_invalid')

    return user
