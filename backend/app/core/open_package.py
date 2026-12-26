"""Where a record keeps that it is an opened package.

Opening splits one unit into its own record, marked in ``meta_data``. Stock
services write the mark and cooking reads it, preferring an open pack.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

#: Namespaced key in ``meta_data``.
OPENED_KEY = 'opened'


def opened_at(meta_data: dict[str, Any] | None) -> str | None:
    """When the record was opened, as the ISO time it was written with."""
    opened = (meta_data or {}).get(OPENED_KEY)
    return opened.get('at') if isinstance(opened, dict) else None


def is_marked_open(meta_data: dict[str, Any] | None) -> bool:
    """Whether the record carries the mark of an opened package."""
    return opened_at(meta_data) is not None


def is_open_remainder(quantity: Decimal | None) -> bool:
    """Whether *quantity* is what is left of one opened package.

    Sealed pieces are counted whole, so a fraction below one is a remainder.
    """
    return quantity is not None and Decimal('0') < quantity < Decimal('1')


#: The optional use-by given on opening, kept beside the opening time and never
#: over the batch's own date.
USE_BY_KEY = 'use_by'


def use_by_of(meta_data: dict[str, Any] | None) -> date | None:
    """The use-by date entered when the package was opened, if there is one."""
    opened = (meta_data or {}).get(OPENED_KEY)
    raw = opened.get(USE_BY_KEY) if isinstance(opened, dict) else None
    if not isinstance(raw, str):
        return None
    try:
        return date.fromisoformat(raw)
    except ValueError:
        return None


def effective_expiry(
    expiry_date: date | None, meta_data: dict[str, Any] | None
) -> date | None:
    """The earlier of batch expiry and use-by; ``None`` with neither.

    Opening can only shorten a shelf life.
    """
    use_by = use_by_of(meta_data)
    if use_by is None:
        return expiry_date
    if expiry_date is None:
        return use_by
    return min(expiry_date, use_by)
