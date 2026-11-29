"""The dates a product card proposes from how long its goods keep.

A card may say how many days its goods keep sealed, once opened and frozen
(``ProductTemplate.shelf_life_days``, ``opened_shelf_life_days``,
``frozen_shelf_life_days``). Every door that dates a record of the product
proposes the date the same way — the day the thing happens plus the days —
and proposes nothing when the card has no number: a missing number is not a
shelf life of zero. The date proposed is the record's own from then on, so a
person may change it.
"""

from __future__ import annotations

from datetime import date, timedelta

#: The longest a card may say its goods keep: a hundred years. Anything past
#: it is a typing slip, not a shelf life.
SHELF_LIFE_MAX_DAYS = 36500


def keeps_until(days: int | None, start: date) -> date | None:
    """The day goods that keep *days* days from *start* are good until.

    None when the card names no number.
    """
    return start + timedelta(days=days) if days else None
