"""Settling with a partner whose place holds the organization's goods.

Mounted by ``warehouse/router.py``. Endpoints:
  - POST /partner-settlements            post what sold at a partner's place
  - GET  /partner-settlements/sold       what sold at a partner's places over a period
"""

from __future__ import annotations

from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.dtos import UserContextDTO
from app.core.deps import get_async_db, get_current_user_context, require_org
from app.core.exceptions import ServiceRejectionError, map_service_errors

from .document_query_service import document_answer_async
from .partner_settlement import (
    PartnerSettlementCreate,
    PartnerSold,
    settle_with_partner_async,
    sold_at_partner_async,
)
from .schemas import DocumentSchema

router = APIRouter()


@router.post(
    '/partner-settlements',
    response_model=DocumentSchema,
    status_code=status.HTTP_201_CREATED,
)
@map_service_errors
async def settle_with_partner(
    data: PartnerSettlementCreate,
    idempotency_key: str | None = Header(None, min_length=8, max_length=64),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> DocumentSchema:
    """Post what sold at a partner's place as one dispatch to that partner.

    Each line gives what sold or what is left on the shelf; what is left is
    taken off what the records say is there. What sold leaves the place at
    the price given, posted in one press; the rest stays. ``Idempotency-Key``
    names the press, as on ``POST /documents/post``.
    """
    doc = await settle_with_partner_async(
        db, org_id, data, current_user.id, post_key=idempotency_key
    )
    return await document_answer_async(db, org_id, doc)


@router.get('/partner-settlements/sold', response_model=PartnerSold)
@map_service_errors
async def sold_at_partner(
    partner_id: UUID = Query(...),
    date_from: date = Query(...),
    date_to: date = Query(...),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PartnerSold:
    """What sold at a partner's places from ``date_from`` to ``date_to``, both included."""
    if date_to < date_from:
        raise ServiceRejectionError('register_date_from_after_date_to')
    return await sold_at_partner_async(db, org_id, partner_id, date_from, date_to)
