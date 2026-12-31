from uuid import UUID

import jwt
from fastapi import Cookie, Depends, Request
from fastapi.security import APIKeyHeader, OAuth2PasswordBearer
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import lazyload
from starlette.requests import HTTPConnection

from app.config import settings
from app.core.audit_actor import set_api_key_actor
from app.core.contracts import (
    API_KEY_HEADER,
    API_KEY_PREFIX,
    OrganizationDTO,
    SystemPermission,
    UserContextDTO,
)
from app.core.datetimes import set_request_country
from app.core.exceptions import (
    ForbiddenRejectionError,
    UnauthenticatedRejectionError,
)
from app.core.token_blacklist import token_blacklist
from app.database import get_async_db
from app.i18n.service import get_current_lang, get_error_message
from app.models.user import User
from app.services import permissions_service
from app.services._org_reads import DEFERRED_DTO_COLUMNS
from app.services.sign_in_provider_service import sign_in_is_too_old_async
from app.services.token_service import verify_token_async


class _SessionToken(OAuth2PasswordBearer):
    """The bearer token, unless the request carries an API key in its own header.

    A request with neither is refused here in the coded envelope, not with the
    framework's bare ``Not authenticated``.
    """

    async def __call__(self, request: HTTPConnection) -> str | None:
        if request.headers.get(API_KEY_HEADER):
            return None
        token = await super().__call__(request)
        if token is None:
            raise UnauthenticatedRejectionError('not_authenticated')
        return token


# OpenAPI importers key on this scheme name.
oauth2_scheme = _SessionToken(
    tokenUrl='/api/v1/auth/login',
    scheme_name='OAuth2PasswordBearer',
    auto_error=False,
)
api_key_header = APIKeyHeader(
    name=API_KEY_HEADER, scheme_name='ApiKey', auto_error=False
)

#: Where an API-key request's user carries the key's permission list.
_API_KEY_PERMISSIONS_ATTR = '_api_key_permissions'


class InvalidApiKeyError(UnauthenticatedRejectionError):
    """Always ``INVALID_API_KEY``; *reason* picks the sentence (a typo, a lapsed or
    a revoked key each have their own)."""

    def __init__(self, reason: str | None) -> None:
        super().__init__('invalid_api_key')
        if reason:
            self.key = f'api_key_{reason}'
            self.args = (self.sentence(get_current_lang()),)

    @property
    def code(self) -> str:
        return 'INVALID_API_KEY'


async def resolve_notification_user(
    user_id: UUID | str,
) -> tuple[UUID | None, UUID | None, bool]:
    """``(user_id, organization_id, is_blocked)`` for the WebSocket.

    A short-lived session, not held for the connection. ``user_id`` is None for a
    missing or inactive user (refuse the connection). The organization comes from
    the user record, never the client; a blocked user gets its own close code.
    """
    from app.database import AsyncSessionLocal

    if AsyncSessionLocal is None:
        return None, None, False
    async with AsyncSessionLocal() as session:
        user = await session.get(User, UUID(str(user_id)))
    if user is None or not user.is_active:
        return None, None, False
    return user.id, user.organization_id, user.is_blocked


def _note_request_country(user: User) -> None:
    """Let printed dates follow the organization's country; the organization is
    already loaded, so no query."""
    set_request_country(user.organization.country if user.organization else None)


async def get_current_user(
    request: Request,
    token: str | None = Depends(oauth2_scheme),
    api_key: str | None = Depends(api_key_header),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> User:
    """The logged-in user, from the JWT or an API key.

    A key sent as ``Authorization: Bearer``, recognised by its prefix, is still
    honoured for one minor release with a ``Deprecation`` header
    (``app._middleware``).
    """
    # Without the key header the scheme already refused a missing bearer token.
    credential = api_key or token or ''

    # --- API Key flow ---
    if api_key or credential.startswith(API_KEY_PREFIX):
        from app.core.api_key_auth import (
            api_key_scopes_admit,
            explain_api_key_refusal,
            resolve_api_key,
        )

        identity = await resolve_api_key(db, credential)
        if identity is None:
            raise InvalidApiKeyError(await explain_api_key_refusal(db, credential))
        # A scoped key reaches only the endpoints that guard its scopes'
        # permissions; refused here, since most reads ask for no permission.
        if identity.scopes and not api_key_scopes_admit(
            identity.scopes, request.scope.get('route')
        ):
            raise ForbiddenRejectionError(
                'api_key_scope_refused', scope=', '.join(identity.scopes)
            )
        user = await db.get(User, identity.user_id)
        if not user or not user.is_active:
            raise UnauthenticatedRejectionError('api_key_owner_inactive')
        # Blocking covers API keys too.
        if user.is_blocked:
            raise ForbiddenRejectionError(
                'user_blocked',
                reason=user.blocking_reason
                or get_error_message('user_blocked_no_reason', get_current_lang()),
            )
        # So does revoking the user's token family.
        if await token_blacklist.is_user_revoked(str(user.id)):
            raise UnauthenticatedRejectionError('token_invalid')
        # The request acts with the key's list, not the owner's; kept on the
        # instance, so it dies with the session.
        vars(user)[_API_KEY_PERMISSIONS_ATTR] = identity.permissions
        # The journal names the key, which ties the entry to it after revocation.
        set_api_key_actor(
            identity.key_prefix, identity.name, is_assistant=user.is_assistant
        )
        _note_request_country(user)
        return user

    # --- Standard JWT flow ---
    if await token_blacklist.is_revoked(credential):
        raise UnauthenticatedRejectionError('token_invalid')
    user = await verify_token_async(credential, db)
    _note_request_country(user)
    return user


async def user_from_refresh_cookie(
    db: AsyncSession, refresh_token: str | None
) -> User | None:
    """The user of the HttpOnly refresh_token cookie, for media requests that
    cannot send a bearer header. Never rotates or reissues tokens.

    Returns None if the cookie is absent, malformed, expired, revoked, older than
    a password change, not a refresh token, waiting for a new sign-in, or the user
    is inactive, blocked or an assistant. It authenticates, so unlike
    ``/auth/refresh`` it must honour ``exp``.
    """
    if not refresh_token:
        return None
    try:
        payload = jwt.decode(
            refresh_token,
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
            options={'verify_exp': True},
        )
    except jwt.ExpiredSignatureError:
        # An expired cookie must not authenticate.
        return None
    except jwt.PyJWTError:
        return None
    user_id = payload.get('sub')
    session_id = payload.get('sid', user_id or '')
    if not user_id:
        return None
    # Only a refresh token belongs in this cookie.
    if payload.get('type') != 'refresh':
        return None
    # Revocation (logout, token family) as in the bearer flow.
    if await token_blacklist.is_revoked(refresh_token):
        return None
    if await token_blacklist.is_user_revoked(user_id, session_id):
        return None
    # A password change kills the cookie too.
    if await token_blacklist.is_issued_before_credential_change(
        user_id, payload.get('iat')
    ):
        return None
    # A session /auth/refresh refuses to renew opens no files either.
    if await sign_in_is_too_old_async(db, payload):
        return None
    # The organization is not needed to serve a file, so its eager load is skipped.
    user = await db.get(User, user_id, options=[lazyload(User.organization)])
    if user is None or not user.is_active or user.is_blocked or user.is_assistant:
        return None
    return user


async def _load_organization_dto(
    db: AsyncSession, current_user: User
) -> OrganizationDTO | None:
    organization = current_user.organization
    if organization is None:
        return None
    await db.refresh(organization, list(DEFERRED_DTO_COLUMNS))
    return OrganizationDTO.model_validate(organization)


async def _load_user_context(db: AsyncSession, current_user: User) -> UserContextDTO:
    key_permissions: frozenset[str] | None = getattr(
        current_user, _API_KEY_PERMISSIONS_ATTR, None
    )
    organization = await _load_organization_dto(db, current_user)

    if key_permissions is not None:
        # An assistant's keys carry no list: they may do what it may do now.
        if current_user.is_assistant:
            key_permissions = frozenset(
                await permissions_service.resolve_permission_strings_async(
                    db,
                    user_id=current_user.id,
                    organization_id=current_user.organization_id,
                    base_role=current_user.role,
                )
            )
        # Nothing of the owner's current grants. No key list can hold
        # `API_KEY_WITHHELD_PERMISSIONS`, so every `org:settings:write` route
        # refuses keys, and the role 'api_key' gets no admin bypass in
        # `has_permission`. The API key register also refuses keys itself.
        system_perm_map = {p.value: p for p in SystemPermission}
        return UserContextDTO(
            id=current_user.id,
            organization_id=current_user.organization_id,
            organization=organization,
            role='api_key',
            email=current_user.email,
            permissions={
                system_perm_map[p] for p in key_permissions if p in system_perm_map
            },
            extra_permissions={p for p in key_permissions if p not in system_perm_map},
        )

    # The same resolution as the fresh lookup modules make, so they cannot differ.
    perm_strings = await permissions_service.resolve_permission_strings_async(
        db,
        user_id=current_user.id,
        organization_id=current_user.organization_id,
        base_role=current_user.role,
    )

    system_perm_map = {p.value: p for p in SystemPermission}
    permissions = set()
    extra_permissions: set[str] = set()
    for perm_str in perm_strings:
        if perm_str in system_perm_map:
            permissions.add(system_perm_map[perm_str])
        else:
            extra_permissions.add(perm_str)

    return UserContextDTO(
        id=current_user.id,
        organization_id=current_user.organization_id,
        organization=OrganizationDTO.model_validate(current_user.organization)
        if current_user.organization
        else None,
        role=current_user.role,
        email=current_user.email,
        is_superuser=getattr(current_user, 'is_superuser', False),
        permissions=permissions,
        extra_permissions=extra_permissions,
    )


async def get_current_user_context(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> UserContextDTO:
    """A lightweight user context for module-facing endpoints.

    Permissions come from the user's DB roles, else the built-in level. With an
    API key the role is 'api_key' and the permissions are the key's list.
    """
    return await _load_user_context(db, current_user)


async def get_media_user(
    request: Request,
    refresh_token: str | None = Cookie(None),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> User:
    """Auth for a request the browser makes itself: Bearer header first, refresh
    cookie fallback.

    Authenticates like ``get_current_user`` for calls that carry a header, and also
    accepts the HttpOnly ``refresh_token`` cookie for browser-native requests (``<img
    src>``, a download) that cannot set one.
    """
    # 1. Bearer or API-key header — resolve through the standard dependency.
    api_key = request.headers.get(API_KEY_HEADER)
    auth_header = request.headers.get('Authorization') or ''
    token = (
        auth_header.split(' ', 1)[1]
        if auth_header.lower().startswith('bearer ')
        else None
    )
    if api_key or token:
        return await get_current_user(
            request=request, token=token, api_key=api_key, db=db
        )
    # 2. Refresh-token cookie fallback.
    cookie_user = await user_from_refresh_cookie(db, refresh_token)
    if cookie_user is None:
        raise UnauthenticatedRejectionError('not_authenticated')
    return cookie_user


async def get_media_user_context(
    user: User = Depends(get_media_user),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> UserContextDTO:
    """The context of :func:`get_media_user`, for a download that asks what the
    user may do."""
    # The refresh cookie loads its user without the organization.
    await db.refresh(user, ['organization'])
    return await _load_user_context(db, user)
