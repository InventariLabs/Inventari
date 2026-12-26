from typing import Any

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_superuser
from app.config import settings
from app.core.deps import get_async_db
from app.core.exceptions import (
    ConflictException,
    NotFoundException,
    catalogue_refusal,
)
from app.core.limiter import limiter
from app.core.logging import get_logger
from app.i18n import Language
from app.i18n.service import get_current_lang, get_error_message
from app.schemas._common import (
    InitStatusResponse,
    RegistrationApproveResponse,
    RegistrationRequestResponse,
)
from app.schemas.auth import EmailDeliveryCoverage
from app.schemas.pagination import PaginatedResponse
from app.schemas.user import (
    RegistrationComplete,
    RegistrationRequestCreate,
    UserCreate,
)
from app.schemas.user import (
    RegistrationRequest as RegistrationRequestSchema,
)
from app.schemas.user import (
    User as UserSchema,
)
from app.services.auth_service import AuthService
from app.services.sign_in_provider_service import (
    passwords_are_off_async,
    refuse_while_passwords_are_off_async,
    sign_in_option_async,
)

logger = get_logger(__name__)

router = APIRouter()


@router.post(
    '/register', response_model=UserSchema, status_code=status.HTTP_201_CREATED
)
@limiter.limit('3/hour')
async def register(
    request: Request,
    user_in: UserCreate,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Register a user directly — bootstrap or invite only.

    Two callers are legitimate: the very first account on an empty installation, and
    someone holding a valid invite code. Everyone else goes through
    ``/registration-request``, which an operator approves.

    The invite is checked before the address is looked up, so a caller without one gets
    the same answer whether or not the address has an account. The 409 for a taken
    address is reachable only with a valid invite.
    """
    # Without an explicit choice the account inherits the language the request arrived
    # in, which the sign-in screen already speaks.
    if user_in.preferred_language is None:
        user_in.preferred_language = get_current_lang()

    # An empty users table is the bootstrap window on an ordinary install. On a demo it
    # is the gap between a reset dropping the schema and re-creating the demo account,
    # and whoever registered in it would own the instance.
    is_bootstrap = (
        await AuthService.get_user_count_async(db) == 0 and not settings.INVENTARI_DEMO
    )
    if not is_bootstrap:
        await refuse_while_passwords_are_off_async(db)
    if not is_bootstrap and (
        not user_in.invite_code
        or not await AuthService.find_usable_invitation_async(
            db, user_in.invite_code, user_in.email
        )
    ):
        # One sentence and one lookup for every dead end (wrong address, expired, used,
        # withdrawn, unknown): anything that told them apart, in words or in time, would
        # confirm that a code is live.
        raise catalogue_refusal(
            'organization_invite_invalid', lang=user_in.preferred_language
        )

    if await AuthService.email_exists_async(db, user_in.email):
        raise ConflictException(
            code='REGISTRATION_FAILED',
            message=get_error_message(
                'registration_failed', user_in.preferred_language
            ),
        )

    return await AuthService.register_user_async(db, user_in)


@router.get('/init-status', response_model=InitStatusResponse)
async def get_init_status(
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Check if the system has any users, where the demo's inbox is, and who runs it."""
    # A demo always reads as initialized: ``/register`` refuses to let a first visitor
    # set it up, so the sign-in screen must not offer to. A comment, because the
    # docstring is published in the API description.
    count = await AuthService.get_user_count_async(db)
    coverage = await AuthService.mail_delivery_coverage_async(db)
    return {
        'is_initialized': count > 0 or settings.INVENTARI_DEMO,
        'is_demo': settings.INVENTARI_DEMO,
        'email_delivery_configured': coverage is not EmailDeliveryCoverage.NONE,
        'email_delivery_coverage': coverage,
        'demo_inbox_url': settings.DEMO_INBOX_URL or None,
        'operator_name': settings.OPERATOR_NAME.strip() or None,
        'operator_contact': settings.OPERATOR_CONTACT.strip() or None,
        'log_retention_days': settings.LOG_RETENTION_DAYS,
        'sign_in_provider': await sign_in_option_async(db),
        'passwords_enabled': not await passwords_are_off_async(db),
    }


@router.post(
    '/registration-request',
    response_model=RegistrationRequestResponse,
    status_code=status.HTTP_201_CREATED,
)
@limiter.limit('3/hour')
async def create_registration_request(
    request: Request,
    request_in: RegistrationRequestCreate,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Create a new registration request.

    Answers the same way whether or not the address already has an account or a request
    on file: the endpoint is public, and a distinct answer would tell anyone which
    addresses hold accounts here.
    """
    # A demo has no instance superuser, so nobody could read the request: the visitor
    # would keep waiting, and the instance would hold a stranger's name and address
    # until the nightly reset. The caller is told why instead of being fed the usual
    # answer.
    if settings.INVENTARI_DEMO:
        raise catalogue_refusal('demo_registration_locked')
    # An approved request ends in choosing a password.
    await refuse_while_passwords_are_off_async(db)

    already_known = await AuthService.email_exists_async(
        db, request_in.email
    ) or await AuthService.has_registration_request_async(db, request_in.email)

    if not already_known:
        await AuthService.create_registration_request_async(db, request_in)

    return RegistrationRequestResponse(message='Request submitted successfully')


@router.get(
    '/registration-requests',
    response_model=PaginatedResponse[RegistrationRequestSchema],
)
async def list_registration_requests(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    _current_user: object = Depends(get_superuser),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """List all pending registration requests (admin only)."""
    requests = await AuthService.get_pending_requests_async(db)
    return PaginatedResponse.from_full_list(requests, offset=offset, limit=limit)


@router.post(
    '/registration-requests/{request_id}/approve',
    response_model=RegistrationApproveResponse,
)
async def approve_registration_request(
    request_id: str,
    current_user: Any = Depends(get_superuser),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    lang: Language = Depends(get_current_lang),
) -> Any:
    """Approve a registration request and generate a token (admin only)."""
    req = await AuthService.get_request_by_id_async(db, request_id)
    if not req:
        raise NotFoundException('request', lang)

    token = await AuthService.approve_registration_request_async(
        db, req, current_user.id
    )

    from app.services.email_service import email_service
    from app.services.notification_service import notification_service

    admin_notifications = await notification_service.notify_superusers_async(
        db,
        title=get_error_message('reg_request_approved_title', lang),
        content=get_error_message(
            'reg_request_approved_content',
            lang,
            email=req.email,
            admin=current_user.email,
        ),
        type='success',
        link='/settings',
        exclude_user_id=current_user.id,
    )
    from app.core.public_api import core_api

    await core_api.notifications.publish_async(
        db,
        [notification_service.to_dto(n) for n in admin_notifications],
    )

    # Last: the mail queue commits on its own, and nothing after it may fail and take
    # back the approval the link in the mail stands for.
    smtp_config = await AuthService.get_org_smtp_config_async(
        db, current_user.organization_id
    )
    registration_link = f'/register?token={token}'
    # Asked of the configuration, not the queue: the queue accepts a row either way and
    # fails it after its retries, so on an installation without SMTP it would answer
    # "sent" and the one copy of the token would be gone. Without SMTP the response says
    # so and the administrator hands the link over.
    email_sent = False
    if email_service.is_configured(smtp_config):
        full_link = f'{settings.FRONTEND_URL.rstrip("/")}{registration_link}'
        email_sent = await email_service.send_registration_link_async(
            req.email,
            registration_link,
            lang=req.preferred_language,
            smtp_config=smtp_config,
            organization_id=current_user.organization_id,
            # A delivery that fails later in the queue must still reach the
            # administrator who approved, with the link in hand.
            failure_notice={
                'user_id': str(current_user.id),
                'title': get_error_message('reg_link_undelivered_title', lang),
                'content': get_error_message(
                    'reg_link_undelivered_content',
                    lang,
                    email=req.email,
                    link=full_link,
                ),
                'link': '/settings',
            },
        )

    return {
        'message': 'Request approved',
        'registration_token': token,
        'registration_link': registration_link,
        'email_sent': email_sent,
    }


@router.post(
    '/registration-requests/{request_id}/reject',
    response_model=RegistrationRequestResponse,
)
async def reject_registration_request(
    request_id: str,
    current_user: Any = Depends(get_superuser),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    lang: Language = Depends(get_current_lang),
) -> Any:
    """Reject a registration request (admin only)."""
    req = await AuthService.get_request_by_id_async(db, request_id)
    if not req:
        raise NotFoundException('request', lang)

    await AuthService.reject_registration_request_async(db, req)

    from app.services.notification_service import notification_service

    admin_notifications = await notification_service.notify_superusers_async(
        db,
        title=get_error_message('reg_request_rejected_title', lang),
        content=get_error_message(
            'reg_request_rejected_content',
            lang,
            email=req.email,
            admin=current_user.email,
        ),
        type='error',
        link='/settings',
        exclude_user_id=current_user.id,
    )
    from app.core.public_api import core_api

    await core_api.notifications.publish_async(
        db,
        [notification_service.to_dto(n) for n in admin_notifications],
    )

    return RegistrationRequestResponse(message='Request rejected')


class RegistrationLinkInfo(BaseModel):
    email: str
    full_name: str | None = None


@router.get('/registration-link/{token}', response_model=RegistrationLinkInfo)
@limiter.limit('30/minute')
async def registration_link_info(
    token: str,
    request: Request,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Whose account an approval link finishes, so the form can show it.

    Returns the address and name given in the request. An unknown or spent token is a
    bare 404, as in the invitation check.
    """
    req = await AuthService.get_request_by_token_async(db, token)
    if not req:
        raise NotFoundException('request', get_current_lang())
    return RegistrationLinkInfo(email=req.email, full_name=req.full_name)


@router.post('/register-complete', response_model=UserSchema)
async def register_complete(
    user_in: RegistrationComplete,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Complete registration using a token."""
    await refuse_while_passwords_are_off_async(db)
    req = await AuthService.get_request_by_token_async(db, user_in.token)
    if not req:
        raise catalogue_refusal('token_invalid', lang=user_in.preferred_language)

    if await AuthService.email_exists_async(db, req.email):
        raise ConflictException(
            code='EMAIL_ALREADY_EXISTS',
            message=get_error_message(
                'user_already_exists',
                user_in.preferred_language or get_current_lang(),
            ),
        )

    from app.schemas.user import UserCreate as UserCreateSchema

    user_in_ext = UserCreateSchema(
        email=req.email,
        password=user_in.password,
        full_name=user_in.full_name or req.full_name,
        # The form's explicit choice wins, then the language captured with the request,
        # then the one this request arrived in.
        preferred_language=(
            user_in.preferred_language or req.preferred_language or get_current_lang()
        ),
    )

    return await AuthService.register_user_async(
        db, user_in_ext, registration_request=req
    )
