"""How a rentals edit is written in the organization's journal."""

from __future__ import annotations


def moved_sides(
    before: dict[str, object], after: dict[str, object]
) -> dict[str, object] | None:
    """The two sides of an edit cut to the keys that moved, ``None`` for none.

    Both are the same shape read before and after the write, with values
    already in the form the journal stores.
    """
    keys = [key for key in after if before[key] != after[key]]
    if not keys:
        return None
    return {
        'before': {key: before[key] for key in keys},
        'after': {key: after[key] for key in keys},
    }
