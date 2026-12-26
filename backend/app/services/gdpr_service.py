"""GDPR data-subject erasure: in-place user anonymization.

The user row is kept, so audit FKs stay intact, but email, name, password and
linked outside identities are destroyed. The account is deactivated, which rejects JWT and API-key auth
at once (``identity_service`` checks ``is_active`` on every request), and the
token family is blacklisted as defense in depth. RegistrationRequest rows and
the invitations for that address are anonymized too. What the organization
writes about a person (an asset's holder, an attestation answer, a partner
card) is left on purpose: it is the organization's custody record, and the
person may still hold the asset.

Rows with audit value (ItemHistory, AuditLog, StockMove.created_by, ...) keep
pointing at the user's UUID. That is pseudonymised, not anonymous: it stays
personal data while anything can tie it back, and the journal can. Audit
entries are immutable (``audit_log_immutable`` refuses UPDATE and DELETE), and
a member or invitation entry carries the address as its name. Erasure rewrites
what is mutable and never writes behind the trigger; whether the rest may stay
is the controller's decision on a legal ground. The procedure and the records
that keep the address are in docs/GDPR_MANUAL_PROCEDURE.md.
"""

from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.token_blacklist import TokenBlacklist, token_blacklist
from app.models.organization import OrganizationInvitation
from app.models.user import UNUSABLE_HASH, RegistrationRequest, User
from app.models.user_identity import UserIdentity
from app.services.assistant_service import switch_off_stranded_assistants_async

logger = get_logger(__name__)

ANONYMIZED_EMAIL_DOMAIN = 'anonymized.invalid'


async def anonymize_user_async(
    db: AsyncSession, user_id: UUID, *, blacklist: TokenBlacklist | None = None
) -> User:
    """Destroy the personal data of *user_id*.

    Raises ValueError when the user does not exist. The caller owns the
    transaction. The token family is revoked after the flush and before that
    commit: a revocation that cannot be written raises in production, and the
    caller's rollback takes the rewrite back.

    *blacklist* receives the revocation; the default is the shared one the app
    lifespan connects to Redis. A process without that lifespan (``manage.py
    user erase``) passes its own, so the connection it closes is not left on
    the shared object.
    """
    user = await db.get(User, user_id)
    if user is None:
        raise ServiceRejectionError('user_not_found')

    old_email = user.email

    user.email = f'deleted-{user_id.hex}@{ANONYMIZED_EMAIL_DOMAIN}'
    user.full_name = 'Deleted User'
    user.hashed_password = UNUSABLE_HASH
    await db.execute(delete(UserIdentity).where(UserIdentity.user_id == user.id))
    user.is_active = False
    # An operator's free text that can name the person.
    user.blocking_reason = None
    if not user.is_assistant and user.organization_id:
        await switch_off_stranded_assistants_async(
            db, user.organization_id, departing_user_id=user.id, actor_user_id=None
        )

    # The request form keeps the address as typed, so match it without regard
    # to case, like the invitations below.
    requests = await db.scalars(
        select(RegistrationRequest).where(
            func.lower(RegistrationRequest.email) == old_email.lower()
        )
    )
    for request in requests:
        request.email = user.email
        request.full_name = None
        request.token = None

    # An invitation is personal data too; the journal keeps who was invited, so
    # rewrite it in place, to an address no account can hold. Clearing the
    # binding instead would leave a live code for whoever holds the link.
    invitations = await db.scalars(
        select(OrganizationInvitation).where(
            func.lower(OrganizationInvitation.invited_email) == old_email.lower()
        )
    )
    for invitation in invitations:
        invitation.invited_email = user.email

    await db.flush()

    await (blacklist or token_blacklist).revoke_user_family(str(user_id))
    logger.info('[GDPR] Anonymized user %s', user_id)
    return user
