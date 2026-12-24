"""The sales module's public API for other modules.

The one door another module uses on a customer's behalf: what the customer may order
and at what price, an order that waits "from the customer, to confirm" and holds
nothing until the seller confirms it, and the customer's own orders. Every read is
of one customer and answers in shapes made for that customer to see: no internal
note, no name of who confirmed, no cost.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from . import _customer, _workflow
from ._documents import (
    ConfirmationBlock,
    register_confirmation_block,
    register_confirmation_print_block,
)
from .schemas import (
    Asked,
    Basket,
    ConfirmationOrder,
    CustomerLastLine,
    CustomerOffer,
    CustomerOrder,
    HistoryKind,
    OrderLineInput,
)


class SubmittedOrderDTO(BaseModel):
    """An order as the module that submitted it sees it."""

    id: UUID
    number: str
    status: str


class SalesApi:
    async def customer_offer_async(
        self, db: AsyncSession, org_id: UUID, partner_id: UUID
    ) -> CustomerOffer:
        """Every product with a price for this customer, with its free stock."""

        return await _customer.customer_offer(db, org_id, partner_id)

    async def price_basket_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        partner_id: UUID,
        lines: list[OrderLineInput],
    ) -> Basket:
        """The products and quantities priced as the order will be.

        Only the product and the quantity of a line are read.
        """

        return await _customer.price_basket(db, org_id, partner_id, lines)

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
        wanted_date: date | None = None,
        key: str | None = None,
        language: str | None = None,
    ) -> SubmittedOrderDTO:
        """Save an order from the customer; it waits for the seller to confirm.

        Only the product and the quantity of a line are read: the price is the
        customer's own, and nothing is reserved and no WZ is made. The same
        ``key`` (64 characters at most) sent again for this customer answers with
        the order it wrote. ``language`` is the language the customer ordered in,
        kept with the order for the mails about it.
        """

        order = await _customer.submit_order(
            db,
            org_id,
            partner_id=partner_id,
            lines=lines,
            origin=origin,
            wanted_date=wanted_date,
            customer_reference=customer_reference,
            note=note,
            key=key,
            language=language,
        )
        return SubmittedOrderDTO(id=order.id, number=order.number, status=order.status)

    async def submitted_request_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        order_id: UUID,
        *,
        partner_id: UUID | None = None,
    ) -> Asked | None:
        """What the customer sent with an order, written once and never rewritten."""

        return await _customer.submitted_request(
            db, org_id, order_id, partner_id=partner_id
        )

    async def withdraw_order_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        order_id: UUID,
        reason: str | None = None,
        *,
        partner_id: UUID | None = None,
    ) -> SubmittedOrderDTO:
        """The customer takes back an order the seller has not confirmed yet.

        A caller acting for one customer names them: another customer's order is
        then answered as one that does not exist.
        """

        order = await _workflow.withdraw_order(
            db, org_id, order_id, reason, partner_id=partner_id
        )
        return SubmittedOrderDTO(id=order.id, number=order.number, status=order.status)

    async def partner_orders_async(
        self, db: AsyncSession, org_id: UUID, partner_id: UUID, *, limit: int = 20
    ) -> list[CustomerOrder]:
        """The customer's orders, newest first, with what was asked beside what is."""

        return await _customer.partner_orders(db, org_id, partner_id, limit=limit)

    async def customer_confirmation_pdf_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        order_id: UUID,
        *,
        partner_id: UUID,
        lang: str,
    ) -> bytes:
        """The confirmation of this customer's order as a PDF.

        Another customer's order is answered as one that does not exist, and an
        order the seller has not confirmed is refused.
        """

        return await _customer.confirmation_pdf(db, org_id, partner_id, order_id, lang)

    async def customer_packing_list_pdf_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        order_id: UUID,
        document_id: UUID,
        *,
        partner_id: UUID,
        lang: str,
    ) -> bytes:
        """One of the packing lists ``partner_orders_async`` names, as a PDF."""

        return await _customer.packing_list_pdf(
            db, org_id, partner_id, order_id, document_id, lang
        )

    async def last_confirmed_lines_async(
        self, db: AsyncSession, org_id: UUID, partner_id: UUID
    ) -> list[CustomerLastLine]:
        """The goods of the customer's latest confirmed order, for "as last time"."""

        return await _customer.last_confirmed_lines(db, org_id, partner_id)

    async def add_order_history_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        order_id: UUID,
        *,
        kind: HistoryKind,
        email: str | None = None,
        names: Sequence[str] = (),
    ) -> None:
        """Tell the order's history what the submitting module did about it."""

        await _customer.add_history(
            db, org_id, order_id, kind=kind, email=email, names=names
        )

    def register_confirmation_block(
        self, module: str, provider: ConfirmationBlock
    ) -> None:
        """Add a block at the end of the order confirmation e-mail.

        Call it at import. ``provider(db, org_id, order, lang)`` answers HTML, or
        ``None`` for nothing; whatever a person typed is escaped by the provider.
        It is called only while ``module`` is enabled for the organization, and an
        error in it is logged and leaves the mail without the block.
        """

        register_confirmation_block(module, provider)

    def register_confirmation_print_block(
        self, module: str, provider: ConfirmationBlock
    ) -> None:
        """Add a block at the end of the printed order confirmation.

        The provider and the rules are ``register_confirmation_block``'s. An offer,
        an order not confirmed yet and the packing list never carry it.
        """

        register_confirmation_print_block(module, provider)


sales_api = SalesApi()

__all__ = ['ConfirmationOrder', 'sales_api']
