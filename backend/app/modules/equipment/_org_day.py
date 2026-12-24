"""The organization's day, pinned to the instant the column holds.

A form picks a day but the wire carries instants: the frontend's
``instantInsideDay`` sends noon of that day in the org's zone, and the service
that owns the record pins the *end* of it, because a deadline or an expected
return is the last day to do it and must not count as past during that day.
Readers render the value with ``formatDateInZone`` / ``useFormatOrgDay``, never
with the browser's zone.
"""

from __future__ import annotations

from datetime import UTC, datetime, tzinfo


def pin_org_day_end(value: datetime, tz: tzinfo) -> datetime:
    """The last microsecond of *value*'s day on *tz*, back in UTC.

    A naive value (a date-only wire value Pydantic parsed to midnight) is read
    as UTC.
    """
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return (
        value.astimezone(tz)
        .replace(hour=23, minute=59, second=59, microsecond=999999)
        .astimezone(UTC)
    )


def org_day(value: datetime, tz: tzinfo) -> str:
    """The day a pinned instant names on *tz*, as ``YYYY-MM-DD``.

    The journal stores this string: its reader would carry an end-of-day
    instant into the next day on a clock further east.
    """
    return value.astimezone(tz).date().isoformat()
