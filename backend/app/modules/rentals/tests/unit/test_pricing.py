"""Prices of a window: started days, further days, and the week and month caps."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest

from app.modules.rentals._pricing import (
    Counted,
    DepositLine,
    Prices,
    deposit,
    late_days,
    periods,
    quote,
)

# Only the distances from it count; a past date never expires.
START = datetime(2024, 1, 8, 9, tzinfo=UTC)
HEATER = Prices(day=Decimal(45), extra_day=Decimal(30), week=Decimal(190))


def _quote(prices: Prices, **window: float):
    return quote(prices, START, START + timedelta(**window))


def test_a_started_day_counts_whole_and_further_days_have_their_price():
    result = _quote(HEATER, days=2, minutes=1)

    assert result.amount == Decimal(105)
    assert result.counted == Counted(days=3, further=True)


def test_days_never_cost_more_than_the_next_full_week():
    result = _quote(HEATER, days=6)

    assert result.amount == Decimal(190)
    assert result.counted == Counted(weeks=1)


def test_the_days_after_a_week_are_further_days():
    result = _quote(HEATER, days=10)

    assert result.amount == Decimal(280)
    assert result.counted == Counted(weeks=1, days=3)


def test_weeks_never_cost_more_than_the_month():
    prices = Prices(day=Decimal(10), week=Decimal(50), month=Decimal(120))

    result = _quote(prices, days=20)

    assert result.amount == Decimal(120)
    assert result.counted == Counted(months=1)


def test_without_a_day_price_a_window_rounds_up_to_whole_weeks():
    result = _quote(Prices(week=Decimal(100)), days=8)

    assert result.amount == Decimal(200)


def test_hours_are_counted_within_a_day_and_never_cost_more_than_it():
    prices = Prices(hour=Decimal(10), day=Decimal(50))

    assert _quote(prices, hours=2, minutes=5).amount == Decimal(30)
    assert _quote(prices, hours=8).amount == Decimal(50)
    assert _quote(prices, hours=25).amount == Decimal(100)


def _periods(prices: Prices, **window: float):
    quoted = _quote(prices, **window)
    return [(p.unit, p.count, p.price) for p in periods(prices, quoted)]


def test_a_price_is_drawn_as_the_periods_it_is_made_of():
    assert _periods(HEATER, days=10) == [
        ('week', 1, Decimal(190)),
        ('further_day', 3, Decimal(30)),
    ]
    assert _periods(HEATER, days=3) == [
        ('day', 1, Decimal(45)),
        ('further_day', 2, Decimal(30)),
    ]
    assert _periods(Prices(day=Decimal(20)), days=3) == [('day', 3, Decimal(20))]
    assert _periods(Prices(hour=Decimal(7)), hours=2) == [('hour', 2, Decimal(7))]
    assert _periods(Prices(late_fee=Decimal(5)), days=2) == []


@pytest.mark.parametrize(
    'prices',
    [
        HEATER,
        Prices(day=Decimal(20)),
        Prices(week=Decimal('99.99')),
        Prices(day=Decimal(20), week=Decimal(90), month=Decimal(250)),
        Prices(hour=Decimal('6.50'), day=Decimal(45), extra_day=Decimal(30)),
        Prices(day=Decimal(45), extra_day=Decimal(60), month=Decimal(700)),
    ],
)
def test_the_periods_add_up_to_the_price(prices: Prices):
    for hours in range(1, 24 * 70, 7):
        quoted = _quote(prices, hours=hours)

        assert (
            sum(p.count * p.price for p in periods(prices, quoted)) == quoted.amount
        ), hours


def test_no_rental_price_gives_no_amount():
    assert _quote(Prices(late_fee=Decimal(5)), days=2).amount is None


def test_a_fixed_deposit_counts_per_unit_and_a_percentage_follows_the_total():
    fixed = DepositLine(Prices(deposit_amount=Decimal(100)), 2, Decimal(600))
    percent = DepositLine(Prices(deposit_percent=Decimal(30)), 1, Decimal(400))

    assert deposit([fixed, percent], Decimal(1000)) == Decimal(320)
    # A price set by hand moves the percentage with it, and not the fixed part.
    assert deposit([fixed, percent], Decimal(500)) == Decimal(260)


def test_a_unit_is_late_by_every_started_day():
    end = START

    assert late_days(end, end - timedelta(hours=1)) == 0
    assert late_days(end, end + timedelta(minutes=1)) == 1
    assert late_days(end, end + timedelta(days=2, hours=6)) == 3
