"""The sales module's public API for other modules.

The one door another module uses to put an order in front of the seller: an order
the customer sent waits "from the customer, to confirm" and holds nothing until
the seller confirms it, and the customer may take it back until then.
"""

from __future__ import annotations

from uuid import UUID

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from . import _workflow
from ._orders import create_order
from .schemas import OrderCreate, OrderLineInput


class SubmittedOrderDTO(BaseModel):
    """An order as the module that submitted it sees it."""

    id: UUID
    number: str
    status: str


class SalesApi:
    async def submit_order_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        *,
        partner_id: UUID,
        lines: list[OrderLineInput],
        origin: str = 'link',
        customer_reference: str | None = None,
        note: str | None = None,
    ) -> SubmittedOrderDTO:
        """Save an order from the customer; it waits for the seller to confirm.

        Prices are resolved as for any order; nothing is reserved and no WZ is made.
        """

        order = await create_order(
            db,
            org_id,
            None,
            OrderCreate(
                partner_id=partner_id,
                lines=lines,
                customer_reference=customer_reference,
                note=note,
            ),
            origin=origin,
            awaiting=True,
        )
        return SubmittedOrderDTO(id=order.id, number=order.number, status=order.status)

    async def withdraw_order_async(
        self, db: AsyncSession, org_id: UUID, order_id: UUID, reason: str | None = None
    ) -> SubmittedOrderDTO:
        """The customer takes back an order the seller has not confirmed yet."""

        order = await _workflow.withdraw_order(db, org_id, order_id, reason)
        return SubmittedOrderDTO(id=order.id, number=order.number, status=order.status)


sales_api = SalesApi()

__all__ = ['sales_api']
