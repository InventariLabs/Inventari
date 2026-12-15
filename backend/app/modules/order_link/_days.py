"""The earliest day a customer may want the goods, on the organization's clock."""

from __future__ import annotations

from collections.abc import Collection
from datetime import date, datetime, timedelta

#: ``date.weekday()`` numbers, Monday first.
EVERY_DAY = (0, 1, 2, 3, 4, 5, 6)


def earliest_day(
    now: datetime,
    *,
    lead_days: int,
    cutoff_hour: int | None,
    delivery_days: Collection[int],
) -> date:
    """The first delivery day the lead time allows.

    *now* is the organization's own time. From *cutoff_hour* on, an order counts
    as the next day's.
    """

    day = now.date() + timedelta(days=lead_days)
    if cutoff_hour is not None and now.hour >= cutoff_hour:
        day += timedelta(days=1)
    while not delivers_on(day, delivery_days):
        day += timedelta(days=1)
    return day


def delivers_on(day: date, delivery_days: Collection[int]) -> bool:
    return day.weekday() in (delivery_days or EVERY_DAY)
