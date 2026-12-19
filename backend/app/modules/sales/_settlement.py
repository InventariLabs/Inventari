"""Settling with a partner who sells on commission: the sale is an order, shipped by a WZ.

The partner's place holds the organization's goods; the warehouse counts what sold and posts
it (``warehouse_api``). While this module is on, it books that dispatch for both doors: an
order for the partner, at the partner's prices, already shipped, with the WZ on it.
"""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api
from app.modules.warehouse.schemas import DocumentCreate
from app.modules.warehouse.warehouse_api import (
    PostDispatch,
    PostedDocument,
    warehouse_api,
)

from ._journal import journal_order
from ._orders import MODULE, create_order, last_rate, touch
from ._pricing import (
    customer_currency,
    customer_list,
    customer_order_currency,
    discounted_unit_price,
    resolve_price,
)
from ._reserve import line_meta, recompute
from ._workflow import emit_confirmed
from .models import SalesOrder, SalesOrderDocument
from .schemas import (
    HeldLine,
    HeldOut,
    HeldPlace,
    OrderCreate,
    OrderLineInput,
)

ZERO = Decimal('0')


async def book_settlement(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    dispatch: DocumentCreate,
    post: PostDispatch,
    *,
    exchange_rate: Decimal | None = None,
) -> PostedDocument:
    """Write the order the partner's sale is, and post the dispatch as its WZ."""

    assert dispatch.partner_id is not None
    order = await create_order(
        db,
        org_id,
        user_id,
        OrderCreate(
            partner_id=dispatch.partner_id,
            promised_date=await core_api.organizations.today_async(db, org_id),
            currency=await customer_order_currency(db, org_id, dispatch.partner_id),
            exchange_rate=exchange_rate,
            dispatch_location_id=dispatch.source_location_id,
            note=dispatch.notes,
            lines=[
                OrderLineInput(
                    product_template_id=line.product_template_id,
                    quantity=line.expected_quantity,
                    unit_price=line.unit_price,
                )
                for line in dispatch.lines
            ],
        ),
    )
    document = await post(
        dispatch.model_copy(
            update={
                'external_reference': order.number[:100],
                'meta_data': {
                    MODULE: {'order_id': str(order.id), 'number': order.number}
                },
                'lines': [
                    sent.model_copy(
                        update={
                            'name': line.name,
                            'uom_id': line.uom_id,
                            'unit_price': line.unit_price,
                            'tax_rate': line.tax_rate,
                            'meta_data': line_meta(line),
                        }
                    )
                    for sent, line in zip(dispatch.lines, order.lines, strict=True)
                ],
            }
        ),
        MODULE,
        currency=order.currency,
    )
    order.documents.append(SalesOrderDocument(document_id=document.id))
    order.status = 'CONFIRMED'
    order.confirmed_at = datetime.now(UTC)
    touch(order)
    await db.flush()
    await recompute(db, org_id, order)
    await emit_confirmed(db, order)
    await journal_order(
        db, org_id, user_id, 'create', order, origin=order.origin, confirmed=True
    )
    return document


async def _places(db: AsyncSession, org_id: UUID, partner_id: UUID) -> list[HeldPlace]:
    """The partner's places a settlement is made for: those no other of theirs contains."""

    ids = set(await core_api.locations.places_of_partner_async(db, org_id, partner_id))
    places = []
    for place_id in ids:
        place = await core_api.locations.get_async(db, org_id, place_id)
        if place is not None and place.parent_id not in ids:
            places.append(HeldPlace(id=place.id, name=place.name))
    return sorted(places, key=lambda place: place.name)


async def settlement_terms(
    db: AsyncSession, org_id: UUID, partner_id: UUID
) -> tuple[str | None, Decimal | None]:
    """The currency a settlement is written in for the partner, and its last rate."""

    currency = await customer_currency(db, org_id, partner_id)
    exchange_rate = None
    if currency is not None:
        org = await core_api.organizations.get_async(db, org_id)
        if org is not None and currency != org.currency:
            exchange_rate = await last_rate(db, org_id, currency)
    return currency, exchange_rate


async def held_at_partner(
    db: AsyncSession,
    org_id: UUID,
    partner_id: UUID,
    *,
    location_id: UUID | None,
    left: dict[UUID, Decimal],
    prices: dict[UUID, Decimal],
) -> HeldOut:
    """What the records say is at the partner and, for what is left, what sold at their price.

    ``sold`` and the price are worked out as the settlement will: the price is the partner's
    for the sold quantity, unless one is typed in ``prices``.
    """

    currency, exchange_rate = await settlement_terms(db, org_id, partner_id)
    places = await _places(db, org_id, partner_id)
    if location_id is None and places:
        location_id = places[0].id
    if location_id is None:
        return HeldOut(
            places=[],
            location_id=None,
            lines=[],
            total_net=ZERO,
            currency=currency,
            exchange_rate=exchange_rate,
        )
    records = await warehouse_api.records_at_partner_place_async(
        db, org_id, partner_id, location_id
    )
    held = {template: qty for template, qty in records.items() if qty > ZERO}
    names = await core_api.product_templates.names_and_units_async(
        db, org_id, list(held)
    )
    lines: list[HeldLine] = []
    total = ZERO
    for template_id, on_record in held.items():
        name, unit = names.get(template_id, ('', None))
        line = HeldLine(
            product_template_id=template_id,
            name=name,
            unit=unit,
            on_record=on_record,
        )
        still_there = left.get(template_id)
        if still_there is not None and ZERO <= still_there <= on_record:
            line.sold = on_record - still_there
        if line.sold:
            price = prices.get(template_id)
            if price is None:
                resolved = await resolve_price(
                    db,
                    org_id,
                    partner_id=partner_id,
                    product_template_id=template_id,
                    quantity=line.sold,
                    currency=currency,
                )
                price = resolved.price if resolved else None
            if price is not None:
                line.unit_price = discounted_unit_price(price, ZERO)
                amounts = warehouse_api.line_amounts(line.sold, line.unit_price, None)
                line.value = amounts.net
                total += line.value or ZERO
        lines.append(line)
    price_list = await customer_list(db, org_id, partner_id)
    ids = await core_api.locations.places_of_partner_async(db, org_id, partner_id)
    last = await db.scalar(
        select(func.max(SalesOrder.last_shipped_on)).where(
            SalesOrder.organization_id == org_id,
            SalesOrder.partner_id == partner_id,
            SalesOrder.dispatch_location_id.in_(ids),
        )
    )
    return HeldOut(
        places=places,
        location_id=location_id,
        last_settled_on=last,
        price_list_name=price_list.name if price_list else None,
        currency=currency,
        exchange_rate=exchange_rate,
        lines=sorted(lines, key=lambda item: item.name),
        total_net=total,
    )
