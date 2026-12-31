"""Which account a verified outside identity signs in as.

The only place an identity is linked. A session for it is opened by
``app.api.auth._tokens.start_session_for_outside_identity``; modules have no
way in (``docs/subsystems/CONTRACTS_STABILITY.md``, account identity).
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.contributions import contribution_registry
from app.core.db_utils import acquire_advisory_lock
from app.core.exceptions import ForbiddenRejectionError
from app.core.logging import get_logger
from app.i18n.service import get_current_lang, get_error_message
from app.models.organization import OrganizationInvitation
from app.models.user import UNUSABLE_HASH, User
from app.models.user_identity import UserIdentity
from app.services._org_membership import admit_new_member_async, join_organization
from app.services.audit_service import log_action_async
from app.services.auth_service import refuse_credential_change_in_demo

logger = get_logger(__name__)

#: Why an address does not count; 'unsaid' where the answer shows no more.
Unverified = Literal['unsaid', 'no_address', 'no_claim', 'domain']
_UNVERIFIED: dict[Unverified, str] = {
    'unsaid': 'outside_email_unverified',
    'no_address': 'outside_email_missing',
    'no_claim': 'outside_email_claim_missing',
    'domain': 'outside_email_domain_unverified',
}


@dataclass(frozen=True)
class OutsideIdentity:
    """What a provider's verified answer says about the person.

    The caller has checked the answer itself (signature, issuer, audience,
    expiry, nonce). ``email_verified`` is True only when the provider states
    that the address is verified; silence is False.
    """

    issuer: str
    subject: str
    email: str | None
    email_verified: bool
    full_name: str | None = None
    #: Read only while the address does not count.
    unverified_because: Unverified = 'unsaid'

    def __post_init__(self) -> None:
        # An empty subject would hand one account to everybody who has none.
        if not all(0 < len(name) <= 255 for name in (self.issuer, self.subject)):
            raise ForbiddenRejectionError('outside_identity_incomplete')


@dataclass(frozen=True)
class Newcomer:
    """Where a person with no account or invitation is let in, and as what."""

    organization_id: UUID
    role: str


def _refusal(
    identity: OutsideIdentity, key: str, *, reason: str | None = None
) -> ForbiddenRejectionError:
    logger.warning('Sign-in through %s refused: %s', identity.issuer, key)
    if reason is None:
        return ForbiddenRejectionError(key)
    return ForbiddenRejectionError(key, reason=reason)


def _refuse_closed_account(identity: OutsideIdentity, user: User) -> None:
    """What the password form refuses: assistants, blocked and inactive accounts.

    Not the lock after wrong passwords: anybody can set it, and it guards only
    the password.
    """
    if user.is_assistant:
        raise _refusal(identity, 'outside_identity_not_invited')
    if user.is_blocked:
        raise _refusal(
            identity,
            'user_blocked',
            reason=user.blocking_reason
            or get_error_message('user_blocked_no_reason', get_current_lang()),
        )
    if not user.is_active:
        raise _refusal(identity, 'account_inactive')


def _same_address(stored: str, given: str) -> bool:
    """Case is ignored for ASCII only: Unicode case mapping turns look-alike
    characters into ASCII letters, so another domain would match."""
    if stored.isascii() and given.isascii():
        return stored.lower() == given.lower()
    return stored == given


async def _account_at(db: AsyncSession, identity: OutsideIdentity) -> User | None:
    """The one account holding the identity's address, locked, or None."""
    email = identity.email or ''
    candidates = await db.scalars(
        select(User)
        .where(or_(User.email == email, func.lower(User.email) == email.lower()))
        .with_for_update()
    )
    matches = [user for user in candidates if _same_address(user.email, email)]
    if len(matches) > 1:
        raise _refusal(identity, 'outside_email_ambiguous')
    return matches[0] if matches else None


async def _invitation_for(
    db: AsyncSession, identity: OutsideIdentity, invite_code: str | None
) -> OrganizationInvitation | None:
    """The open invitation the person came with, or one addressed to them."""
    email = identity.email or ''
    if invite_code:
        carried = await db.scalar(
            select(OrganizationInvitation).where(
                OrganizationInvitation.code == invite_code,
                OrganizationInvitation.expires_at > datetime.now(UTC),
                OrganizationInvitation.is_used.is_(False),
                OrganizationInvitation.revoked_at.is_(None),
            )
        )
        if carried is None:
            raise _refusal(identity, 'invitation_code_invalid')
        if carried.invited_email and not _same_address(carried.invited_email, email):
            raise _refusal(identity, 'invitation_other_address')
        return carried
    candidates = await db.scalars(
        select(OrganizationInvitation)
        .where(
            func.lower(OrganizationInvitation.invited_email) == email.lower(),
            OrganizationInvitation.expires_at > datetime.now(UTC),
            OrganizationInvitation.is_used.is_(False),
            OrganizationInvitation.revoked_at.is_(None),
        )
        .order_by(OrganizationInvitation.created_at.desc())
    )
    matches = [
        invitation
        for invitation in candidates
        if _same_address(invitation.invited_email or '', email)
    ]
    if len({invitation.organization_id for invitation in matches}) > 1:
        raise _refusal(identity, 'outside_identity_several_invitations')
    return matches[0] if matches else None


async def _link_by_address(
    db: AsyncSession,
    identity: OutsideIdentity,
    invite_code: str | None,
    newcomer: Newcomer | None,
) -> User:
    """Link a new identity to the member or invited person at its address.

    An invited person with no account gets one without a password, and so does
    an uninvited one where *newcomer* says so. Every other case is refused
    before anything is written.
    """
    if identity.email_verified is not True or not identity.email:
        raise _refusal(identity, _UNVERIFIED[identity.unverified_because])
    # A link is a new credential, and the demo's accounts are shared.
    refuse_credential_change_in_demo()

    invitation: OrganizationInvitation | None = None
    user = await _account_at(db, identity)
    if user is None:
        invitation = await _invitation_for(db, identity, invite_code)
        if invitation is None:
            if newcomer is None:
                raise _refusal(identity, 'outside_identity_not_invited')
            if not await contribution_registry.check_quota(
                newcomer.organization_id, 'max_members', db
            ):
                raise _refusal(identity, 'organization_member_limit')
        invited_email = invitation.invited_email if invitation else None
        user = User(
            email=invited_email or identity.email,
            hashed_password=UNUSABLE_HASH,
            full_name=(identity.full_name or '')[:255] or None,
            preferred_language=get_current_lang(),
            is_active=True,
        )
        db.add(user)
        await db.flush()
    else:
        _refuse_closed_account(identity, user)
        # A provider that names a second person at a linked address has given
        # the address to somebody else.
        if await db.scalar(
            select(UserIdentity.id)
            .where(
                UserIdentity.user_id == user.id,
                UserIdentity.issuer == identity.issuer,
            )
            .limit(1)
        ):
            raise _refusal(identity, 'outside_identity_other_subject')
        if user.organization_id is None:
            # Somebody taken out of an organization comes back by invitation only.
            invitation = await _invitation_for(db, identity, invite_code)
            if invitation is None:
                raise _refusal(identity, 'outside_identity_not_invited')

    db.add(
        UserIdentity(user_id=user.id, issuer=identity.issuer, subject=identity.subject)
    )
    if invitation is not None:
        await join_organization(db, invitation.code, user.id)
    elif user.organization_id is None and newcomer is not None:
        await admit_new_member_async(db, user, newcomer.organization_id, newcomer.role)
    assert user.organization_id is not None  # a member, or has just joined
    await log_action_async(
        db,
        organization_id=user.organization_id,
        user_id=user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.ORG_MEMBER,
        target_id=user.id,
        snapshot={'name': user.email, 'sign_in_provider': identity.issuer},
    )
    return user


async def account_for_outside_identity_async(
    db: AsyncSession,
    identity: OutsideIdentity,
    *,
    invite_code: str | None = None,
    newcomer: Newcomer | None = None,
) -> User:
    """The account *identity* signs in as, linked on its first use.

    *invite_code* is the invitation the person opened, if any; *newcomer* lets
    in a person who has neither an account nor an invitation.

    Raises ``ForbiddenRejectionError`` with the reason. Does not commit.
    """
    # Two answers from one provider must not link the same identity twice.
    await acquire_advisory_lock(
        db, f'outside_identity:{identity.issuer}:{identity.subject}'
    )
    user = await db.scalar(
        select(User)
        .join(UserIdentity, UserIdentity.user_id == User.id)
        .where(
            UserIdentity.issuer == identity.issuer,
            UserIdentity.subject == identity.subject,
        )
    )
    if user is None:
        return await _link_by_address(db, identity, invite_code, newcomer)
    _refuse_closed_account(identity, user)
    return user
