"""A customer's standing orders: list, write, change, remove."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, UserContextDTO
from app.core.module_sdk import (
    ConflictRejectionError,
    PaginatedResponse,
    get_async_db,
    get_current_user_context,
    require_org,
)
from app.core.public_api import core_api

from . import _standing
from ._journal import journal
from .schemas import StandingIn, StandingOut


async def _partner_name(db: AsyncSession, org_id: UUID, partner_id: UUID) -> str | None:
    partner = await core_api.partners.get_async(db, org_id, partner_id)
    return partner.name if partner else None


def register_standing_routes(router: APIRouter) -> None:
    @router.get(
        '/partners/{partner_id}/standing-orders',
        response_model=PaginatedResponse[StandingOut],
    )
    async def list_orders(
        partner_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> PaginatedResponse[StandingOut]:
        rows = await _standing.list_standing(db, org_id, partner_id)
        return PaginatedResponse[StandingOut].from_full_list(
            await _standing.standing_out(db, org_id, partner_id, rows),
            offset=0,
            limit=max(len(rows), 1),
        )

    @router.post(
        '/partners/{partner_id}/standing-orders',
        response_model=StandingOut,
        status_code=201,
    )
    async def create(
        partner_id: UUID,
        data: StandingIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> StandingOut:
        row = await _standing.save_standing(
            db, org_id, partner_id, data, current_user.id
        )
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.CREATE,
            AuditTargetType.SALES_TERMS,
            partner_id,
            name=await _partner_name(db, org_id, partner_id),
            standing_order=row.id,
        )
        [out] = await _standing.standing_out(db, org_id, partner_id, [row])
        return out

    @router.put('/standing-orders/{standing_id}', response_model=StandingOut)
    async def update(
        standing_id: UUID,
        data: StandingIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> StandingOut:
        row = await _standing.load_standing(db, org_id, standing_id, for_update=True)
        if data.version != row.version:
            raise ConflictRejectionError('sales_standing_stale')
        row = await _standing.save_standing(
            db, org_id, row.partner_id, data, current_user.id, row
        )
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.UPDATE,
            AuditTargetType.SALES_TERMS,
            row.partner_id,
            name=await _partner_name(db, org_id, row.partner_id),
            standing_order=row.id,
        )
        [out] = await _standing.standing_out(db, org_id, row.partner_id, [row])
        return out

    @router.delete('/standing-orders/{standing_id}', status_code=204)
    async def remove(
        standing_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> None:
        row = await _standing.load_standing(db, org_id, standing_id, for_update=True)
        partner_id = row.partner_id
        await db.delete(row)
        await db.flush()
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.HARD_DELETE,
            AuditTargetType.SALES_TERMS,
            partner_id,
            name=await _partner_name(db, org_id, partner_id),
            standing_order=standing_id,
        )
