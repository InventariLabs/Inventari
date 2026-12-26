"""Canonical date parsing and display formatting.

Machine-read artifacts (audit rows, label keys, exports, imports, API fields,
reference numbers such as ``EQ-20260918-A0A94455``) keep the canonical
``DATE_FORMAT`` whatever the reader's language, so systems can compare them.

A document a person reads (equipment protocols) or a refusal shown verbatim
writes the date the reader's way, with :func:`format_date_for` and
:func:`format_datetime_for`.

Deliberately out: ISO-8601 durations (only recipe scrapers) and spreadsheet
cell parsing (only item import).
"""

from __future__ import annotations

from contextvars import ContextVar
from datetime import UTC, date, datetime

#: What an empty date looks like on a printed document.
MISSING = '—'

#: The canonical wire spelling of a date.
DATE_FORMAT = '%Y-%m-%d'

#: Numeric patterns, since strftime's ``%b`` is always English; English itself
#: is spelled out (``_english_date``) because 04/11 is ambiguous. Matches the
#: frontend's ``Intl.DateTimeFormat``.
LANGUAGE_DATE_FORMATS: dict[str, str] = {
    'pl': '%d.%m.%Y',
    'de': '%d.%m.%Y',
    'fr': '%d/%m/%Y',
    'es': '%d/%m/%Y',
    'pt': '%d/%m/%Y',
}

_ENGLISH_MONTHS = (
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
)


#: The acting organization's country, set where the request's user is resolved;
#: used when a date is given no *country* of its own.
_request_country: ContextVar[str | None] = ContextVar('request_country', default=None)


def utc_now() -> datetime:
    """The current moment, timezone-aware in UTC; for column defaults
    (``default=utc_now``) and record stamps.
    """
    return datetime.now(UTC)


def set_request_country(country: str | None) -> None:
    """Record the acting organization's ISO country for this request."""
    _request_country.set(country)


def _english_date(value: date, country: str | None) -> str:
    """``Nov 4, 2026`` for the US, ``4 Nov 2026`` anywhere else (or when unknown)."""
    month = _ENGLISH_MONTHS[value.month - 1]
    if country and country.strip().upper() != 'US':
        return f'{value.day} {month} {value.year}'
    return f'{month} {value.day}, {value.year}'


def _render(lang: str, value: date | datetime, country: str | None, time: str) -> str:
    code = lang[:2].lower()
    pattern = LANGUAGE_DATE_FORMATS.get(code)
    if pattern is None:
        return _english_date(value, country or _request_country.get()) + (
            value.strftime(f', {time}') if time else ''
        )
    return value.strftime(f'{pattern} {time}'.strip())


def format_date_for(
    lang: str,
    value: date | datetime | None,
    *,
    missing: str = MISSING,
    country: str | None = None,
) -> str:
    """Render a date the way *lang* writes it (``pl``: ``18.09.2026``).

    *country*, the organization's ISO code, defaults to the request's: English
    spells the month, day-first unless the US or unknown, as the interface does.
    """
    if value is None:
        return missing
    return _render(lang, value, country, '')


def format_datetime_for(
    lang: str,
    value: datetime | None,
    *,
    missing: str = MISSING,
    country: str | None = None,
) -> str:
    """Render a timestamp the way *lang* writes it, for a document a person reads."""
    if value is None:
        return missing
    return _render(lang, value, country, '%H:%M')


def parse_iso_date(value: str | None) -> date | None:
    """Parse an ISO-8601 date; ``None`` when absent or malformed, never raises."""
    if not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None
