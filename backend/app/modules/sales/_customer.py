"""An order from the customer's side: what they may order, send and read back.

Everything here answers for one customer of one organization and returns shapes made
for that customer to read. Prices come from the same book and the same line builder as
any order's, so a basket, the order made of it and its confirmation agree to the cent.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import acquire_advisory_lock
from app.core.module_sdk import (
    ConflictRejectionError,
    EntityNotFoundError,
    ServiceRejectionError,
)
from app.core.public_api import core_api
from app.modules.warehouse.warehouse_api import warehouse_api

from ._documents import order_pdf
from ._orders import (
    build_line,
    create_order,
    customer_terms,
    format_address,
    load_order,
    refuse_unless,
)
from ._pricing import (
    PriceBook,
    ResolvedPrice,
    customer_currency,
    customer_order_currency,
    discounted_unit_price,
    price_book,
)
from ._promises import first_days
from ._reserve import dispatch_place, dispatch_shelves
from ._state import line_totals, order_money, shipping_state
from .models import SalesOrder
from .schemas import (
    Asked,
    AskedOrderLine,
    Basket,
    BasketLine,
    CustomerLastLine,
    CustomerOffer,
    CustomerOrder,
    CustomerOrderLine,
    CustomerOrderState,
    CustomerPackingList,
    HistoryKind,
    OfferBreak,
    OfferProduct,
    OrderCreate,
    OrderHistoryEntry,
    OrderLineInput,
    SameOrder,
)

ZERO = Decimal('0')
ONE = Decimal('1')
#: How many earlier orders are compared when looking for the same order sent twice.
_SAME_ORDER_READ = 20


async def _require_partner(db: AsyncSession, org_id: UUID, partner_id: UUID) -> None:
    if await core_api.partners.get_async(db, org_id, partner_id) is None:
        raise EntityNotFoundError('partner')


def _ordered(lines: Sequence[OrderLineInput]) -> list[OrderLineInput]:
    """A customer names a product and a quantity, never a price, a name or a rate."""

    if not lines:
        raise ServiceRejectionError('sales_lines_required')
    ordered = []
    for line in lines:
        if line.product_template_id is None:
            raise ServiceRejectionError('sales_stock_line_needs_product')
        ordered.append(
            OrderLineInput(
                product_template_id=line.product_template_id, quantity=line.quantity
            )
        )
    return ordered


async def _free_stock(
    db: AsyncSession, org_id: UUID, partner_id: UUID, product_ids: list[UUID]
) -> dict[UUID, Decimal]:
    """Own stock no document holds, on the shelves a confirmation reserves from.

    With no dispatch place set, it reads every shelf the way a supply read does
    rather than reporting nothing.
    """

    place = await dispatch_place(db, org_id, None)
    if not product_ids:
        return {}
    free: dict[UUID, Decimal] = {}
    shelves = await dispatch_shelves(db, org_id, place, partner_id)
    for quant in await core_api.stock.list_quants_async(
        db,
        org_id,
        product_template_ids=product_ids,
        storage_location_ids=shelves,
        drawable_only=True,
    ):
        if quant.owner_id is None:
            product = quant.product_template_id
            free[product] = free.get(product, ZERO) + quant.available_quantity
    return free


def _tiers(
    book: PriceBook, product_id: UUID
) -> tuple[Decimal, ResolvedPrice, list[tuple[Decimal, Decimal]]] | None:
    """The quantity the price starts at, that price and the breaks above it."""

    rows = book.price_list.rows if book.price_list is not None else []
    steps = sorted(
        {row.min_quantity for row in rows if row.product_template_id == product_id}
    )
    start = ONE
    first = book.resolve(product_id, start)
    if first is None and steps:
        start = steps[0]
        first = book.resolve(product_id, start)
    if first is None:
        return None
    breaks: list[tuple[Decimal, Decimal]] = []
    last = first.price
    for step in steps:
        resolved = book.resolve(product_id, step) if step > start else None
        if resolved is not None and resolved.price != last:
            breaks.append((step, resolved.price))
            last = resolved.price
    return start, first, breaks


def _cents(price: Decimal) -> Decimal:
    """The price a line of the order carries."""

    return discounted_unit_price(price, ZERO)


def _gross_price(net: Decimal | None, rate: Decimal | None) -> Decimal:
    """The gross unit price for a net price at a tax rate."""

    amounts = warehouse_api.line_amounts(ONE, net, rate)
    return amounts.gross if amounts.gross is not None else (net or ZERO)


async def customer_offer(
    db: AsyncSession, org_id: UUID, partner_id: UUID
) -> CustomerOffer:
    """Every product with a price for this customer, and what of it is free."""

    partner = await core_api.partners.get_async(db, org_id, partner_id)
    if partner is None:
        raise EntityNotFoundError('partner')
    terms = await customer_terms(db, org_id, partner_id)
    currency = await customer_currency(db, org_id, partner_id)
    book = await price_book(db, org_id, partner_id=partner_id, currency=currency)
    ids = list(book.products())
    products = await core_api.product_templates.get_many_async(db, org_id, ids)
    priced = {pid: tiers for pid in products if (tiers := _tiers(book, pid))}
    units = await core_api.product_templates.names_and_units_async(
        db, org_id, list(priced)
    )
    free = await _free_stock(db, org_id, partner_id, list(priced))
    probes = [SimpleNamespace(product_template_id=p, tax_rate=None) for p in priced]
    await warehouse_api.fill_line_tax_rates_async(db, org_id, probes)
    rates = {probe.product_template_id: probe.tax_rate for probe in probes}

    offer = [
        OfferProduct(
            product_template_id=pid,
            name=products[pid].name,
            uom_id=products[pid].uom_id,
            unit=units.get(pid, ('', None))[1],
            net_price=_cents(first.price),
            gross_price=_gross_price(_cents(first.price), rate),
            min_quantity=start if start > ONE else None,
            breaks=[
                OfferBreak(
                    min_quantity=step,
                    net_price=_cents(price),
                    gross_price=_gross_price(_cents(price), rate),
                )
                for step, price in breaks
            ],
            tax_rate=rate,
            free_quantity=max(free.get(pid, ZERO), ZERO),
        )
        for pid, (start, first, breaks) in priced.items()
        for rate in (rates.get(pid),)
    ]
    days = await first_days(
        db,
        org_id,
        {
            product.product_template_id: product.min_quantity or ZERO
            for product in offer
            if product.free_quantity <= ZERO
        },
    )
    for product in offer:
        product.available_from = days.get(product.product_template_id)
    offer.sort(key=lambda product: (product.name.casefold(), product.name))
    return CustomerOffer(
        currency=currency,
        delivery_address=(terms.delivery_address if terms else None)
        or format_address(partner.address),
        products=offer,
    )


async def price_basket(
    db: AsyncSession, org_id: UUID, partner_id: UUID, lines: Sequence[OrderLineInput]
) -> Basket:
    """The lines priced by the order's own line builder; nothing is written."""

    await _require_partner(db, org_id, partner_id)
    currency = await customer_currency(db, org_id, partner_id)
    # Never added to the session: it only says whose prices, in which currency.
    draft = SalesOrder(organization_id=org_id, partner_id=partner_id, currency=currency)
    built = [
        await build_line(db, org_id, draft, line, number)
        for number, line in enumerate(_ordered(lines), start=1)
    ]
    net, tax, gross = line_totals(built)
    return Basket(
        currency=currency,
        lines=[
            BasketLine(
                product_template_id=line.product_template_id,
                name=line.name,
                quantity=line.quantity,
                unit_price=line.unit_price,
                tax_rate=line.tax_rate,
                net=line.line_net,
                tax=line.line_tax,
                gross=line.line_gross,
            )
            for line in built
        ],
        total_net=net,
        total_tax=tax,
        total_gross=gross,
    )


async def submit_order(
    db: AsyncSession,
    org_id: UUID,
    *,
    partner_id: UUID,
    lines: Sequence[OrderLineInput],
    origin: str,
    wanted_date: date | None,
    customer_reference: str | None,
    note: str | None,
    key: str | None,
    language: str | None = None,
) -> SalesOrder:
    """Write the customer's waiting order, once per key, with what was asked."""

    if key is not None:
        # A second send of the same key waits for the first and finds its order.
        await acquire_advisory_lock(db, f'sales-submit:{org_id}:{partner_id}:{key}')
        written = await db.scalar(
            select(SalesOrder).where(
                SalesOrder.organization_id == org_id,
                SalesOrder.partner_id == partner_id,
                SalesOrder.submit_key == key,
            )
        )
        if written is not None:
            if not _same_request(
                written,
                lines=lines,
                wanted_date=wanted_date,
                customer_reference=customer_reference,
                note=note,
            ):
                raise ConflictRejectionError('sales_order_key_changed')
            return written
    ordered = _ordered(lines)
    currency = await customer_order_currency(db, org_id, partner_id)
    order = await create_order(
        db,
        org_id,
        None,
        OrderCreate(
            partner_id=partner_id,
            lines=ordered,
            promised_date=wanted_date,
            customer_reference=customer_reference,
            note=note,
            currency=currency,
        ),
        origin=origin,
        awaiting=True,
    )
    order.submit_key = key
    asked = await _asked_of(db, org_id, order, language=language)
    payload = asked.model_dump(mode='json')
    if language:
        payload['language'] = language
    order.asked = payload
    await db.flush()
    return order


async def _asked_of(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    *,
    language: str | None = None,
) -> Asked:
    # Every line of a submitted order names a product (``_ordered``).
    sent = [
        (line, line.product_template_id)
        for line in order.lines
        if line.product_template_id is not None
    ]
    units = await core_api.product_templates.names_and_units_async(
        db, org_id, [product_id for _, product_id in sent]
    )
    book = await price_book(
        db, org_id, partner_id=order.partner_id, currency=order.currency
    )
    lines = []
    for line, product_id in sent:
        resolved = book.resolve(product_id, line.quantity)
        start = resolved.from_quantity if resolved else None
        lines.append(
            AskedOrderLine(
                line_id=line.id,
                product_template_id=product_id,
                name=line.name,
                quantity=line.quantity,
                unit=units.get(product_id, ('', None))[1],
                price_from_quantity=start if start and start > ONE else None,
            )
        )
    return Asked(
        wanted_date=order.promised_date,
        customer_reference=order.customer_reference,
        note=order.note,
        total_gross=line_totals(order.lines)[2],
        lines=lines,
        language=language,
    )


def asked_of(order: SalesOrder) -> Asked | None:
    return Asked.model_validate(order.asked) if order.asked else None


def _line_key(
    lines: Iterable[tuple[UUID | None, Decimal]],
) -> list[tuple[str, Decimal]]:
    return sorted((str(product_id), quantity) for product_id, quantity in lines)


def _same_request(
    order: SalesOrder,
    *,
    lines: Sequence[OrderLineInput],
    wanted_date: date | None,
    customer_reference: str | None,
    note: str | None,
) -> bool:
    """Whether the order was written from exactly this request."""

    asked = asked_of(order)
    if asked is None:
        return False
    return (
        asked.wanted_date == wanted_date
        and asked.customer_reference == customer_reference
        and asked.note == note
        and _line_key((line.product_template_id, line.quantity) for line in asked.lines)
        == _line_key((line.product_template_id, line.quantity) for line in lines)
    )


async def submitted_request(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    *,
    partner_id: UUID | None = None,
) -> Asked | None:
    """What the customer sent with the order, or nothing when it is not theirs."""

    conditions = [
        SalesOrder.organization_id == org_id,
        SalesOrder.id == order_id,
    ]
    if partner_id is not None:
        conditions.append(SalesOrder.partner_id == partner_id)
    order = await db.scalar(select(SalesOrder).where(*conditions))
    return asked_of(order) if order is not None else None


async def same_as(
    db: AsyncSession, org_id: UUID, order: SalesOrder
) -> SameOrder | None:
    """An earlier order of this customer that asks for the same, on the same day."""

    asked = asked_of(order)
    if asked is None or order.status != 'AWAITING':
        return None

    def what(sent: Asked) -> tuple[object, list[tuple[UUID, Decimal]]]:
        return sent.wanted_date, sorted(
            (line.product_template_id, line.quantity) for line in sent.lines
        )

    earlier = await db.scalars(
        select(SalesOrder)
        .where(
            SalesOrder.organization_id == org_id,
            SalesOrder.partner_id == order.partner_id,
            SalesOrder.status.in_(['AWAITING', 'CONFIRMED']),
            SalesOrder.asked.is_not(None),
            SalesOrder.created_at < order.created_at,
        )
        .order_by(SalesOrder.created_at.desc())
        .limit(_SAME_ORDER_READ)
    )
    for other in earlier:
        sent = asked_of(other)
        if sent is not None and what(sent) == what(asked):
            return SameOrder(
                order_id=other.id, number=other.number, created_at=other.created_at
            )
    return None


def customer_state(order: SalesOrder, today: date) -> CustomerOrderState:
    if order.status == 'AWAITING':
        return 'waiting'
    if order.status == 'CANCELLED':
        if order.ended_by == 'customer':
            return 'withdrawn'
        return 'refused' if order.confirmed_at is None else 'cancelled'
    state = shipping_state(order, today)
    if state == 'closed_remainder':
        return 'closed'
    if state == 'shipped':
        return 'shipped'
    return 'partly_shipped' if state == 'partly_shipped' else 'confirmed'


def _expected_on(order: SalesOrder, line_id: UUID, today: date) -> date | None:
    """When the last goods promised to the line are due; none if not known, or gone by."""

    days = [
        promise.expected_date or date.min
        for promise in order.promises
        if promise.line_id == line_id and promise.status == 'open'
    ]
    return max(days) if days and min(days) >= today else None


def _customer_lines(
    order: SalesOrder, asked: Asked | None, today: date
) -> list[CustomerOrderLine]:
    sent = {line.line_id: line for line in asked.lines} if asked else {}
    lines = []
    for line in order.lines:
        was = sent.pop(line.id, None)
        lines.append(
            CustomerOrderLine(
                product_template_id=line.product_template_id,
                name=line.name,
                quantity=line.quantity,
                asked_quantity=was.quantity if was else None,
                unit_price=line.unit_price,
                line_gross=line.line_gross,
                expected_on=_expected_on(order, line.id, today),
            )
        )
    lines += [
        CustomerOrderLine(
            product_template_id=was.product_template_id,
            name=was.name,
            quantity=ZERO,
            asked_quantity=was.quantity,
            unit_price=None,
            line_gross=None,
        )
        for was in sent.values()
    ]
    return lines


def _customer_order(
    order: SalesOrder, today: date, packing_lists: list[CustomerPackingList]
) -> CustomerOrder:
    asked = asked_of(order)
    state = customer_state(order, today)
    # A reason is written for the customer only where the customer sent the order.
    told = asked is not None and state in ('refused', 'withdrawn')
    money = order_money(order)
    return CustomerOrder(
        id=order.id,
        number=order.number,
        state=state,
        sent_at=order.created_at,
        currency=order.currency,
        total_gross=money.total_gross,
        asked_total_gross=asked.total_gross if asked else None,
        wanted_date=asked.wanted_date if asked else None,
        promised_date=order.promised_date,
        confirmed_at=order.confirmed_at,
        ended_at=order.ended_at,
        shipped_on=order.last_shipped_on,
        payment_state=money.payment_state,
        paid=money.paid,
        owed_now=money.owed_now,
        balance_to_return=money.balance_to_return,
        due_on=money.due_on,
        overpaid=money.overpaid,
        customer_reference=order.customer_reference,
        note=asked.note if asked else None,
        reason=order.ended_reason if told else None,
        lines=_customer_lines(order, asked, today),
        packing_lists=packing_lists,
    )


async def partner_orders(
    db: AsyncSession, org_id: UUID, partner_id: UUID, *, limit: int
) -> list[CustomerOrder]:
    """The customer's orders, newest first; no offer, and none dropped as an offer."""

    orders = (
        await db.scalars(
            select(SalesOrder)
            .where(
                SalesOrder.organization_id == org_id,
                SalesOrder.partner_id == partner_id,
                SalesOrder.status != 'OFFER',
                or_(
                    SalesOrder.status != 'CANCELLED',
                    SalesOrder.confirmed_at.is_not(None),
                    SalesOrder.asked.is_not(None),
                ),
            )
            .order_by(SalesOrder.created_at.desc())
            .limit(limit)
        )
    ).all()
    today = await core_api.organizations.today_async(db, org_id)
    packed = await _packing_lists(db, org_id, orders)
    return [_customer_order(order, today, packed[order.id]) for order in orders]


async def _packing_lists(
    db: AsyncSession, org_id: UUID, orders: Sequence[SalesOrder]
) -> dict[UUID, list[CustomerPackingList]]:
    """Each order's shipments that left in packages; one still packed is not final."""

    shipments = await warehouse_api.packed_shipments_async(
        db, org_id, [link.document_id for order in orders for link in order.documents]
    )
    return {
        order.id: [
            CustomerPackingList(
                document_id=link.document_id, number=shipments[link.document_id]
            )
            for link in order.documents
            if link.document_id in shipments
        ]
        for order in orders
    }


async def _own_order(
    db: AsyncSession, org_id: UUID, partner_id: UUID, order_id: UUID
) -> SalesOrder:
    order = await load_order(db, org_id, order_id)
    if order.partner_id != partner_id:
        raise EntityNotFoundError('sales_order')
    return order


async def confirmation_pdf(
    db: AsyncSession, org_id: UUID, partner_id: UUID, order_id: UUID, lang: str
) -> bytes:
    """The confirmation of the customer's own order, once the seller confirmed it."""

    order = await _own_order(db, org_id, partner_id, order_id)
    refuse_unless(order, 'CONFIRMED', 'CLOSED')
    return await order_pdf(db, org_id, order, lang, for_customer=True)


async def packing_list_pdf(
    db: AsyncSession,
    org_id: UUID,
    partner_id: UUID,
    order_id: UUID,
    document_id: UUID,
    lang: str,
) -> bytes:
    """The packing list of one shipment of the customer's own order."""

    order = await _own_order(db, org_id, partner_id, order_id)
    listed = (await _packing_lists(db, org_id, [order]))[order.id]
    if document_id not in {packed.document_id for packed in listed}:
        raise EntityNotFoundError('document')
    return await warehouse_api.packing_slip_pdf_async(db, org_id, document_id, lang)


async def last_confirmed_lines(
    db: AsyncSession, org_id: UUID, partner_id: UUID
) -> list[CustomerLastLine]:
    """The goods of the customer's latest confirmed order that still stands."""

    order = await db.scalar(
        select(SalesOrder)
        .where(
            SalesOrder.organization_id == org_id,
            SalesOrder.partner_id == partner_id,
            SalesOrder.status.in_(['CONFIRMED', 'CLOSED']),
        )
        .order_by(SalesOrder.confirmed_at.desc())
        .limit(1)
    )
    if order is None:
        return []
    # The seller's own note stays out of the customer's page, as in the order list.
    asked = asked_of(order)
    note = asked.note if asked is not None else None
    day = order.promised_date or (asked.wanted_date if asked is not None else None)
    return [
        CustomerLastLine(
            order_number=order.number,
            day=day,
            note=note,
            product_template_id=line.product_template_id,
            name=line.name,
            quantity=line.quantity,
        )
        for line in order.lines
        if line.is_stock and line.product_template_id is not None
    ]


async def add_history(
    db: AsyncSession,
    org_id: UUID,
    order_id: UUID,
    *,
    kind: HistoryKind,
    email: str | None,
    names: Sequence[str],
) -> None:
    """Append to the order's history, under the order's lock.

    The order's version stays: what is told about an order does not make the
    seller's open copy of it stale.
    """

    order = await load_order(db, org_id, order_id, for_update=True)
    entry = OrderHistoryEntry(
        at=datetime.now(UTC), kind=kind, email=email, names=list(names)
    )
    order.history = [*(order.history or []), entry.model_dump(mode='json')]
    await db.flush()
