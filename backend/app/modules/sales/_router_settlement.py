"""What is at a partner's place and what of it sold, for the partner's Sales tab.

Settling itself goes through the warehouse's own door (``POST
/warehouse/partner-settlements``), which this module books as an order (``_settlement``).
"""

from __future__ import annotations

from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import StringConstraints
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import get_async_db, require_org

from ._settlement import held_at_partner
from .schemas import HeldOut

#: ``<product id>:<decimal>``, one query parameter per product.
ProductFigure = Annotated[
    str, StringConstraints(pattern=r'^[0-9a-f-]{36}:\d{1,9}(\.\d{1,6})?$')
]


def _figures(values: list[str]) -> dict[UUID, Decimal]:
    return {
        UUID(product): Decimal(figure)
        for product, figure in (value.split(':') for value in values)
    }


def register_settlement_routes(router: APIRouter) -> None:
    @router.get('/partners/{partner_id}/held', response_model=HeldOut)
    async def held(
        partner_id: UUID,
        location_id: UUID | None = None,
        left: list[ProductFigure] = Query([]),
        price: list[ProductFigure] = Query([]),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> HeldOut:
        return await held_at_partner(
            db,
            org_id,
            partner_id,
            location_id=location_id,
            left=_figures(left),
            prices=_figures(price),
        )
