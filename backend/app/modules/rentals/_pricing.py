"""What a booking costs: pure arithmetic over a price and a window.

A day runs to the same hour of the next day on the organization's clock, so it lasts 23
or 25 hours where that clock changes; an hour is an hour that passed. ``day`` is the
first day and ``extra_day`` each further one (the same as ``day`` where unset); a week is
7 days and a month 30. Days never cost more than the next full week or month, so the
cheapest way to cover the window wins.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, tzinfo
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

DAY = timedelta(days=1)
HOUR = timedelta(hours=1)
WEEK_DAYS = 7
MONTH_DAYS = 30
CENT = Decimal('0.01')

PeriodUnit = Literal['month', 'week', 'day', 'further_day', 'hour']

PRICE_FIELDS = ('hour', 'day', 'extra_day', 'week', 'month')
RULE_FIELDS = (*PRICE_FIELDS, 'deposit_amount', 'deposit_percent', 'late_fee')


def money(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class Prices:
    """One line's prices, as the booking keeps them."""

    hour: Decimal | None = None
    day: Decimal | None = None
    extra_day: Decimal | None = None
    week: Decimal | None = None
    month: Decimal | None = None
    deposit_amount: Decimal | None = None
    deposit_percent: Decimal | None = None
    late_fee: Decimal | None = None

    @classmethod
    def from_stored(cls, stored: dict[str, str | None]) -> Prices:
        return cls(
            **{
                name: None if stored.get(name) is None else Decimal(str(stored[name]))
                for name in RULE_FIELDS
            }
        )

    def stored(self) -> dict[str, str | None]:
        return {
            name: None if (value := getattr(self, name)) is None else str(value)
            for name in RULE_FIELDS
        }


@dataclass(frozen=True)
class Counted:
    """How a window was counted: ``1 week + 3 days``, ``1 day + 2 further``."""

    months: int = 0
    weeks: int = 0
    days: int = 0
    hours: int = 0
    #: The days after the first are priced differently from it.
    further: bool = False


@dataclass(frozen=True)
class Quote:
    """One unit's price for a window; ``amount`` is ``None`` with no rental price."""

    amount: Decimal | None
    counted: Counted


def started(window: timedelta, unit: timedelta) -> int:
    """How many units of time the window has started."""
    return max(0, math.ceil(window / unit))


def days_of(starts_at: datetime, ends_at: datetime, tz: tzinfo) -> int:
    """The started days of a window on the clock of *tz*, one at the least."""
    start, end = (at.astimezone(tz).replace(tzinfo=None) for at in (starts_at, ends_at))
    return max(1, started(end - start, DAY))


def _periods(period: Decimal | None, length: int, days: int) -> range:
    return range(math.ceil(days / length) + 1) if period is not None else range(1)


def _by_days(prices: Prices, days: int) -> Quote:
    further = prices.extra_day if prices.extra_day is not None else prices.day
    options: list[tuple[Decimal, int, int, Quote]] = []
    if prices.day is not None and further is not None:
        amount = prices.day + (days - 1) * further
        counted = Counted(days=days, further=further != prices.day)
        options.append((amount, days, 0, Quote(amount, counted)))
    for months in _periods(prices.month, MONTH_DAYS, days):
        left = max(0, days - months * MONTH_DAYS)
        for weeks in _periods(prices.week, WEEK_DAYS, left):
            covered = months * MONTH_DAYS + weeks * WEEK_DAYS
            rest = max(0, days - covered)
            if not covered or (rest and further is None):
                continue
            amount = Decimal(0)
            if months and prices.month is not None:
                amount += months * prices.month
            if weeks and prices.week is not None:
                amount += weeks * prices.week
            if rest and further is not None:
                amount += rest * further
            quote = Quote(amount, Counted(months=months, weeks=weeks, days=rest))
            # At one price the fuller periods read better, then the smaller overshoot.
            options.append((amount, max(days, covered), -covered, quote))
    if not options:
        return Quote(None, Counted(days=days))
    return min(options, key=lambda option: option[:3])[3]


def quote(prices: Prices, starts_at: datetime, ends_at: datetime, tz: tzinfo) -> Quote:
    """One unit's price for the window."""
    days = days_of(starts_at, ends_at, tz)
    best = _by_days(prices, days)
    if prices.hour is not None and (days == 1 or best.amount is None):
        # Between two times of one zone Python subtracts what the clock reads.
        passed = ends_at.astimezone(UTC) - starts_at.astimezone(UTC)
        hours = max(1, started(passed, HOUR))
        amount = hours * prices.hour
        if best.amount is None or amount < best.amount:
            best = Quote(amount, Counted(hours=hours))
    if best.amount is None:
        return best
    return Quote(money(best.amount), best.counted)


@dataclass(frozen=True)
class Period:
    """``count`` equal stretches of a window, and what one of them costs."""

    unit: PeriodUnit
    count: int
    price: Decimal


def periods(prices: Prices, quoted: Quote) -> list[Period]:
    """One unit's price as the stretches of time it is made of, in their order."""
    if quoted.amount is None:
        return []
    counted = quoted.counted
    further = prices.extra_day if prices.extra_day is not None else prices.day
    # Every day after a full week or month is a further one; without them the first
    # day has its own price.
    first = 1 if counted.further else counted.days
    if counted.months or counted.weeks:
        first = 0
    parts: list[tuple[PeriodUnit, int, Decimal | None]] = [
        ('month', counted.months, prices.month),
        ('week', counted.weeks, prices.week),
        ('day', first, prices.day),
        ('further_day', counted.days - first, further),
        ('hour', counted.hours, prices.hour),
    ]
    return [
        Period(unit, count, price)
        for unit, count, price in parts
        if count and price is not None
    ]


@dataclass(frozen=True)
class DepositLine:
    """What the deposit is worked out from, for one line."""

    prices: Prices
    quantity: int
    amount: Decimal


def deposit(lines: list[DepositLine], total: Decimal) -> Decimal:
    """The deposit a booking asks for.

    A fixed amount counts per unit. A percentage is of the booking: a line's share of
    *total*, which is the price set by hand where there is one.
    """
    computed = sum((line.amount for line in lines), Decimal(0))
    result = Decimal(0)
    for line in lines:
        if line.prices.deposit_amount is not None:
            result += line.prices.deposit_amount * line.quantity
        elif line.prices.deposit_percent is not None:
            share = line.amount / computed if computed else Decimal(1) / len(lines)
            result += total * share * line.prices.deposit_percent / 100
    return money(result)


def late_days(ends_at: datetime, back_at: datetime, tz: tzinfo) -> int:
    """Started days past the end; nothing for a unit back in time."""
    return days_of(ends_at, back_at, tz) if back_at > ends_at else 0
