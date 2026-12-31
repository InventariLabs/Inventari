"""The installation's sign-in provider: its settings and what they decide.

``passwords_disabled`` holds only while the provider is enabled and a
superuser has signed in through the connection as it is stored; every change
that ends either turns passwords back on. ``manage.py user allow-passwords``
is the way back when nobody can sign in.
"""

from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.contracts import AuditAction, AuditTargetType
from app.core.db_utils import acquire_advisory_lock
from app.core.exceptions import (
    FieldRejectionError,
    ForbiddenRejectionError,
    ServiceRejectionError,
)
from app.core.logging import get_logger
from app.models.organization import Organization
from app.models.sign_in_provider import SignInProvider
from app.models.user import User
from app.models.user_identity import UserIdentity
from app.schemas.sign_in_provider import (
    SignInConnection,
    SignInOption,
    SignInProviderIn,
    SignInProviderOut,
)
from app.services import oidc_client
from app.services.audit_service import log_action_async
from app.services.crypto_service import (
    UndecryptableSecretError,
    decrypt_app_secret,
    encrypt_app_secret,
)
from app.services.outside_identity_service import Newcomer, OutsideIdentity

logger = get_logger(__name__)

_AUTH = '/api/v1/auth/provider'

#: How long one sign-in carries a session the provider vouches for, however
#: often it is renewed: somebody blocked there is out within this.
SIGN_IN_LASTS = timedelta(days=7)
#: What a refresh token says of the sign-in that opened its session, carried
#: unchanged through every renewal.
SIGNED_IN_AT = 'auth_time'
THROUGH_PROVIDER = 'via_provider'


def _address(path: str) -> str:
    """On the installation's own address, never the request's host: the provider
    compares it, and the flow's cookie must be set where the answer returns."""
    return f'{settings.FRONTEND_URL.rstrip("/")}{_AUTH}{path}'


def redirect_uri() -> str:
    return _address('/callback')


async def _provider_async(db: AsyncSession) -> SignInProvider | None:
    provider: SignInProvider | None = await db.scalar(select(SignInProvider).limit(1))
    return provider


async def enabled_provider_async(db: AsyncSession) -> SignInProvider | None:
    provider = await _provider_async(db)
    return provider if provider and provider.is_enabled else None


async def sign_in_option_async(db: AsyncSession) -> SignInOption | None:
    provider = await enabled_provider_async(db)
    if provider is None:
        return None
    return SignInOption(name=provider.name, start_url=_address('/start'))


async def passwords_are_off_async(db: AsyncSession) -> bool:
    provider = await enabled_provider_async(db)
    return provider is not None and provider.passwords_disabled


async def sign_in_is_too_old_async(
    db: AsyncSession, session: Mapping[str, object]
) -> bool:
    """Whether a refresh token's session waits for a new sign-in.

    That is a session opened through the provider, or any session while
    passwords are off, :data:`SIGN_IN_LASTS` after its sign-in. One that says
    nothing of its start counts as too old.
    """
    signed_in_at = session.get(SIGNED_IN_AT)
    if isinstance(signed_in_at, int):
        age = datetime.now(UTC) - datetime.fromtimestamp(signed_in_at, tz=UTC)
        if age < SIGN_IN_LASTS:
            # Asks nothing of the database: every picture on a page comes here.
            return False
    return bool(session.get(THROUGH_PROVIDER)) or await passwords_are_off_async(db)


async def refuse_while_passwords_are_off_async(db: AsyncSession) -> None:
    if await passwords_are_off_async(db):
        raise ForbiddenRejectionError('passwords_turned_off')


def client_of(provider: SignInProvider) -> oidc_client.Client:
    try:
        secret = decrypt_app_secret(provider.client_secret_enc)
    except UndecryptableSecretError as exc:
        raise ServiceRejectionError('sign_in_secret_unreadable') from exc
    return oidc_client.Client(
        issuer=provider.issuer, client_id=provider.client_id, client_secret=secret
    )


def _is_stored(provider: SignInProvider, client: oidc_client.Client) -> bool:
    try:
        return client_of(provider) == client
    except ServiceRejectionError:
        # A secret no key opens any more is replaced by typing it again.
        return False


def newcomer_for(
    provider: SignInProvider, answer: oidc_client.Answer
) -> Newcomer | None:
    """How a person with no account or invitation is let in; None: they are not."""
    if (
        not provider.creates_members
        or provider.organization_id is None
        or answer.domain not in provider.member_domains
    ):
        return None
    return Newcomer(provider.organization_id, provider.member_role)


async def note_proof_async(
    db: AsyncSession, provider: SignInProvider, identity: OutsideIdentity
) -> None:
    """Remember that a superuser has just signed in through *provider*."""
    if provider.proved_at is None and await db.scalar(
        select(User.id)
        .join(UserIdentity, UserIdentity.user_id == User.id)
        .where(
            UserIdentity.issuer == identity.issuer,
            UserIdentity.subject == identity.subject,
            User.is_superuser.is_(True),
        )
    ):
        provider.proved_at = datetime.now(UTC)
        await db.flush()


async def _people_not_connected_async(
    db: AsyncSession, provider: SignInProvider | None
) -> int:
    connected = select(UserIdentity.user_id).where(
        UserIdentity.issuer == (provider.issuer if provider else '')
    )
    count: int | None = await db.scalar(
        select(func.count(User.id)).where(
            User.is_active.is_(True),
            User.is_blocked.is_(False),
            User.is_assistant.is_(False),
            User.id.not_in(connected),
        )
    )
    return count or 0


async def read_async(
    db: AsyncSession, actor_organization_id: UUID | None
) -> SignInProviderOut:
    provider = await _provider_async(db)
    organization_id = (
        provider.organization_id if provider else None
    ) or actor_organization_id
    return SignInProviderOut(
        is_configured=provider is not None,
        name=provider.name if provider else '',
        issuer=provider.issuer if provider else '',
        client_id=provider.client_id if provider else '',
        has_client_secret=provider is not None,
        is_enabled=provider is not None and provider.is_enabled,
        passwords_enabled=not (provider and provider.passwords_disabled),
        is_proved=provider is not None and provider.proved_at is not None,
        creates_members=provider is not None and provider.creates_members,
        member_role=provider.member_role if provider else 'user',
        member_domains=provider.member_domains if provider else [],
        organization_name=await db.scalar(
            select(Organization.name).where(Organization.id == organization_id)
        ),
        redirect_uri=redirect_uri(),
        people_not_connected=await _people_not_connected_async(db, provider),
        start_url=_address('/start'),
    )


async def _client_from(
    provider: SignInProvider | None, given: SignInConnection
) -> oidc_client.Client:
    """The connection as typed, with the stored secret where none was."""
    secret = given.client_secret
    if secret is None:
        # The stored secret is only ever sent where it was meant to go.
        if provider is None or provider.issuer != given.issuer:
            raise FieldRejectionError('sign_in_secret_required', field='client_secret')
        secret = client_of(provider).client_secret
    return oidc_client.Client(
        issuer=given.issuer, client_id=given.client_id, client_secret=secret
    )


async def check_async(db: AsyncSession, given: SignInConnection) -> None:
    """Try the connection as typed, saving nothing."""
    refuse_provider_in_demo()
    await oidc_client.check_connection_async(
        await _client_from(await _provider_async(db), given), redirect_uri()
    )


def refuse_provider_in_demo() -> None:
    if settings.INVENTARI_DEMO:
        raise ServiceRejectionError('demo_credentials_locked')


def _described(provider: SignInProvider) -> dict[str, object]:
    """What the journal keeps of the settings; never the secret."""
    return {
        'issuer': provider.issuer,
        'client_id': provider.client_id,
        'is_enabled': provider.is_enabled,
        'passwords_enabled': not provider.passwords_disabled,
        'creates_members': provider.creates_members,
        'member_role': provider.member_role,
        'member_domains': provider.member_domains,
    }


async def _apply_connection_async(
    db: AsyncSession,
    provider: SignInProvider,
    client: oidc_client.Client,
    *,
    is_enabled: bool,
    changed: bool,
) -> None:
    """Store the connection, checked first whenever it is about to be relied on."""
    if is_enabled and (changed or not provider.is_enabled):
        await oidc_client.check_connection_async(client, redirect_uri())
    if (provider.issuer, provider.client_id) != (client.issuer, client.client_id):
        # A subject is a name within one client: another one may give it to
        # somebody else. People are connected again by their verified address.
        await db.execute(
            delete(UserIdentity).where(UserIdentity.issuer == provider.issuer)
        )
    provider.issuer = client.issuer
    provider.client_id = client.client_id
    provider.is_enabled = is_enabled
    if changed:
        provider.client_secret_enc = encrypt_app_secret(client.client_secret)
        provider.proved_at = None


async def save_async(
    db: AsyncSession,
    given: SignInProviderIn,
    *,
    actor_id: UUID,
    actor_organization_id: UUID | None,
) -> None:
    refuse_provider_in_demo()
    if actor_organization_id is None:
        raise ServiceRejectionError('user_has_no_organization')
    await acquire_advisory_lock(db, 'sign_in_provider')
    provider = await _provider_async(db)
    client = await _client_from(provider, given)
    before = _described(provider) if provider else None
    changed = provider is None or not _is_stored(provider, client)
    if provider is None:
        provider = SignInProvider(
            issuer=client.issuer,
            client_id=client.client_id,
            is_enabled=False,
            passwords_disabled=False,
            creates_members=False,
        )
        db.add(provider)
    if given.creates_members and not given.member_domains:
        raise FieldRejectionError('sign_in_domains_required', field='member_domains')

    # Turning them off is a request of its own; turning them back on is implied
    # by every change that ends the proof.
    turning_off = not given.passwords_enabled and not provider.passwords_disabled
    await _apply_connection_async(
        db, provider, client, is_enabled=given.is_enabled, changed=changed
    )
    relied_on = provider.is_enabled and provider.proved_at is not None
    if turning_off and not relied_on:
        raise ServiceRejectionError('sign_in_proof_required')
    provider.passwords_disabled = not given.passwords_enabled and relied_on

    provider.name = given.name
    if given.creates_members and (
        not provider.creates_members or provider.organization_id is None
    ):
        provider.organization_id = actor_organization_id
    provider.creates_members = given.creates_members
    provider.member_role = given.member_role
    provider.member_domains = given.member_domains
    await db.flush()
    await log_action_async(
        db,
        organization_id=actor_organization_id,
        user_id=actor_id,
        action=AuditAction.UPDATE if before else AuditAction.CREATE,
        target_type=AuditTargetType.SIGN_IN_PROVIDER,
        target_id=provider.id,
        snapshot={
            'name': provider.name,
            **({'before': before} if before else {}),
            'after': _described(provider),
        },
    )
