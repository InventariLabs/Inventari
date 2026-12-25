"""GDPR data-subject erasure: in-place user anonymization.

The user row is kept (audit FKs from ItemHistory/AuditLog stay intact) but
all personal data is destroyed: email, full name, password. The account is
deactivated, which immediately rejects both JWT and API-key auth
(``identity_service`` checks ``is_active`` on every request), and the
token family is revoked via the blacklist as defense in depth.
RegistrationRequest rows (pre-signup email/name) and the invitations
issued for that address are anonymized too. What the organization writes
about a person — an asset's holder, an attestation answer, a partner card —
is left on purpose: it is the organization's custody record, which an
automatic scrub would cut short for an asset the person may still hold.

Rows with audit value (ItemHistory, AuditLog, StockMove.created_by, ...)
keep pointing at the anonymized user. That UUID is pseudonymised, not
anonymous: it stays personal data for as long as anything can tie it back
to the person, and the journal can. Audit entries are immutable in the
database (``audit_log_immutable`` refuses UPDATE and DELETE), and a
member or invitation entry carries the address as its name. Erasure
therefore rewrites what is mutable and states what it leaves — never a
write behind the trigger. Whether what it leaves may stay is the
controller's decision on a legal ground, not this function's; see
docs/GDPR_MANUAL_PROCEDURE.md for the procedure and for the records that
keep the address afterwards.
"""

import secrets
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.token_blacklist import TokenBlacklist, token_blacklist
from app.models.organization import OrganizationInvitation
from app.models.user import UNUSABLE_HASH, RegistrationRequest, User
from app.services.assistant_service import switch_off_stranded_assistants_async

logger = get_logger(__name__)

ANONYMIZED_EMAIL_DOMAIN = 'anonymized.invalid'


async def anonymize_user_async(
    db: AsyncSession, user_id: UUID, *, blacklist: TokenBlacklist | None = None
) -> User:
    """Destroy the personal data of *user_id*.

    Raises ValueError when the user does not exist. The caller owns the
    transaction (commit/rollback). The token family is revoked after the
    rewrite is flushed and before the caller commits: a revocation that
    cannot be written raises in production, and the caller's rollback then
    takes the rewrite back with it.

    *blacklist* receives the revocation. By default it is the process's
    shared one, which the app lifespan connects to Redis; a process without
    that lifespan (``manage.py user erase``) brings one on a connection of
    its own, so the connection it closes is not left on the shared object.
    """
    user = await db.get(User, user_id)
    if user is None:
        raise ServiceRejectionError('user_not_found')

    old_email = user.email

    user.email = f'deleted-{user_id.hex}@{ANONYMIZED_EMAIL_DOMAIN}'
    user.full_name = 'Deleted User'
    user.hashed_password = UNUSABLE_HASH if user.is_assistant else secrets.token_hex(32)
    user.is_active = False
    # Free text an operator wrote when blocking the account; it can name
    # the person, and a closed account has nobody left to show it to.
    user.blocking_reason = None
    if not user.is_assistant and user.organization_id:
        await switch_off_stranded_assistants_async(
            db, user.organization_id, departing_user_id=user.id, actor_user_id=None
        )

    # Pre-signup registration requests carry the raw email and full name.
    # The request form keeps the address as it was typed, so it is matched
    # without regard to case, like the invitations below.
    requests = await db.scalars(
        select(RegistrationRequest).where(
            func.lower(RegistrationRequest.email) == old_email.lower()
        )
    )
    for request in requests:
        request.email = user.email
        request.full_name = None
        request.token = None

    # An invitation names the address its code was issued for, so it is
    # personal data of the same person. This row is an ordinary
    # organization record — the journal holds the record of who was
    # invited — so it is rewritten in place like the account itself. The
    # address becomes the one no account can hold, which keeps the code
    # bound to an address: clearing the binding instead would leave a
    # live code that opens for whoever holds the link.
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
