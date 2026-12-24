"""Name a production run in a batch's trace, and let the trace follow it.

A run posts what it consumed and the batch it made under
``reference_type='maker_production'`` and the order's id. For a recall the
flour's customers include the bread's, so the source says it ``transforms``
and Core's trace follows each batch the run made.
"""

from __future__ import annotations

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import LotTraceReferenceDTO
from app.core.module_sdk import LotTraceSource

from .models import ProductionOrder


class ProductionLotTraceSource(LotTraceSource):
    """Maker's production runs, as a recall reads them."""

    reference_type = 'maker_production'
    transforms = True

    async def describe_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        reference_ids: Sequence[UUID],
    ) -> dict[UUID, LotTraceReferenceDTO]:
        rows = (
            await db.execute(
                select(ProductionOrder.id, ProductionOrder.number).where(
                    ProductionOrder.organization_id == organization_id,
                    ProductionOrder.id.in_(reference_ids),
                )
            )
        ).all()
        # A run without a number is still listed, as a production run on its date.
        return {
            order_id: LotTraceReferenceDTO(label=number) for order_id, number in rows
        }
