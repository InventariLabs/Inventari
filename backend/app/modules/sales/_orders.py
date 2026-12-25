"""Writing an order: its number, header, lines and the order's own row lock.

Every state change of an order takes the order's row first (``load_order(..., for_update=True)``),
the way the warehouse locks a document, and bumps ``version`` under that lock, so a save made
on an older copy is refused with 409 and two changes at once are taken one after the other.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    ConflictRejectionError,
    EntityNotFoundError,
    ServiceRejectionError,
)
from app.core.public_api import core_api
from app.modules.warehouse.warehouse_api import warehouse_api

from ._invoice import settle_open_records
from ._pricing import ResolvedPrice, apply_money, resolve_price
from ._status_labels import order_status_label
from .models import SalesCustomerTerms, SalesOrder, SalesOrderLine
from .schemas import OrderCreate, OrderLineInput, OrderUpdate

MODULE = 'sales'
SO_DOC_TYPE = 'SO'
#: Statuses in which a line is still a plan and may change freely.
PLAN_STATUSES = {'OFFER', 'AWAITING'}


async def load_order(
    db: AsyncSession, org_id: UUID, order_id: UUID, *, for_update: bool = False
) -> SalesOrder:
    """The order of this organization; ``for_update`` takes its row for the change to come."""

    statement = (
        select(SalesOrder)
        .where(SalesOrder.organization_id == org_id, SalesOrder.id == order_id)
        .execution_options(populate_existing=True)
    )
    if for_update:
        statement = statement.with_for_update()
    order = await db.scalar(statement)
    if order is None:
        raise EntityNotFoundError('sales_order')
    return order


def check_version(order: SalesOrder, version: int | None) -> None:
    """A save made on an older copy of the order is refused."""

    if version is not None and version != order.version:
        raise ConflictRejectionError('sales_order_stale')


def touch(order: SalesOrder) -> None:
    """Every write bumps the order's version, under its lock."""

    order.version += 1


def refuse_unless(order: SalesOrder, *statuses: str) -> None:
    if order.status not in statuses:
        raise ServiceRejectionError(
            'sales_state_forbids', status=order_status_label(order.status)
        )


async def next_number(
    db: AsyncSession, org_id: UUID, document_date: date | None = None
) -> str:
    """The order's number from the warehouse's register, with the profile's label.

    ``ZK`` in the Polish preset, ``SO`` where the profile names no label. Drawn once,
    when the record is first saved, and kept when an offer is confirmed.
    """

    async def highest(prefix: str) -> int:
        numbers = await db.scalars(
            select(SalesOrder.number).where(
                SalesOrder.organization_id == org_id,
                SalesOrder.number.like(f'{prefix}%'),
            )
        )
        return warehouse_api.highest_sequence(list(numbers), prefix)

    return await warehouse_api.generate_number_async(
        db, org_id, SO_DOC_TYPE, document_date=document_date, highest_in_use=highest
    )


def format_address(address: Mapping[str, str | None] | None) -> str | None:
    """A partner's structured address as the lines a delivery address is."""

    if not address:
        return None
    street = address.get('street')
    city = ' '.join(
        part for part in (address.get('postal_code'), address.get('city')) if part
    )
    lines = [part for part in (street, city, address.get('country')) if part]
    return '\n'.join(lines) or None


async def customer_terms(
    db: AsyncSession, org_id: UUID, partner_id: UUID
) -> SalesCustomerTerms | None:
    return await db.scalar(
        select(SalesCustomerTerms).where(
            SalesCustomerTerms.organization_id == org_id,
            SalesCustomerTerms.partner_id == partner_id,
        )
    )


async def last_rate(db: AsyncSession, org_id: UUID, currency: str) -> Decimal | None:
    """The exchange rate the latest order in this currency used; the code keeps no rates."""

    return await db.scalar(
        select(SalesOrder.exchange_rate)
        .where(
            SalesOrder.organization_id == org_id,
            SalesOrder.currency == currency,
            SalesOrder.exchange_rate.is_not(None),
        )
        .order_by(SalesOrder.created_at.desc())
        .limit(1)
    )


async def _settle_currency(
    db: AsyncSession,
    org_id: UUID,
    currency: str | None,
    rate: Decimal | None,
    *,
    required: bool = True,
) -> tuple[str | None, Decimal | None]:
    """Another currency than the organization's brings a typed rate, pre-filled.

    A customer's own order is not ``required`` to bring one: the seller gives it
    before confirming.
    """

    org = await core_api.organizations.get_async(db, org_id)
    own = org.currency if org else None
    if currency is None or currency == own:
        return currency, None
    rate = rate or await last_rate(db, org_id, currency)
    if rate is None and required:
        raise ServiceRejectionError('sales_currency_rate_required', currency=currency)
    return currency, rate


async def build_line(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    data: OrderLineInput,
    line_number: int,
) -> SalesOrderLine:
    """A line with its price resolved once and copied with where it came from."""

    name = data.name
    uom_id = data.uom_id
    is_stock = (
        data.is_stock
        if data.is_stock is not None
        else data.product_template_id is not None
    )
    if data.product_template_id is not None:
        product = await core_api.product_templates.get_async(
            db, org_id, data.product_template_id
        )
        if product is None:
            raise EntityNotFoundError('product_template')
        name = name or product.name
        if (
            data.uom_id is not None
            and product.uom_id is not None
            and data.uom_id != product.uom_id
        ):
            raise ServiceRejectionError('sales_line_unit_not_product')
        uom_id = uom_id or product.uom_id
    elif is_stock:
        raise ServiceRejectionError('sales_stock_line_needs_product')
    if not name:
        raise ServiceRejectionError('sales_line_needs_name')
    if (
        data.uom_id is not None
        and await core_api.uoms.get_async(db, data.uom_id, org_id) is None
    ):
        raise EntityNotFoundError('uom')

    line = SalesOrderLine(
        order_id=order.id,
        line_number=line_number,
        product_template_id=data.product_template_id,
        name=name,
        is_stock=is_stock,
        quantity=data.quantity,
        uom_id=uom_id,
        discount_percent=data.discount_percent,
        tax_rate=data.tax_rate,
        promised_date=data.promised_date,
        note=data.note,
    )
    resolved: ResolvedPrice | None = None
    if data.unit_price is not None:
        line.list_price, line.price_source = data.unit_price, 'typed'
    elif data.product_template_id is not None:
        resolved = await resolve_price(
            db,
            org_id,
            partner_id=order.partner_id,
            product_template_id=data.product_template_id,
            quantity=data.quantity,
            currency=order.currency,
        )
    if resolved is not None:
        line.list_price = resolved.price
        line.price_source = resolved.source
        line.price_source_name = resolved.source_name
    if line.list_price is None:
        raise ServiceRejectionError('sales_price_missing', line=name)
    if line.tax_rate is None:
        await warehouse_api.fill_line_tax_rates_async(db, org_id, [line])
    apply_money(line)
    return line


async def create_order(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID | None,
    data: OrderCreate,
    *,
    origin: str = 'typed',
    awaiting: bool = False,
) -> SalesOrder:
    """Save an order as an offer (or as waiting for the seller's confirmation).

    Confirming is a step of its own (``_workflow.confirm_order``): an offer holds
    nothing, and so does an order a customer sent until the seller confirms it.
    """

    partner = await core_api.partners.get_async(db, org_id, data.partner_id)
    if partner is None:
        raise EntityNotFoundError('partner')
    if (
        data.dispatch_location_id is not None
        and await core_api.locations.get_async(db, org_id, data.dispatch_location_id)
        is None
    ):
        raise EntityNotFoundError('storage')
    terms = await customer_terms(db, org_id, data.partner_id)
    currency, rate = await _settle_currency(
        db, org_id, data.currency, data.exchange_rate, required=not awaiting
    )
    today = await core_api.organizations.today_async(db, org_id)

    order = SalesOrder(
        organization_id=org_id,
        number=await next_number(db, org_id, today),
        status='AWAITING' if awaiting else 'OFFER',
        urgent=data.urgent,
        origin=origin,
        partner_id=data.partner_id,
        promised_date=data.promised_date,
        fulfillment=data.fulfillment,
        customer_reference=data.customer_reference,
        delivery_address=data.delivery_address
        if data.delivery_address or 'delivery_address' in data.model_fields_set
        else (terms.delivery_address if terms else None)
        or format_address(partner.address),
        payment_terms_days=data.payment_terms_days
        if data.payment_terms_days is not None
        else (terms.payment_terms_days if terms else None),
        note=data.note,
        currency=currency,
        exchange_rate=rate,
        # A waiting order is not an offer: it has no valid-until date and never expires.
        valid_until=None if awaiting else data.valid_until,
        dispatch_location_id=data.dispatch_location_id,
        created_by=user_id,
        lines=[],
        payments=[],
        documents=[],
        promises=[],
        invoice_records=[],
    )
    db.add(order)
    await db.flush()
    for number, line in enumerate(data.lines, start=1):
        order.lines.append(await build_line(db, org_id, order, line, number))
    await db.flush()
    return order


async def update_header(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    data: OrderUpdate,
    sent: set[str],
) -> SalesOrder:
    """Change what the save names and nothing else.

    A save naming the order's own customer copies nothing again; a different customer
    brings that customer's address and terms unless ``keep_terms`` says the order's own stand.
    """

    order = await load_order(db, org_id, order_id, for_update=True)
    check_version(order, data.version)
    if not sent <= {'external_invoice_number', 'note'}:
        refuse_unless(order, 'OFFER', 'AWAITING', 'CONFIRMED')
    in_plan = order.status in PLAN_STATUSES

    if (
        'dispatch_location_id' in sent
        and data.dispatch_location_id is not None
        and await core_api.locations.get_async(db, org_id, data.dispatch_location_id)
        is None
    ):
        raise EntityNotFoundError('storage')
    if 'partner_id' in sent and data.partner_id != order.partner_id:
        if not in_plan:
            raise ServiceRejectionError(
                'sales_state_forbids', status=order_status_label(order.status)
            )
        if data.partner_id is None:
            raise ServiceRejectionError('sales_customer_required')
        if order.origin == 'link' or order.asked is not None:
            raise ServiceRejectionError('sales_link_order_cannot_move')
        partner = await core_api.partners.get_async(db, org_id, data.partner_id)
        if partner is None:
            raise EntityNotFoundError('partner')
        order.partner_id = data.partner_id
        if not data.keep_terms:
            terms = await customer_terms(db, org_id, data.partner_id)
            order.delivery_address = (
                terms.delivery_address if terms and terms.delivery_address else None
            ) or format_address(partner.address)
            order.payment_terms_days = terms.payment_terms_days if terms else None
    for field in (
        'fulfillment',
        'urgent',
        'promised_date',
        'customer_reference',
        'delivery_address',
        'payment_terms_days',
        'note',
        'external_invoice_number',
        'dispatch_location_id',
    ):
        if field in sent:
            setattr(order, field, getattr(data, field))
    if 'external_invoice_number' in sent:
        number = (data.external_invoice_number or '').strip()
        order.external_invoice_number = number or None
        if number:
            await settle_open_records(db, order, number)
    if 'valid_until' in sent and order.status == 'OFFER':
        order.valid_until = data.valid_until
    if ('currency' in sent or 'exchange_rate' in sent) and in_plan:
        currency, rate = await _settle_currency(
            db,
            org_id,
            data.currency if 'currency' in sent else order.currency,
            data.exchange_rate if 'exchange_rate' in sent else order.exchange_rate,
        )
        order.currency, order.exchange_rate = currency, rate
    touch(order)
    await db.flush()
    return order


def next_line_number(order: SalesOrder) -> int:
    return max((line.line_number for line in order.lines), default=0) + 1
