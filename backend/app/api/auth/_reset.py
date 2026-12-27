from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.deps import get_async_db
from app.core.exceptions import NotFoundException
from app.core.limiter import limiter
from app.i18n.service import get_current_lang
from app.schemas.auth import EmailDeliveryCoverage, PasswordResetRequestOut
from app.schemas.user import validate_password_byte_ceiling
from app.services.auth_service import AuthService, refuse_credential_change_in_demo
from app.services.email_service import EmailService
from app.services.sign_in_provider_service import (
    refuse_while_passwords_are_off_async,
)

router = APIRouter()


class PasswordResetRequestIn(BaseModel):
    """Body for ``POST /auth/password-reset/request``."""

    email: EmailStr


class PasswordResetCheckIn(BaseModel):
    """Body for ``POST /auth/password-reset/check``."""

    token: str


class PasswordResetConfirmIn(BaseModel):
    """Body for ``POST /auth/password-reset/confirm``."""

    token: str
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator('new_password')
    @classmethod
    def password_byte_ceiling(cls, v: str) -> str:
        return validate_password_byte_ceiling(v)


@router.post(
    '/password-reset/request',
    status_code=status.HTTP_202_ACCEPTED,
    response_model=PasswordResetRequestOut,
)
@limiter.limit('3/hour')
async def request_password_reset(
    request: Request,
    data: PasswordResetRequestIn,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PasswordResetRequestOut:
    """Accept a password-reset request.

    Always returns 202, so the answer does not say whether the email matches an existing
    user.
    """
    refuse_credential_change_in_demo()
    await refuse_while_passwords_are_off_async(db)
    result = await AuthService.request_password_reset_async(db, data.email)
    if result is not None:
        token, lang, organization_id = result
        reset_link = f'/reset-password/{token}'
        # The mail server the user's organization set up in Settings; without it the
        # queued job uses the installation's own settings, which may be empty.
        smtp_config = await AuthService.get_org_smtp_config_async(db, organization_id)
        await EmailService.send_password_reset_email_async(
            data.email,
            reset_link,
            lang=lang,
            smtp_config=smtp_config,
            organization_id=organization_id,
        )
    coverage = await AuthService.mail_delivery_coverage_async(db)
    return PasswordResetRequestOut(
        status='accepted',
        email_delivery_configured=coverage is not EmailDeliveryCoverage.NONE,
        email_delivery_coverage=coverage,
    )


@router.post('/password-reset/check', status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit('30/minute')
async def check_password_reset_token(
    request: Request,
    data: PasswordResetCheckIn,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> None:
    """Say whether a reset link can still be used, without using it.

    The reset page asks this on arrival, to catch a link that is spent or expired.
    """
    await refuse_while_passwords_are_off_async(db)
    await AuthService.check_password_reset_token_async(db, data.token)


@router.post('/password-reset/confirm', response_model=None)
@limiter.limit('5/hour')
async def confirm_password_reset(
    request: Request,
    data: PasswordResetConfirmIn,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> dict[str, str]:
    """Verify a reset token and replace the user's password."""
    await refuse_while_passwords_are_off_async(db)
    await AuthService.confirm_password_reset_async(db, data.token, data.new_password)
    return {'status': 'success'}


# TESTING-only helper: hands out a fresh reset token for an email, so Playwright, which
# cannot read the mail, can drive the ``/reset-password/:token`` flow. Never remove the
# TESTING guard: the token opens the account.
if settings.TESTING:

    class DevTokenIn(BaseModel):
        email: EmailStr

    @router.post(
        '/password-reset/_dev_token', include_in_schema=False, response_model=None
    )
    async def dev_issue_token(
        data: DevTokenIn,
        db: AsyncSession = Depends(get_async_db, scope='function'),
    ) -> dict[str, str]:
        result = await AuthService.request_password_reset_async(db, data.email)
        if result is None:
            raise NotFoundException('user', get_current_lang())
        token, _lang, _organization_id = result
        return {'token': token}
