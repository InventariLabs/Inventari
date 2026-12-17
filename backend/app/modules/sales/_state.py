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


def shipping_state(order: SalesOrder, today: date) -> str:
    """``offer``, ``expired``, ``awaiting``, ``confirmed``, ``partly_shipped``,
    ``shipped``, ``closed_remainder`` or ``cancelled``."""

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
    return 'confirmed'


def reserve_state(line: SalesOrderLine, reserved: Decimal | None = None) -> str | None:
    """``full``, ``partial`` or ``none`` for a stock line; ``None`` for a fee."""

    if not line.is_stock:
        return None
    quantity_reserved = line.quantity_reserved if reserved is None else reserved
    held = quantity_reserved + line.quantity_delivered
    if held >= line.quantity:
        return 'full'
    return 'partial' if held > ZERO else 'none'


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


def shipped_value(order: SalesOrder) -> Decimal:
    """The gross value shipped, with the services once they are billed.

    Read from the order's own lines at their own prices, never from the WZ, whose
    total lacks the services.
    """

    total = ZERO
    for line in stock_lines(order):
        if line.quantity_shipped > ZERO and line.unit_price is not None:
            amounts = warehouse_api.line_amounts(
                line.quantity_shipped, line.unit_price, line.tax_rate
            )
            total += amounts.gross or ZERO
    if services_billed(order):
        total += _sum(line.line_gross for line in order.lines if not line.is_stock)
    return quantise(total)


def returned_value(order: SalesOrder) -> Decimal:
    """The gross value of the goods that came back."""

    total = ZERO
    for line in stock_lines(order):
        if line.quantity_returned > ZERO and line.unit_price is not None:
            amounts = warehouse_api.line_amounts(
                line.quantity_returned, line.unit_price, line.tax_rate
            )
            total += amounts.gross or ZERO
    return quantise(total)


def order_money(order: SalesOrder) -> OrderMoney:
    """Paid against the whole value, owed now against what shipped.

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
    ended = order.status in {'CLOSED', 'CANCELLED'} or (
        returned > ZERO and all(fully_shipped(line) for line in stock)
    )
    payable = shipped_gross if ended else total_gross - returned
    if paid <= ZERO:
        payment_state = 'unpaid'
    elif paid >= payable and total_gross > ZERO:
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
        balance_to_return=quantise(over if ended else ZERO),
        payment_state=payment_state,
        due_on=due_on,
    )
