import secrets
from datetime import UTC, datetime, timedelta
from typing import Any, NamedTuple, cast
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.db_utils import acquire_advisory_lock
from app.core.events import SystemEvent, TenantEventPayload, event_bus
from app.core.exceptions import (
    CodedConflictError,
    ConflictRejectionError,
    EntityNotFoundError,
    ForbiddenRejectionError,
    ServiceRejectionError,
)
from app.core.logging import get_logger
from app.models.organization import Organization, OrganizationInvitation
from app.models.user import User
from app.services.assistant_service import switch_off_stranded_assistants_async
from app.services.audit_service import log_action_async
from app.services.permissions_service import refuse_beyond_assistant_level

logger = get_logger(__name__)


async def _drop_org_role_links(
    db: AsyncSession, user_id: UUID, organization_id: UUID
) -> None:
    """Delete *user_id*'s links to roles of *organization_id*.

    ``UserRole`` carries no organization, so without this the grants would
    follow a user into another organization and return on rejoining.
    """
    from app.models.role import Role, UserRole

    stale = await db.scalars(
        select(UserRole)
        .join(Role, Role.id == UserRole.role_id)
        .where(UserRole.user_id == user_id, Role.organization_id == organization_id)
    )
    dropped = 0
    for link in stale.all():
        await db.delete(link)
        dropped += 1
    if dropped:
        logger.info(
            'Dropped %d role link(s) for user %s leaving organization %s',
            dropped,
            user_id,
            organization_id,
        )


async def _refuse_admin_level_from_custom_role(
    db: AsyncSession, actor_user_id: UUID, role: str | None
) -> None:
    """Only a built-in administrator hands out the built-in administrator level.

    A custom role with ``admin:access`` does not make its holder one
    (docs/subsystems/ROLES.md), and the level bypasses every permission check.
    """
    if role != 'admin':
        return
    actor = await db.get(User, actor_user_id)
    if actor is None or actor.role != 'admin':
        raise ForbiddenRejectionError('builtin_admin_required')


# Base32 without 0/O and 1/I, safe to read aloud. 32^8 codes against a limit of
# 10 attempts per hour per account keeps guessing out of reach.
INVITE_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
INVITE_CODE_LENGTH = 8

# Long enough to survive a weekend or a shift rota, short enough not to leave a
# grant lying around.
INVITE_TTL = timedelta(days=7)


def _gen_invite_code(length: int = INVITE_CODE_LENGTH) -> str:
    return ''.join(secrets.choice(INVITE_CODE_ALPHABET) for _ in range(length))


async def open_invitation(db: AsyncSession, code: str) -> OrganizationInvitation | None:
    """The invitation *code* would still admit: unspent, unwithdrawn, unexpired.

    The public /join page asks first, so a dead link says so on screen. The
    address binding is not checked here.
    """
    return cast(
        OrganizationInvitation | None,
        await db.scalar(
            select(OrganizationInvitation).where(
                OrganizationInvitation.code == code,
                OrganizationInvitation.expires_at > datetime.now(UTC),
                OrganizationInvitation.is_used == False,
                OrganizationInvitation.revoked_at.is_(None),
            )
        ),
    )


class InvitationPreview(NamedTuple):
    organization_name: str | None
    inviter_name: str | None
    role: str | None


async def invitation_preview(
    db: AsyncSession, invitation: OrganizationInvitation
) -> InvitationPreview:
    """What a live invitation tells its recipient: where, from whom, as what."""
    from app.models.role import Role

    organization_name = await db.scalar(
        select(Organization.name).where(Organization.id == invitation.organization_id)
    )
    inviter = await db.get(User, invitation.created_by)
    role: str | None = invitation.role
    if invitation.role_id:
        role = await db.scalar(select(Role.name).where(Role.id == invitation.role_id))
    return InvitationPreview(
        organization_name,
        (inviter.full_name or inviter.email) if inviter else None,
        role,
    )


async def user_display_name_async(db: AsyncSession, user_id: UUID) -> str | None:
    """How a person is named to others: their name, else their address."""
    user = await db.get(User, user_id)
    return (user.full_name or user.email) if user else None


async def invitation_role_label_async(
    db: AsyncSession, invitation: OrganizationInvitation
) -> str:
    """The role an invitation offers: the custom role's name when it has one, else
    the built-in level."""
    if invitation.role_id is not None:
        from app.models.role import Role

        custom_role = await db.get(Role, invitation.role_id)
        if custom_role is not None:
            return custom_role.name
    return invitation.role


async def create_invitation_code(
    db: AsyncSession,
    organization_id: UUID,
    user_id: UUID,
    role: str = 'user',
    role_id: UUID | None = None,
    invited_email: str | None = None,
) -> dict[str, Any]:
    """Issue the one invitation an address holds.

    An unspent, unwithdrawn invitation to the same address, expired or not, is
    renewed with the role asked for now; the code stays, so a link already
    passed on keeps working. ``before`` in the result is what the renewed row
    said, ``None`` for a new invitation.
    """
    await _refuse_admin_level_from_custom_role(db, user_id, role)
    role_label = role
    if role_id is not None:
        from app.models.role import Role

        custom_role = await db.get(Role, role_id)
        if custom_role is None or custom_role.organization_id != organization_id:
            raise ServiceRejectionError('role_not_in_organization')
        # Returned so the email can name the role without loading it again.
        role_label = custom_role.name

    now = datetime.now(UTC)
    invitation = None
    if invited_email is not None:
        address = invited_email.lower()
        await acquire_advisory_lock(db, f'invitation:{organization_id}:{address}')
        invitation = await db.scalar(
            select(OrganizationInvitation)
            .where(
                OrganizationInvitation.organization_id == organization_id,
                func.lower(OrganizationInvitation.invited_email) == address,
                OrganizationInvitation.is_used == False,
                OrganizationInvitation.revoked_at.is_(None),
            )
            .order_by(OrganizationInvitation.created_at.desc())
            .limit(1)
            .with_for_update()
        )

    before = None
    if invitation is None:
        code = _gen_invite_code()
        while await db.scalar(
            select(OrganizationInvitation).where(OrganizationInvitation.code == code)
        ):
            code = _gen_invite_code()
        invitation = OrganizationInvitation(
            organization_id=organization_id, code=code, invited_email=invited_email
        )
        db.add(invitation)
    else:
        before = {
            'expires_at': invitation.expires_at.isoformat(),
            'role': await invitation_role_label_async(db, invitation),
        }
    invitation.created_by = user_id
    # The list is ordered by it, and mail older than it belongs to an earlier issue.
    invitation.created_at = now
    invitation.expires_at = now + INVITE_TTL
    invitation.role = role
    invitation.role_id = role_id
    await db.flush()
    return {
        # Not in the public response: the log entry points at this row, not at the
        # organization.
        'id': invitation.id,
        'before': before,
        'code': invitation.code,
        'expires_at': invitation.expires_at.isoformat(),
        'role': role,
        'role_id': str(role_id) if role_id else None,
        'role_label': role_label,
        'invited_email': invitation.invited_email,
    }


# How long a dead invitation stays listed; the audit log keeps who was invited.
INVITE_RETENTION = timedelta(days=90)


async def _delivery_by_address(
    db: AsyncSession,
    organization_id: UUID,
    invitations: list[OrganizationInvitation],
) -> dict[str, tuple[datetime, str]]:
    """The newest queued mail per invited address: when written and how it ended.

    Matched by address because the mail queue shares no key with invitations;
    two live invitations to one address therefore report the same attempt.
    """
    from app.models.email_job import EmailJob

    addresses = {inv.invited_email for inv in invitations if inv.invited_email}
    if not addresses:
        return {}

    rows = await db.execute(
        select(EmailJob.to_email, EmailJob.created_at, EmailJob.status)
        .where(
            EmailJob.organization_id == organization_id,
            EmailJob.to_email.in_(addresses),
        )
        .order_by(EmailJob.created_at.desc())
    )
    newest: dict[str, tuple[datetime, str]] = {}
    for to_email, created_at, status in rows:
        newest.setdefault(to_email, (created_at, status))
    return newest


def _delivery_of(
    invitation: OrganizationInvitation, newest: dict[str, tuple[datetime, str]]
) -> str | None:
    """How this invitation's mail ended, or None when there is none to read.

    None is not a failure: a code with no address, an install without SMTP, or a
    row queued without its organization.
    """
    if not invitation.invited_email:
        return None
    entry = newest.get(invitation.invited_email)
    if entry is None:
        return None
    created_at, status = entry
    # Older mail was sent for an earlier invitation.
    return status if created_at >= invitation.created_at else None


async def list_invitations(
    db: AsyncSession, organization_id: UUID, limit: int = 20
) -> list[dict[str, Any]]:
    """Invitations issued for this organization, newest first, without withdrawn ones.

    Each row carries how its mail ended (failed delivery and unread mail call for
    different actions). Also deletes, without committing, invitations expired
    more than ``INVITE_RETENTION`` ago.
    """
    await db.execute(
        delete(OrganizationInvitation).where(
            OrganizationInvitation.organization_id == organization_id,
            OrganizationInvitation.expires_at < datetime.now(UTC) - INVITE_RETENTION,
        )
    )

    result = await db.execute(
        select(OrganizationInvitation)
        .where(
            OrganizationInvitation.organization_id == organization_id,
            OrganizationInvitation.revoked_at.is_(None),
        )
        .order_by(OrganizationInvitation.created_at.desc())
        .limit(limit)
    )
    invitations = list(result.scalars().all())
    newest = await _delivery_by_address(db, organization_id, invitations)
    return [
        {
            'id': inv.id,
            'code': inv.code,
            'role': inv.role,
            'role_id': inv.role_id,
            'is_used': inv.is_used,
            'expires_at': inv.expires_at,
            'created_at': inv.created_at,
            'invited_email': inv.invited_email,
            'used_by_user_id': inv.used_by_user_id,
            'used_at': inv.used_at,
            'email_status': _delivery_of(inv, newest),
        }
        for inv in invitations
    ]


async def resend_invitation(
    db: AsyncSession,
    organization_id: UUID,
    invitation_id: UUID,
    *,
    actor_user_id: UUID | None = None,
) -> dict[str, Any]:
    """Give a pending invitation another ``INVITE_TTL``; the code stays the same.

    The journal entry rides the caller's transaction with the new deadline.

    Raises EntityNotFoundError when the invitation is unknown here, withdrawn,
    redeemed or has no address.
    """
    invitation = await db.scalar(
        select(OrganizationInvitation)
        .where(
            OrganizationInvitation.id == invitation_id,
            OrganizationInvitation.organization_id == organization_id,
            OrganizationInvitation.revoked_at.is_(None),
            OrganizationInvitation.is_used == False,
        )
        .with_for_update()
    )
    if invitation is None or not invitation.invited_email:
        raise EntityNotFoundError('invitation')

    old_expires_at = invitation.expires_at
    invitation.expires_at = datetime.now(UTC) + INVITE_TTL

    role_label = await invitation_role_label_async(db, invitation)

    # The code never goes into the journal: a reader could join with it.
    await log_action_async(
        db,
        organization_id=organization_id,
        user_id=actor_user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.INVITATION,
        target_id=invitation.id,
        snapshot={
            'invited_email': invitation.invited_email,
            'role': role_label,
            'before': {'expires_at': old_expires_at.isoformat()},
            'after': {'expires_at': invitation.expires_at.isoformat()},
        },
    )
    await db.flush()
    logger.info(
        'Invitation %s resent in organization %s', invitation_id, organization_id
    )
    return {
        'code': invitation.code,
        'expires_at': invitation.expires_at.isoformat(),
        'role': invitation.role,
        'role_id': str(invitation.role_id) if invitation.role_id else None,
        'role_label': role_label,
        'invited_email': invitation.invited_email,
    }


async def revoke_invitation(
    db: AsyncSession, organization_id: UUID, invitation_id: UUID
) -> OrganizationInvitation:
    """Withdraw an unredeemed invitation.

    The row is marked, not deleted, and returned so the caller can journal it.

    Raises EntityNotFoundError when it is unknown here, already withdrawn or
    redeemed (a redeemed code cannot undo a membership).
    """
    invitation = await db.scalar(
        select(OrganizationInvitation)
        .where(
            OrganizationInvitation.id == invitation_id,
            OrganizationInvitation.organization_id == organization_id,
            OrganizationInvitation.revoked_at.is_(None),
            OrganizationInvitation.is_used == False,
        )
        .with_for_update()
    )
    if invitation is None:
        raise EntityNotFoundError('invitation')

    invitation.revoked_at = datetime.now(UTC)
    await db.flush()
    logger.info(
        'Invitation %s revoked in organization %s', invitation_id, organization_id
    )
    return invitation


async def _announce_membership_change(
    db: AsyncSession, user: User, joined: UUID, left: UUID | None
) -> None:
    """Record the join (and the departure it implies) in the outbox.

    Committed or rolled back with the membership. The payload names the person
    instead of carrying the row, which holds the password hash.
    """
    member = {
        'id': str(user.id),
        'email': user.email,
        'full_name': user.full_name,
        'role': user.role,
    }
    if left is not None:
        await event_bus.emit_transactional(
            db,
            SystemEvent.USER_LEFT_ORG,
            TenantEventPayload.model_validate(
                {'organization_id': str(left), 'user': member}
            ),
        )
    await event_bus.emit_transactional(
        db,
        SystemEvent.USER_JOINED_ORG,
        TenantEventPayload.model_validate(
            {'organization_id': str(joined), 'user': member}
        ),
    )


async def admit_new_member_async(
    db: AsyncSession, user: User, organization_id: UUID, role: str
) -> None:
    """Put a new account, one that belongs nowhere yet, in an organization."""
    user.organization_id = organization_id
    user.role = role
    await log_action_async(
        db,
        organization_id=organization_id,
        user_id=user.id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.ORG_MEMBER,
        target_id=user.id,
        snapshot={'name': user.email, 'role': role},
    )
    await _announce_membership_change(db, user, organization_id, None)
    await db.flush()


async def join_organization(db: AsyncSession, code: str, user_id: UUID) -> Organization:
    now = datetime.now(UTC)
    user = await db.scalar(select(User).where(User.id == user_id))
    if not user:
        raise ServiceRejectionError('user_not_found')

    # Locked so that two concurrent requests cannot both spend a single-use code.
    invitation = await db.scalar(
        select(OrganizationInvitation)
        .where(
            OrganizationInvitation.code == code,
            OrganizationInvitation.expires_at > now,
            OrganizationInvitation.is_used == False,
            OrganizationInvitation.revoked_at.is_(None),
        )
        .with_for_update()
    )

    if not invitation:
        raise ServiceRejectionError('invitation_code_invalid')

    # The code opens for its address only, so a leaked link is worth nothing. The
    # refusal never names that address. An invitation without an address is a
    # bearer code.
    if invitation.invited_email and (
        invitation.invited_email.casefold() != user.email.casefold()
    ):
        logger.info(
            'Invitation %s refused: issued for another address',
            invitation.id,
        )
        raise ConflictRejectionError('invitation_other_address')

    # Already a member: nothing is written and the code is not spent. Applying the
    # invited role would let the link demote a member past the sole-administrator
    # guard.
    if user.organization_id == invitation.organization_id:
        organization = await db.scalar(
            select(Organization).where(Organization.id == invitation.organization_id)
        )
        if organization is None:
            raise ServiceRejectionError('organization_not_found')
        return organization

    if user.is_assistant:
        raise ForbiddenRejectionError('assistant_not_a_person')
    old_organization_id = user.organization_id
    if old_organization_id and old_organization_id != invitation.organization_id:
        current_org = await db.scalar(
            select(Organization).where(Organization.id == old_organization_id)
        )
        # The level, not the founder, decides. A sole member may still move, which
        # leaves an empty organization behind.
        if current_org and user.role == 'admin':
            other_admins = await db.scalar(
                select(func.count())
                .select_from(User)
                .where(
                    User.organization_id == old_organization_id,
                    User.id != user.id,
                    User.role == 'admin',
                )
            )
            if other_admins == 0:
                members_count = await db.scalar(
                    select(func.count())
                    .select_from(User)
                    .where(
                        User.organization_id == old_organization_id,
                        User.is_assistant.is_(False),
                    )
                )
                if (members_count or 0) > 1:
                    raise CodedConflictError(
                        'sole_administrator_cannot_leave', code='SOLE_ADMINISTRATOR'
                    )

    old_role = user.role
    switching = bool(
        old_organization_id and old_organization_id != invitation.organization_id
    )
    if switching:
        assert old_organization_id is not None  # implied by `switching`
        await _drop_org_role_links(db, user.id, old_organization_id)
        await switch_off_stranded_assistants_async(
            db, old_organization_id, departing_user_id=user.id, actor_user_id=user.id
        )
        # Both ends of a switch are journalled, in the caller's transaction.
        await log_action_async(
            db,
            organization_id=old_organization_id,
            user_id=user.id,
            action=AuditAction.SOFT_DELETE,
            target_type=AuditTargetType.ORG_MEMBER,
            target_id=user.id,
            snapshot={
                'name': user.email,
                'before': {'organization': True, 'role': old_role},
                'after': {'organization': False},
            },
        )

    user.organization_id = invitation.organization_id
    # The role the inviter chose
    user.role = invitation.role or 'user'

    # Spent: one code admits one user.
    invitation.is_used = True
    invitation.used_by_user_id = user.id
    invitation.used_at = now

    await log_action_async(
        db,
        organization_id=invitation.organization_id,
        user_id=user.id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.ORG_MEMBER,
        target_id=user.id,
        snapshot={'name': user.email, 'role': user.role},
    )

    await _announce_membership_change(
        db, user, invitation.organization_id, old_organization_id if switching else None
    )
    await db.flush()

    if invitation.role_id:
        # The custom role goes on top of the built-in level; if it vanished
        # meanwhile, the member joins with the level only.
        from app.services.permissions_service import assign_role_async

        try:
            await assign_role_async(
                db,
                organization_id=invitation.organization_id,
                user_id=user.id,
                role_id=invitation.role_id,
                actor_user_id=invitation.created_by,
            )
        except ValueError:
            logger.warning(
                'Invitation %s names role %s that no longer fits organization %s — joined with enum level only',
                invitation.code,
                invitation.role_id,
                invitation.organization_id,
            )

    organization = await db.scalar(
        select(Organization).where(Organization.id == invitation.organization_id)
    )
    if organization is None:
        raise ServiceRejectionError('organization_not_found')

    return cast(Organization, organization)


async def leave_organization(
    db: AsyncSession, user_id: UUID, organization_id: UUID
) -> None:
    user = await db.scalar(select(User).where(User.id == user_id))
    if not user:
        raise ConflictRejectionError('user_not_found')
    if user.is_assistant:
        raise ForbiddenRejectionError('assistant_not_a_person')

    org = await db.scalar(
        select(Organization).where(Organization.id == organization_id)
    )
    # Every administrator is held to it: the last one leaving would strand the
    # organization, whoever founded it.
    if org and user.role == 'admin':
        other_admins = await db.scalar(
            select(func.count())
            .select_from(User)
            .where(
                User.organization_id == organization_id,
                User.id != user.id,
                User.role == 'admin',
            )
        )
        if other_admins == 0:
            raise CodedConflictError(
                'sole_administrator_cannot_leave', code='SOLE_ADMINISTRATOR'
            )

    old_role = user.role
    await _drop_org_role_links(db, user.id, organization_id)
    await switch_off_stranded_assistants_async(
        db, organization_id, departing_user_id=user.id, actor_user_id=user.id
    )
    user.organization_id = None
    user.role = 'user'
    # Leaving ends a grant of access, so it is journalled like a removal, in the
    # same transaction.
    await log_action_async(
        db,
        organization_id=organization_id,
        user_id=user.id,
        action=AuditAction.SOFT_DELETE,
        target_type=AuditTargetType.ORG_MEMBER,
        target_id=user.id,
        snapshot={
            'name': user.email,
            'before': {'organization': True, 'role': old_role},
            'after': {'organization': False},
        },
    )
    await db.flush()


async def remove_member(db: AsyncSession, user_to_remove: User) -> None:
    """Take a member out of their organization.

    Refuses to remove the last built-in administrator, whoever asks: the
    organization could not be administered again without database access.

    An assistant is never removed, only switched off: it has no account to fall
    back to, and its past work keeps naming it.
    """
    if user_to_remove.is_assistant:
        raise ConflictRejectionError('assistant_cannot_be_removed')
    if user_to_remove.role == 'admin' and user_to_remove.organization_id is not None:
        other_admins = await db.scalar(
            select(func.count())
            .select_from(User)
            .where(
                User.organization_id == user_to_remove.organization_id,
                User.id != user_to_remove.id,
                User.role == 'admin',
            )
        )
        if not other_admins:
            raise CodedConflictError(
                'sole_administrator_cannot_be_removed', code='SOLE_ADMINISTRATOR'
            )
    if user_to_remove.organization_id is not None:
        await _drop_org_role_links(
            db, user_to_remove.id, user_to_remove.organization_id
        )
    user_to_remove.organization_id = None
    user_to_remove.role = 'user'
    await db.flush()


async def change_member_role(
    db: AsyncSession,
    member: User,
    role: str | None,
    organization_id: UUID,
    *,
    role_id: UUID | None = None,
    actor_user_id: UUID | None = None,
) -> None:
    """Give *member* a different role inside *organization_id*.

    Exactly one of *role* (built-in level) or *role_id* (custom role) is required.
    Either drops the member's earlier custom-role links: one custom role per
    person. A custom role given to an administrator also lowers the level to
    ``user``, because ``admin`` bypasses the role's permission set.

    The last administrator cannot be demoted or moved onto a custom role.
    """
    if (role is None) == (role_id is None):
        raise ServiceRejectionError('member_role_exactly_one')

    if member.is_assistant and role is not None:
        refuse_beyond_assistant_level(role)

    if member.role == 'admin' and role != 'admin':
        other_admins = await db.scalar(
            select(func.count())
            .select_from(User)
            .where(
                User.organization_id == organization_id,
                User.id != member.id,
                User.role == 'admin',
            )
        )
        if not other_admins:
            raise CodedConflictError(
                'sole_administrator_role_locked', code='SOLE_ADMINISTRATOR'
            )

    if role is not None:
        member.role = role
        await _drop_org_role_links(db, member.id, organization_id)
    else:
        from app.services.permissions_service import assign_role_async

        assert role_id is not None  # guaranteed by the exactly-one check above
        # One custom role per person
        await _drop_org_role_links(db, member.id, organization_id)
        await assign_role_async(
            db,
            organization_id=organization_id,
            user_id=member.id,
            role_id=role_id,
            actor_user_id=actor_user_id or member.id,
        )
        # The level would bypass the role; the last-administrator guard above has
        # vetted the demotion.
        if member.role == 'admin':
            member.role = 'user'
    await db.flush()


#: The levels ``User.role`` may be given through the API. ``manager`` is one because
#: it gates real endpoints and approval stages, which must not require an admin.
VALID_MEMBER_ROLES = frozenset({'admin', 'manager', 'user', 'viewer'})


async def change_member_role_audited(
    db: AsyncSession,
    *,
    organization_id: UUID,
    actor_user_id: UUID,
    member_id: UUID,
    role: str | None,
    role_id: UUID | None,
) -> User:
    """Change a member's role and journal it in the same transaction.

    Accepts a built-in level (*role*) or a custom role (*role_id*). Nobody may
    change their own role: self-demotion could lock the organization out of its
    settings.
    """
    from app.services.permissions_service import org_role_map_async
    from app.services.user_service import UserService

    if role is not None and role not in VALID_MEMBER_ROLES:
        raise ServiceRejectionError(
            'invalid_role', roles=', '.join(sorted(VALID_MEMBER_ROLES))
        )
    await _refuse_admin_level_from_custom_role(db, actor_user_id, role)
    if member_id == actor_user_id:
        raise ServiceRejectionError('cannot_change_own_role')

    member = await UserService.get_by_id_in_org_async(db, member_id, organization_id)
    if not member:
        raise EntityNotFoundError('member')

    previous_role = member.role
    # Either path drops the held custom role, so the entry names it. Read before
    # the service drops the links.
    held = await org_role_map_async(
        db, organization_id=organization_id, user_ids=[member.id]
    )
    removed_role = held.get(member.id)
    try:
        await change_member_role(
            db,
            member,
            role,
            organization_id,
            role_id=role_id,
            actor_user_id=actor_user_id,
        )
    except CodedConflictError:
        raise  # the last administrator keeps the role: a reason of its own
    except ValueError as exc:
        # The assistant ceiling keeps its own answer.
        if isinstance(exc, ServiceRejectionError) and exc.key.startswith('assistant_'):
            raise
        # A role_id missing here or owned by another organization
        raise ServiceRejectionError('role_not_in_organization') from exc
    # Roles are deletable, so the entry stores the name (`role_name`) beside
    # `role_id` (docs/subsystems/AUDIT.md).
    assigned_role = None
    if role_id is not None:
        held_after = await org_role_map_async(
            db, organization_id=organization_id, user_ids=[member.id]
        )
        assigned_role = held_after.get(member.id)
    await log_action_async(
        db,
        organization_id=organization_id,
        user_id=actor_user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.ORG_MEMBER,
        target_id=member_id,
        snapshot={
            'name': member.journal_name,
            'before': {
                'role': previous_role,
                **(
                    {
                        'role_id': str(removed_role.id),
                        'role_name': removed_role.name,
                    }
                    if removed_role
                    else {}
                ),
            },
            'after': {
                'role': member.role,
                # A built-in level writes {'role': ...} only.
                **(
                    {
                        'role_id': str(role_id),
                        'role_name': assigned_role.name if assigned_role else None,
                    }
                    if role_id
                    else {}
                ),
            },
        },
    )
    return member
