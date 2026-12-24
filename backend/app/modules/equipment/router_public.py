"""Public attestation router: confirm or dispute by token, without a login.

Unauthenticated on purpose: a token grants access to exactly one response, and
names the organization whose module switch the endpoint honours.
"""

from typing import NoReturn

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    catalogue_status_refusal,
    get_async_db,
    get_logger,
    limiter,
)
from app.core.public_api import core_api

from .attestation_service import (
    confirm_response,
    dispute_response,
    get_public_response,
    get_response_by_token,
)
from .schemas import AuditResponseSchema, DisputeForm

logger = get_logger(__name__)

# Mounted under ``/public/equipment/``. The page that calls it stays at
# ``/public/attestation/<token>``, the address the e-mails carry.
router_public = APIRouter(prefix='/attestation', tags=['Asset Attestation (Public)'])


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get('X-Forwarded-For')
    if forwarded:
        return forwarded.split(',')[0].strip()
    return request.client.host if request.client else None


# Every refusal token the response service raises, with its catalogue key.
# ``_refuse`` gives a token missing here a generic refusal, never the raw token.
_REFUSALS: dict[str, str] = {
    'not_found': 'attestation_not_found',
    'expired': 'attestation_expired',
    'assignment_already_returned': 'assignment_already_returned',
    'campaign_closed': 'campaign_closed',
    'assignment_required': 'attestation_assignment_required',
    'assignment_not_found': 'attestation_not_found',
}
# The status of each token that is not a plain 400. A separate table because the
# error-code page reads its keys straight from the one above.
_STATUSES: dict[str, int] = {
    'not_found': 404,
    'expired': 410,
    'assignment_already_returned': 409,
    'campaign_closed': 409,
}


def _refuse(exc: ValueError) -> NoReturn:
    """Turn a service reason into a refusal from the catalogue.

    An unmapped reason is a bug: it is logged and answered generically.
    """
    reason = str(exc)
    key = _REFUSALS.get(reason)
    if key is None:
        logger.warning('Unmapped attestation refusal: %r', reason)
        key = 'attestation_refused'
    raise catalogue_status_refusal(key, _STATUSES.get(reason, 400)) from exc


async def _require_equipment(db: AsyncSession, token: str) -> None:
    """Answer "not found" where the token's organization has equipment off.

    The same answer as for an unknown token, so it reveals nothing. A token
    that names no response passes here and is refused by the lookup after it.
    """
    response = await get_response_by_token(db, token)
    if (
        response is not None
        and not await core_api.organizations.is_module_enabled_async(
            db, response.organization_id, 'equipment'
        )
    ):
        raise catalogue_status_refusal('attestation_not_found', 404)


async def _public_response(db: AsyncSession, token: str) -> AuditResponseSchema:
    response = await get_public_response(db, token)
    if not response:
        raise catalogue_status_refusal('attestation_not_found', 404)
    return response


@router_public.get('/{token}', response_model=AuditResponseSchema)
@limiter.limit('30/minute')
async def get_attestation(
    token: str,
    request: Request,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> AuditResponseSchema:
    await _require_equipment(db, token)
    return await _public_response(db, token)


@router_public.post('/{token}/confirm', response_model=AuditResponseSchema)
@limiter.limit('10/minute')
async def confirm_attestation(
    token: str,
    request: Request,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> AuditResponseSchema:
    await _require_equipment(db, token)
    ip = _client_ip(request)
    ua = request.headers.get('User-Agent', '')[:500]
    try:
        await confirm_response(db, token, ip=ip, user_agent=ua)
    except ValueError as exc:
        _refuse(exc)
    return await _public_response(db, token)


@router_public.post('/{token}/dispute', response_model=AuditResponseSchema)
@limiter.limit('10/minute')
async def dispute_attestation(
    token: str,
    data: DisputeForm,
    request: Request,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> AuditResponseSchema:
    await _require_equipment(db, token)
    ip = _client_ip(request)
    ua = request.headers.get('User-Agent', '')[:500]
    try:
        await dispute_response(
            db,
            token,
            dispute_type=data.dispute_type,
            reason=data.reason,
            ip=ip,
            user_agent=ua,
            assignment_id=data.assignment_id,
        )
    except ValueError as exc:
        _refuse(exc)
    return await _public_response(db, token)
