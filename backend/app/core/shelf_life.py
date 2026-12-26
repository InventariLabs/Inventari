"""The dates a product card proposes from how long its goods keep.

A card may give days sealed, opened and frozen
(``ProductTemplate.shelf_life_days``, ``opened_shelf_life_days``,
``frozen_shelf_life_days``). The proposed date is the day of the event plus
the days, and a person may change it. A missing number proposes nothing; it
is not zero.
"""

from __future__ import annotations

from datetime import date, timedelta

#: The longest shelf life a card may state (100 years); more is a typing slip.
SHELF_LIFE_MAX_DAYS = 36500


def keeps_until(days: int | None, start: date) -> date | None:
    """The day goods that keep *days* days from *start* are good until.

    None when the card names no number.
    """
    return start + timedelta(days=days) if days else None
