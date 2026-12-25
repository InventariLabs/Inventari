"""An order as the screens read it: derived states, money and its WZs, read when shown."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

from ._customer import asked_of, same_as
from ._documents import mail_reaches
from ._invoice import order_records, record_out
from ._made import lines_to_make
from ._promises import is_on, unreserved
from ._reserve import (
    DocumentRead,
    available_for,
    dispatch_location,
    line_document_quantities,
    locked_reason,
    read_documents,
    short_dated,
)
from ._state import (
    fulfillment_state,
    is_late,
    order_money,
    reserve_state,
    shipping_state,
)
from .models import SalesOrder, SalesOrderLine
from .schemas import (
    DocumentOut,
    LineOut,
    MoneyOut,
    OrderOut,
    OrderRow,
    OrderRowLine,
    PaymentOut,
    PromiseOut,
)

ZERO = Decimal('0')


async def partner_names(
    db: AsyncSession, org_id: UUID, partner_ids: set[UUID | None]
) -> dict[UUID, str]:
    return await core_api.queries.get_partner_display_names_async(
        db, org_id, [p for p in partner_ids if p is not None]
    )


async def _user_name(
    db: AsyncSession, org_id: UUID, user_id: UUID | None
) -> str | None:
    if user_id is None:
        return None
    user = await core_api.users.get_async(db, org_id, user_id)
    return (user.full_name or user.email) if user else None


def order_row(
    order: SalesOrder,
    today: date,
    partner_name: str | None,
    units: dict[UUID, str] | None = None,
) -> OrderRow:
    money = order_money(order)
    symbols = units or {}
    return OrderRow(
        id=order.id,
        number=order.number,
        status=order.status,
        urgent=order.urgent,
        shipping_state=shipping_state(order, today),
        payment_state=money.payment_state,
        origin=order.origin,
        partner_id=order.partner_id,
        partner_name=partner_name,
        promised_date=order.promised_date,
        fulfillment=order.fulfillment,
        customer_reference=order.customer_reference,
        currency=order.currency,
        total_gross=money.total_gross,
        owed_now=money.owed_now,
        late=is_late(order, today),
        created_at=order.created_at,
        lines=[
            OrderRowLine(
                name=line.name,
                quantity=line.quantity,
                unit=symbols.get(line.uom_id)
                if line.is_stock and line.uom_id
                else None,
                is_stock=line.is_stock,
            )
            for line in order.lines
        ],
    )


def line_promises(order: SalesOrder, line: SalesOrderLine) -> list[PromiseOut]:
    """What the line waits for; a lost promise shows while the line still lacks goods."""

    if unreserved(line) <= ZERO:
        return []
    return [
        PromiseOut.model_validate(promise)
        for promise in order.promises
        if promise.line_id == line.id and promise.status != 'filled'
    ]


def _document_out(read: DocumentRead) -> DocumentOut:
    return DocumentOut(
        document_id=read.document_id,
        number=read.number,
        status=read.status,
        held_by=read.held_by,
        state=read.state,
    )


async def order_out(db: AsyncSession, org_id: UUID, order: SalesOrder) -> OrderOut:
    """The order with the state of its WZs read now, so a WZ sent back from approval shows."""

    today = await core_api.organizations.today_async(db, org_id)
    documents = await read_documents(db, org_id, order)
    partner = (
        await core_api.partners.get_async(db, org_id, order.partner_id)
        if order.partner_id is not None
        else None
    )
    reserved, sent_back_named = await line_document_quantities(db, org_id, order)
    sent_back = any(doc.blocks_reserving for doc in documents)
    place = (
        await dispatch_location(db, org_id, order)
        if order.status == 'CONFIRMED'
        else None
    )
    symbols = {
        uom.id: uom.symbol for uom in await core_api.uoms.list_for_org_async(db, org_id)
    }
    to_make = await lines_to_make(db, org_id, order, documents, place, reserved)
    lines: list[LineOut] = []
    for line in order.lines:
        held = reserved.get(line.id, ZERO)
        out = LineOut.model_validate(line)
        out.unit = symbols.get(line.uom_id) if line.is_stock and line.uom_id else None
        out.quantity_reserved = held
        out.quantity_sent_back = sent_back_named.get(line.id, ZERO)
        out.promises = line_promises(order, line)
        out.to_make = to_make.get(line.id)
        out.reserve_state = (
            reserve_state(line, held) if order.status == 'CONFIRMED' else None
        )
        available_here = ZERO
        if order.status == 'CONFIRMED':
            out.locked_reason = locked_reason(line, documents, held)
            if line.is_stock and held + line.quantity_delivered < line.quantity:
                out.short_dated = (
                    await short_dated(db, org_id, order, line, place, reserved=held)
                    or None
                )
                if not sent_back:
                    available_here = (
                        await available_for(
                            db, org_id, order, line, place, reserved=held
                        )
                        or ZERO
                    )
                    out.goods_available = available_here or None
            out.fulfillment_state = fulfillment_state(
                line,
                reserved=held,
                available=available_here,
                sent_back=out.quantity_sent_back,
            )
        lines.append(out)
    money = order_money(order)
    return OrderOut(
        id=order.id,
        number=order.number,
        status=order.status,
        urgent=order.urgent,
        shipping_state=shipping_state(order, today),
        origin=order.origin,
        partner_id=order.partner_id,
        partner_name=partner.name if partner else None,
        partner_email=partner.email if partner else None,
        partner_phone=partner.phone if partner else None,
        mails_customer=await mail_reaches(
            db, org_id, partner.email if partner else None
        ),
        promised_date=order.promised_date,
        fulfillment=order.fulfillment,
        customer_reference=order.customer_reference,
        delivery_address=order.delivery_address,
        payment_terms_days=order.payment_terms_days,
        note=order.note,
        currency=order.currency,
        exchange_rate=order.exchange_rate,
        valid_until=order.valid_until,
        dispatch_location_id=order.dispatch_location_id,
        version=order.version,
        ended_by=order.ended_by,
        ended_reason=order.ended_reason,
        ended_at=order.ended_at,
        ended_by_name=await _user_name(db, org_id, order.ended_by_user),
        asked=asked_of(order),
        history=order.history or [],
        same_as=await same_as(db, org_id, order),
        last_shipped_on=order.last_shipped_on,
        external_invoice_number=order.external_invoice_number,
        confirmed_at=order.confirmed_at,
        created_at=order.created_at,
        late=is_late(order, today),
        can_order_from_supplier=await is_on(db, org_id, 'purchase_orders'),
        money=MoneyOut(**money.__dict__),
        lines=lines,
        documents=[_document_out(read) for read in documents],
        payments=[PaymentOut.model_validate(p) for p in order.payments],
        invoice_records=[record_out(r) for r in await order_records(db, order)],
    )
