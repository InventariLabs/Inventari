from datetime import UTC, datetime, timedelta
from functools import partial
from typing import Any, cast
from uuid import UUID

from sqlalchemy import and_, case, func, or_, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.config import settings
from app.core.async_utils import run_sync_in_thread
from app.core.currencies import default_currency_for
from app.core.exceptions import (
    EntityNotFoundError,
    FieldRejectionError,
    ForbiddenRejectionError,
    ServiceRejectionError,
)
from app.core.logging import get_logger
from app.core.token_blacklist import token_blacklist
from app.core.utils import pick_by_lang
from app.i18n.service import get_error_message
from app.models.organization import Organization, OrganizationInvitation
from app.models.user import UNUSABLE_HASH, RegistrationRequest, User
from app.schemas.auth import EmailDeliveryCoverage
from app.schemas.user import RegistrationRequestCreate, UserCreate
from app.services.token_service import (
    DUMMY_HASH,
    create_password_reset_token,
    get_password_hash,
    read_password_reset_claims,
    verify_password,
)

logger = get_logger(__name__)

MAX_FAILED_ATTEMPTS = 10
LOCKOUT_DURATION_MINUTES = 30


def default_organization_name(full_name: str | None, lang: str | None = None) -> str:
    """The name of the organization a self-registered account starts with.

    Stored, so written in the registrant's language. A blank name gets a neutral
    name, not an empty possessive; `create-admin` uses the same function.
    """
    name = (full_name or '').strip()
    language = lang or 'en'
    if not name:
        return pick_by_lang(
            language,
            en='My Organization',
            pl='Moja organizacja',
            de='Meine Organisation',
            fr='Mon organisation',
            es='Mi organización',
            pt='Minha organização',
        )
    # The column holds 255 characters, as does the name alone.
    return pick_by_lang(
        language,
        en=f"{name}'s Organization",
        pl=f'Organizacja: {name}',
        de=f'Organisation von {name}',
        fr=f'Organisation de {name}',
        es=f'Organización de {name}',
        pt=f'Organização de {name}',
    )[:255]


def _is_locked_out(user: User) -> bool:
    """True while the account is locked after failed attempts.

    Not raised as ``PermissionError``: a 403 before the password check would tell
    an attacker the account exists. The caller answers as for a wrong password.
    """
    return bool(
        user.failed_login_count is not None
        and user.failed_login_count >= MAX_FAILED_ATTEMPTS
        and user.locked_until is not None
        and user.locked_until > datetime.now(UTC)
    )


async def _record_failed_attempt_async(
    db: AsyncSession, user: User, client_ip: str | None = None
) -> None:
    """Count a failed login and lock the account at the threshold.

    One atomic UPDATE, so concurrent failures are all counted and none slips in
    before the lock. An expired lock restarts the count at one; otherwise one
    attempt per lock period would keep the account locked for good.

    Does not commit: the login route must commit before answering 401, or the
    exception rolls the count back. *user* is updated with
    ``set_committed_value``; a plain assignment would let the next flush
    overwrite a concurrent increment.
    """
    now = datetime.now(UTC)
    lock_expired = and_(
        User.locked_until.is_not(None),
        User.locked_until <= now,
    )
    new_count = case(
        (lock_expired, 1),
        else_=func.coalesce(User.failed_login_count, 0) + 1,
    )
    result = await db.execute(
        update(User)
        .where(User.id == user.id)
        .values(
            failed_login_count=new_count,
            locked_until=case(
                (
                    new_count >= MAX_FAILED_ATTEMPTS,
                    now + timedelta(minutes=LOCKOUT_DURATION_MINUTES),
                ),
                (lock_expired, None),
                else_=User.locked_until,
            ),
        )
        .returning(User.failed_login_count, User.locked_until)
        .execution_options(synchronize_session=False)
    )
    row = result.one_or_none()
    if row is None:
        # The account was deleted meanwhile.
        return
    count, locked_until = row
    set_committed_value(user, 'failed_login_count', count)
    set_committed_value(user, 'locked_until', locked_until)

    ip = client_ip or 'unknown'
    if count >= MAX_FAILED_ATTEMPTS:
        logger.warning(
            'Account locked for user %s after %d failed login attempts from IP %s',
            user.email,
            count,
            ip,
        )
    logger.warning(
        'Failed login attempt #%d for user %s from IP %s',
        count,
        user.email,
        ip,
    )


async def _clear_failed_attempts_async(db: AsyncSession, user: User) -> None:
    """Reset the failed-login counter after a successful authentication."""
    if user.failed_login_count:
        user.failed_login_count = 0
        user.locked_until = None
        await db.flush()


async def authenticate_user_async(
    db: AsyncSession, email: str, password: str, client_ip: str | None = None
) -> User | None:
    """The user for *email* and *password*, or None."""
    user = await db.scalar(select(User).where(User.email == email))
    # An assistant has no password; answered like an unknown address.
    if not user or user.is_assistant:
        # An equalising bcrypt round, in the thread pool so it stalls nobody.
        await run_sync_in_thread(partial(verify_password, 'dummy_password', DUMMY_HASH))
        return None

    # Hash before looking at the lock, so a locked account does not answer faster
    # than a wrong password.
    password_ok = await run_sync_in_thread(
        partial(verify_password, password, user.hashed_password)
    )

    if _is_locked_out(user):
        return None

    if not password_ok:
        await _record_failed_attempt_async(db, user, client_ip)
        return None

    # Same 401 as a wrong password, so login cannot map account states.
    # Authenticated requests get the specific 403 (verify_token_async).
    if user.is_blocked or not user.is_active:
        return None

    await _clear_failed_attempts_async(db, user)
    return user


def refuse_credential_change_in_demo() -> None:
    """Refuse a password change or reset on the public demo (``INVENTARI_DEMO``).

    Demo mail lands in a public inbox, so a reset link there would hand the
    account to whoever opens it first.
    """
    if settings.INVENTARI_DEMO:
        raise ServiceRejectionError('demo_credentials_locked')


class AuthService:
    @staticmethod
    async def email_exists_async(db: AsyncSession, email: str) -> bool:
        result = await db.scalar(select(User).where(User.email == email))
        return result is not None

    @staticmethod
    async def find_usable_invitation_async(
        db: AsyncSession, code: str, email: str
    ) -> OrganizationInvitation | None:
        """The invitation *code* opens for *email*, or None.

        An invitation creates an account without operator approval, so this
        enforces what joining does: unexpired, unspent, unwithdrawn and issued
        for this address. One without an address is a bearer code.
        """
        # Locked like joining: two registrations must not both see the code unspent.
        invitation = await db.scalar(
            select(OrganizationInvitation)
            .where(
                OrganizationInvitation.code == code,
                OrganizationInvitation.expires_at > datetime.now(UTC),
                OrganizationInvitation.is_used.is_(False),
                OrganizationInvitation.revoked_at.is_(None),
            )
            .with_for_update()
        )
        if invitation is None:
            return None
        if invitation.invited_email and (
            invitation.invited_email.casefold() != email.casefold()
        ):
            return None
        return invitation

    @staticmethod
    async def get_user_count_async(db: AsyncSession) -> int:
        return await db.scalar(select(func.count(User.id))) or 0

    @staticmethod
    async def has_registration_request_async(db: AsyncSession, email: str) -> bool:
        """Whether a request that has not been rejected holds this address.

        A rejected row stays on file (the address is unique); asking again
        reopens it.
        """
        result = await db.scalar(
            select(RegistrationRequest.id).where(
                RegistrationRequest.email == email,
                RegistrationRequest.is_rejected.is_(False),
            )
        )
        return result is not None

    @staticmethod
    async def get_pending_requests_async(
        db: AsyncSession,
    ) -> list[RegistrationRequest]:
        result = await db.scalars(
            select(RegistrationRequest)
            .where(
                RegistrationRequest.is_rejected.is_(False),
                # Approved but not completed (the token is cleared on use):
                # approving again gives a fresh link.
                or_(
                    RegistrationRequest.accepted_at.is_(None),
                    RegistrationRequest.token.is_not(None),
                ),
            )
            .order_by(RegistrationRequest.created_at)
        )
        return list(result.all())

    @staticmethod
    async def get_request_by_id_async(
        db: AsyncSession, request_id: str
    ) -> RegistrationRequest | None:
        return cast(
            RegistrationRequest | None,
            await db.scalar(
                select(RegistrationRequest).where(RegistrationRequest.id == request_id)
            ),
        )

    @staticmethod
    async def get_request_by_token_async(
        db: AsyncSession, token: str
    ) -> RegistrationRequest | None:
        return cast(
            RegistrationRequest | None,
            await db.scalar(
                select(RegistrationRequest).where(
                    RegistrationRequest.token == token,
                    RegistrationRequest.expires_at > datetime.now(UTC),
                )
            ),
        )

    @staticmethod
    async def get_org_smtp_config_async(
        db: AsyncSession, organization_id: UUID | None
    ) -> dict[str, Any] | None:
        """The organization's SMTP settings, decrypted for sending.

        The password is read strictly here, at its acting caller: an unreadable
        one is logged and blanked, so the failure is not reported as "not
        configured". ``from_name`` defaults to the organization's name.
        """
        if not organization_id:
            return None
        from app.services.crypto_service import (
            UndecryptableSecretError,
            decrypt_settings,
            decrypt_value,
        )

        org = await db.scalar(
            select(Organization).where(Organization.id == organization_id)
        )
        if not org or not org.settings:
            return None
        decrypted = decrypt_settings(org.settings)
        smtp = decrypted.get('smtp')
        stored_password = (
            org.settings.get('smtp', {}).get('password')
            if isinstance(org.settings.get('smtp'), dict)
            else None
        )
        if isinstance(smtp, dict) and stored_password:
            try:
                smtp['password'] = decrypt_value(stored_password)
            except UndecryptableSecretError:
                logger.warning(
                    'The organization SMTP password cannot be decrypted '
                    '(the encryption key or salt has rotated since it was '
                    'saved) — mail will not send until the password is '
                    're-entered in Settings → Email.'
                )
                smtp['password'] = ''
        if isinstance(smtp, dict) and not smtp.get('from_name'):
            smtp['from_name'] = org.name
        return smtp

    @staticmethod
    async def mail_delivery_coverage_async(
        db: AsyncSession,
    ) -> EmailDeliveryCoverage:
        """How much of this installation can send mail: all, some or none.

        The system mail server reaches every account; one set in Settings only its
        organization. Public screens get only this aggregate, since a per-address
        answer would reveal which addresses hold accounts.
        """
        from app.services.email_service import EmailService

        if EmailService.is_configured():
            return EmailDeliveryCoverage.ALL
        total = await db.scalar(select(func.count(Organization.id))) or 0
        if total == 0:
            return EmailDeliveryCoverage.NONE
        # Only organizations with a saved mail host can send.
        organization_ids = await db.scalars(
            select(Organization.id).where(
                Organization.settings['smtp']['host'].as_string().is_not(None)
            )
        )
        configured = 0
        for organization_id in organization_ids.all():
            smtp = await AuthService.get_org_smtp_config_async(db, organization_id)
            if EmailService.is_configured(smtp):
                configured += 1
        if configured == 0:
            return EmailDeliveryCoverage.NONE
        if configured == total:
            return EmailDeliveryCoverage.ALL
        return EmailDeliveryCoverage.SOME

    @staticmethod
    async def register_user_async(
        db: AsyncSession,
        user_in: UserCreate,
        registration_request: RegistrationRequest | None = None,
    ) -> User:
        target_organization_id = None
        invitation: OrganizationInvitation | None = None
        if user_in.invite_code:
            # Only an unspent code admits.
            invitation = await AuthService.find_usable_invitation_async(
                db, user_in.invite_code, user_in.email
            )
            if invitation:
                target_organization_id = invitation.organization_id

        # Serialise first-user detection, so two registrations on an empty
        # database cannot both become superuser. Released at commit or rollback.
        await db.execute(text('SELECT pg_advisory_xact_lock(727272)'))
        is_first_user = await db.scalar(select(func.count(User.id))) == 0

        # An account needs one of: first user, valid invitation, approved request.
        # The router checks this too; re-checked under the lock, where
        # `is_first_user` is finally decided.
        if not (is_first_user or target_organization_id or registration_request):
            refusal = ServiceRejectionError('organization_invite_invalid')
            refusal.lang = user_in.preferred_language
            raise refusal

        hashed_password = await run_sync_in_thread(
            partial(get_password_hash, user_in.password)
        )
        user = User(
            email=user_in.email,
            hashed_password=hashed_password,
            full_name=user_in.full_name,
            preferred_language=user_in.preferred_language,
            role='admin' if is_first_user else 'user',
            is_superuser=is_first_user,
            # The guard above established the right to an account.
            is_active=True,
        )
        db.add(user)
        await db.flush()

        if target_organization_id:
            user.organization_id = target_organization_id
            if invitation is not None:
                # The inviter's role, as in join_organization. The first user
                # stays 'admin': the installation owner is not a plain member.
                if not is_first_user:
                    user.role = invitation.role or 'user'
                # Spend the code and record who used it, as joining does.
                invitation.is_used = True
                invitation.used_by_user_id = user.id
                invitation.used_at = datetime.now(UTC)
                # Journal the grant of access; the code stays out of the entry.
                from app.core.contracts import AuditAction, AuditTargetType
                from app.services._org_membership import (
                    invitation_role_label_async,
                )
                from app.services.audit_service import log_action_async

                await log_action_async(
                    db,
                    organization_id=invitation.organization_id,
                    user_id=user.id,
                    action=AuditAction.USE,
                    target_type=AuditTargetType.INVITATION,
                    target_id=invitation.id,
                    snapshot={
                        'invited_email': invitation.invited_email,
                        'role': await invitation_role_label_async(db, invitation),
                    },
                )
        else:
            from app.services._org_writes import (
                generate_short_id,
                seed_new_organization_async,
            )

            org_name = default_organization_name(
                user.full_name, user.preferred_language
            )
            organization = Organization(
                name=org_name,
                currency=default_currency_for(language=user_in.preferred_language),
                created_by=user.id,
                short_id=generate_short_id(),
            )
            db.add(organization)
            await db.flush()
            user.organization_id = organization.id
            user.role = 'admin'
            await seed_new_organization_async(db, organization.id, user.id)
            # Founding an organization is journalled, naming the approving operator.
            from app.core.contracts import AuditAction, AuditTargetType
            from app.services.audit_service import log_action_async

            operator = (
                await db.get(User, registration_request.approved_by_id)
                if registration_request is not None
                and registration_request.approved_by_id
                else None
            )
            # The operator is outside the new organization, so the entry carries
            # their name and address (AUDIT.md, "A reference is written with its
            # name").
            await log_action_async(
                db,
                organization_id=organization.id,
                user_id=user.id,
                action=AuditAction.CREATE,
                target_type=AuditTargetType.ORGANIZATION,
                target_id=organization.id,
                snapshot={
                    'name': organization.name,
                    'short_id': organization.short_id,
                    'registration': (
                        'APPROVED'
                        if registration_request is not None
                        else 'FIRST_ACCOUNT'
                    ),
                    'approved_by_id': str(operator.id) if operator else None,
                    'approved_by_name': operator.full_name if operator else None,
                    'approved_by_email': operator.email if operator else None,
                },
            )

        if registration_request:
            registration_request.token = None
        await db.flush()

        if invitation is not None and invitation.role_id:
            # The custom role goes on top of the built-in level, as in
            # join_organization; if it vanished, the level alone stays.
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
                    'Invitation %s names role %s that no longer fits organization %s — registered with enum level only',
                    invitation.code,
                    invitation.role_id,
                    invitation.organization_id,
                )

        await db.refresh(user)
        return user

    @staticmethod
    async def create_registration_request_async(
        db: AsyncSession, request_in: RegistrationRequestCreate
    ) -> RegistrationRequest:
        # A rejected request keeps the unique address, so asking again reopens that
        # row as a fresh request.
        new_request = await db.scalar(
            select(RegistrationRequest).where(
                RegistrationRequest.email == request_in.email
            )
        )
        if new_request is None:
            new_request = RegistrationRequest(email=request_in.email)
            db.add(new_request)
        new_request.full_name = request_in.full_name
        new_request.preferred_language = request_in.preferred_language
        new_request.is_rejected = False
        new_request.rejected_at = None
        # Cleared, or the queue would hide the row as approved without a token.
        new_request.accepted_at = None
        new_request.approved_by_id = None
        new_request.expires_at = None
        new_request.token = None
        new_request.created_at = datetime.now(UTC)
        await db.flush()
        await db.refresh(new_request)

        try:
            from app.services.notification_service import notification_service

            lang = request_in.preferred_language
            # A savepoint: the best-effort notice must not take the request down.
            async with db.begin_nested():
                admin_notifications = (
                    await notification_service.notify_superusers_async(
                        db,
                        title=get_error_message('reg_request_new_title', lang),
                        content=get_error_message(
                            'reg_request_new_content',
                            lang,
                            name=new_request.full_name or new_request.email,
                        ),
                        type='warning',
                        link='/settings#registration-requests',
                    )
                )
            await notification_service.publish_async(
                db,
                [notification_service.to_dto(n) for n in admin_notifications],
            )
        except Exception as exc:  # noqa: BLE001 — the notice is best-effort; the request stands
            logger.warning(
                'Failed to notify admins about new registration request: %s', exc
            )

        return new_request

    @staticmethod
    async def approve_registration_request_async(
        db: AsyncSession, request: RegistrationRequest, approver_id: UUID
    ) -> str:
        import secrets

        token = secrets.token_urlsafe(32)

        request.token = token
        request.accepted_at = datetime.now(UTC)
        request.expires_at = datetime.now(UTC) + timedelta(days=7)
        request.approved_by_id = approver_id
        request.is_rejected = False
        await db.flush()
        return token

    @staticmethod
    async def reject_registration_request_async(
        db: AsyncSession, request: RegistrationRequest
    ) -> None:
        request.is_rejected = True
        request.rejected_at = datetime.now(UTC)
        request.token = None
        await db.flush()

    @staticmethod
    async def get_profile_async(db: AsyncSession, user_id: UUID) -> User:
        user = await db.scalar(select(User).where(User.id == user_id))
        if not user:
            raise EntityNotFoundError('user')
        return user

    @staticmethod
    async def update_user_profile_async(
        db: AsyncSession, user_id: UUID, update_data: dict[str, Any]
    ) -> User:
        user = await db.scalar(select(User).where(User.id == user_id))
        if not user:
            raise EntityNotFoundError('user')
        # Its name is what marks its work, and it has no password to set: an
        # administrator manages an assistant, its own key does not.
        if user.is_assistant:
            raise ForbiddenRejectionError('assistant_not_a_person')

        if 'full_name' in update_data:
            user.full_name = update_data['full_name']
        if 'password' in update_data:
            refuse_credential_change_in_demo()
            # Nothing to re-authenticate with: the mailed reset sets the first one.
            if user.hashed_password == UNUSABLE_HASH:
                raise ServiceRejectionError('account_has_no_password')
            # Re-authenticate, or a hijacked session could take the account over.
            current_password = update_data.get('current_password')
            if current_password:
                current_ok = await run_sync_in_thread(
                    partial(verify_password, current_password, user.hashed_password)
                )
            else:
                current_ok = False
            if not current_ok:
                raise FieldRejectionError(
                    'current_password_incorrect', field='current_password'
                )
            user.hashed_password = await run_sync_in_thread(
                partial(get_password_hash, update_data['password'])
            )
            user.credentials_changed_at = datetime.now(UTC)
        update_data.pop('current_password', None)
        if 'preferred_language' in update_data:
            user.preferred_language = update_data['preferred_language']
        await db.flush()
        await db.refresh(user)
        # A password change ends other sessions; a name edit does not. Before the
        # caller commits, so a store that is down fails the change.
        if 'password' in update_data:
            await token_blacklist.mark_credentials_changed(str(user.id))
        return user

    @staticmethod
    async def request_password_reset_async(
        db: AsyncSession, email: str
    ) -> tuple[str, str, UUID | None] | None:
        """``(token, preferred_language, organization_id)`` for a reset mail, or None
        when the address is unknown or an assistant's.

        The router answers 202 either way, so accounts are not revealed.
        """
        user = await db.scalar(select(User).where(User.email == email))
        if not user or user.is_assistant:
            return None
        return (
            create_password_reset_token(user.id),
            user.preferred_language or 'en',
            user.organization_id,
        )

    @staticmethod
    async def _live_reset_token_async(
        db: AsyncSession, token: str
    ) -> tuple[User, str, datetime]:
        """The user, ``jti`` and expiry of a usable reset token.

        Raises ``ServiceRejectionError`` for every dead token (forged, expired,
        wrong type, spent, user gone), so check and confirm agree.
        """
        claims = read_password_reset_claims(token)
        if not claims:
            raise ServiceRejectionError('invalid_reset_token')
        user_id, jti, expires_at = claims
        # Single-use: a spent link cannot be replayed within its window.
        if await token_blacklist.is_revoked(jti):
            raise ServiceRejectionError('invalid_reset_token')
        user = await db.get(User, user_id)
        if not user or user.is_assistant:
            raise ServiceRejectionError('invalid_reset_token')
        return user, jti, expires_at

    @staticmethod
    async def check_password_reset_token_async(db: AsyncSession, token: str) -> None:
        """Raise ``ServiceRejectionError`` unless the token can still reset a password.

        Spends nothing; the reset screen asks on arrival.
        """
        await AuthService._live_reset_token_async(db, token)

    @staticmethod
    async def confirm_password_reset_async(
        db: AsyncSession, token: str, new_password: str
    ) -> User:
        """Verify a reset token and replace the user's password.

        Raises ``ServiceRejectionError('invalid_reset_token')`` (400) for every
        failure. Does not commit.
        """
        refuse_credential_change_in_demo()
        user, jti, expires_at = await AuthService._live_reset_token_async(db, token)
        user.hashed_password = await run_sync_in_thread(
            partial(get_password_hash, new_password)
        )
        user.credentials_changed_at = datetime.now(UTC)
        # A reset also lifts a lock (the mailbox is proven); the old count would
        # lock again on the next wrong password.
        user.failed_login_count = 0
        user.locked_until = None
        await db.flush()
        await db.refresh(user)
        # Every earlier session, a stolen refresh token included, dies here, before
        # the caller commits: a store that is down fails the reset.
        await token_blacklist.mark_credentials_changed(str(user.id))
        await token_blacklist.revoke(jti, expires_at)
        return user
