"""What an order's lines and payments say: its states and what is owed.

Nothing here is stored. Shipping progress is read from the lines' shipped quantities,
payment from the payment records; the two states are kept apart, and a partial shipment
never closes an order.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from app.core.money import quantise
from app.modules.warehouse.warehouse_api import warehouse_api

from .models import SalesOrder, SalesOrderLine

ZERO = Decimal('0')


def stock_lines(order: SalesOrder) -> list[SalesOrderLine]:
    """The lines that go through the warehouse; fees and services do not."""

    return [line for line in order.lines if line.is_stock]


def fully_shipped(line: SalesOrderLine) -> bool:
    return line.quantity_delivered >= line.quantity


def covered(line: SalesOrderLine) -> bool:
    """The whole quantity is accounted for by what shipped and what is held."""

    return line.quantity_delivered + line.quantity_reserved >= line.quantity


def shipping_state(order: SalesOrder, today: date) -> str:
    """``offer``, ``expired``, ``awaiting``, ``confirmed``, ``ready``,
    ``partly_shipped``, ``shipped``, ``closed_remainder`` or ``cancelled``."""

    if order.status == 'CANCELLED':
        return 'cancelled'
    if order.status == 'AWAITING':
        return 'awaiting'
    if order.status == 'OFFER':
        if order.valid_until is not None and order.valid_until < today:
            return 'expired'
        return 'offer'
    stock = stock_lines(order)
    complete = all(fully_shipped(line) for line in stock)
    if order.status == 'CLOSED':
        return 'shipped' if complete else 'closed_remainder'
    if stock and complete:
        return 'shipped'
    if any(line.quantity_delivered > ZERO for line in stock):
        return 'partly_shipped'
    if stock and all(covered(line) for line in stock):
        return 'ready'
    return 'confirmed'


def reserve_state(line: SalesOrderLine, reserved: Decimal | None = None) -> str | None:
    """``full``, ``partial`` or ``none`` for what still lacks a hold; ``None`` for a fee."""

    if not line.is_stock:
        return None
    quantity_reserved = line.quantity_reserved if reserved is None else reserved
    remaining = line.quantity - line.quantity_delivered
    if remaining <= ZERO:
        return 'none'
    if quantity_reserved >= remaining:
        return 'full'
    return 'partial' if quantity_reserved > ZERO else 'none'


def fulfillment_state(
    line: SalesOrderLine,
    *,
    reserved: Decimal | None = None,
    available: Decimal | None = None,
    sent_back: Decimal = ZERO,
) -> str | None:
    """What a stock line's quantities say: waiting, ready or handed over.

    ``available`` is what the planner finds on the shelf for the line's
    unreserved rest; ``sent_back`` is what a goods issue back in draft names.
    ``None`` for a fee or a service.
    """

    if not line.is_stock:
        return None
    quantity_reserved = line.quantity_reserved if reserved is None else reserved
    delivered = line.quantity_delivered
    free = available or ZERO
    if delivered >= line.quantity:
        return 'handed_over'
    if delivered > ZERO:
        return 'partly_handed_over'
    if quantity_reserved >= line.quantity:
        return 'ready'
    if quantity_reserved > ZERO:
        return 'partly_ready'
    if sent_back >= line.quantity:
        return 'sent_back'
    if free >= line.quantity:
        return 'available'
    if free > ZERO:
        return 'partly_available'
    return 'waiting'


def is_open(order: SalesOrder) -> bool:
    return order.status in {'CONFIRMED'}


def is_late(order: SalesOrder, today: date) -> bool:
    """Promised before today and not shipped in full."""

    return (
        order.status == 'CONFIRMED'
        and order.promised_date is not None
        and order.promised_date < today
        and shipping_state(order, today) != 'shipped'
    )


@dataclass(frozen=True)
class OrderMoney:
    total_net: Decimal
    total_tax: Decimal
    total_gross: Decimal
    paid: Decimal
    shipped_gross: Decimal
    owed_now: Decimal
    #: What the customer still pays on the whole order, whatever has shipped so far.
    left_to_pay: Decimal
    balance_to_return: Decimal
    payment_state: str
    due_on: date | None


def _sum(values: Iterable[Decimal | None]) -> Decimal:
    return quantise(sum((v for v in values if v is not None), ZERO))


def in_organization_currency(
    amount: Decimal, order: SalesOrder, currency: str | None
) -> Decimal | None:
    """An order's amount in the organization's *currency*, through the order's rate.

    ``None`` for an order in other money that carries no rate: it has no figure in
    the organization's.
    """

    if order.currency in (None, currency):
        return amount
    if order.exchange_rate is None:
        return None
    return quantise(amount * order.exchange_rate)


def line_totals(
    lines: Iterable[SalesOrderLine],
) -> tuple[Decimal, Decimal, Decimal]:
    """Net, tax and gross of the lines: what a basket and its order both total."""

    lines = list(lines)
    return (
        _sum(line.line_net for line in lines),
        _sum(line.line_tax for line in lines),
        _sum(line.line_gross for line in lines),
    )


def services_billed(order: SalesOrder) -> bool:
    """Non-stock lines are billed with the first shipment, or when the order closes."""

    if order.status == 'CLOSED':
        return True
    return any(line.quantity_delivered > ZERO for line in stock_lines(order))


def _record_lines(
    order: SalesOrder,
) -> dict[str, list[tuple[Decimal, Decimal | None, Decimal | None]]]:
    """Shipped goods by order line, oldest shipment first: quantity, price, tax."""

    goods: dict[str, list[tuple[Decimal, Decimal | None, Decimal | None]]] = {}
    for record in order.invoice_records:
        for line in record.data.get('lines', ()):
            if line.get('is_service'):
                continue
            quantity = line.get('quantity')
            if quantity is None:
                continue
            key = str(line.get('order_line_id'))
            price = line.get('unit_price_net')
            rate = line.get('tax_rate_percent')
            goods.setdefault(key, []).append(
                (
                    Decimal(str(quantity)),
                    Decimal(str(price)) if price is not None else None,
                    Decimal(str(rate)) if rate is not None else None,
                )
            )
    return goods


def shipped_value(order: SalesOrder) -> Decimal:
    """The gross value shipped, with the services once they are billed.

    Each shipment's invoice record carries what left on it, rounded as an invoice
    rounds a line: summing those keeps what is owed equal to what the customer was
    invoiced. Billed services follow the order's current lines, so a fee changed
    after it was billed is owed at its new value. Returned goods come off at the
    value of the shipments they came back from.
    """

    total = ZERO
    for record in order.invoice_records:
        for line in record.data.get('lines', ()):
            if line.get('is_service'):
                continue
            gross = line.get('gross')
            if gross is not None:
                total += Decimal(str(gross))
    if services_billed(order):
        total += _sum(line.line_gross for line in order.lines if not line.is_stock)
    return quantise(total - returned_value(order))


def returned_value(order: SalesOrder) -> Decimal:
    """The gross value of the goods that came back, rounded as shipped.

    Returned quantities come off the shipments' invoice lines latest first, and
    each shipment's share is valued the way its invoice line rounds.
    """

    shipments = _record_lines(order)
    total = ZERO
    for line in stock_lines(order):
        remaining = line.quantity_returned
        if remaining <= ZERO:
            continue
        for quantity, price, rate in reversed(shipments.get(str(line.id), [])):
            if remaining <= ZERO:
                break
            take = min(quantity, remaining)
            amounts = warehouse_api.line_amounts(
                take,
                price if price is not None else line.unit_price,
                rate if rate is not None else line.tax_rate,
            )
            total += amounts.gross or ZERO
            remaining -= take
        if remaining > ZERO and line.unit_price is not None:
            amounts = warehouse_api.line_amounts(
                remaining, line.unit_price, line.tax_rate
            )
            total += amounts.gross or ZERO
    return quantise(total)


def order_money(order: SalesOrder) -> OrderMoney:
    """Paid against the whole value, owed now against what shipped.

    What is left to pay is on the whole order: an advance on goods not yet handed over
    leaves the rest of their price. Once everything has shipped, or the order has ended,
    it is what is owed now.

    An advance before anything shipped is not an overpayment; only an order that is
    closed or cancelled with more paid than shipped shows a balance to return, and a
    refund is a negative payment. The payment term counts from the shipment. An
    ended order is settled against what was delivered, not its whole value.

    Returned goods are neither owed for nor paid towards: what was paid beyond the
    rest is a balance to return once nothing more is to ship.
    """

    total_net, total_tax, total_gross = line_totals(order.lines)
    paid = _sum(payment.amount for payment in order.payments)
    shipped_gross = shipped_value(order)
    owed = max(ZERO, shipped_gross - paid)
    over = max(ZERO, paid - shipped_gross)
    returned = returned_value(order)
    stock = stock_lines(order)
    all_shipped = bool(stock) and all(fully_shipped(line) for line in stock)
    ended = order.status in {'CLOSED', 'CANCELLED'} or (returned > ZERO and all_shipped)
    payable = shipped_gross if ended or all_shipped else total_gross - returned
    left_to_pay = max(ZERO, payable - paid)
    if paid <= ZERO:
        payment_state = 'unpaid'
    elif not left_to_pay and total_gross > ZERO:
        payment_state = 'paid'
    elif shipped_gross <= ZERO:
        payment_state = 'advance'
    else:
        payment_state = 'partly_paid'
    due_on = None
    if owed > ZERO and order.last_shipped_on is not None:
        due_on = order.last_shipped_on + timedelta(days=order.payment_terms_days or 0)
    return OrderMoney(
        total_net=total_net,
        total_tax=total_tax,
        total_gross=total_gross,
        paid=quantise(paid),
        shipped_gross=quantise(shipped_gross),
        owed_now=quantise(owed),
        left_to_pay=quantise(left_to_pay),
        balance_to_return=quantise(over if ended else ZERO),
        payment_state=payment_state,
        due_on=due_on,
    )
