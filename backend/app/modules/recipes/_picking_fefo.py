from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, Protocol
from uuid import UUID

from app.core.open_package import effective_expiry, is_marked_open

from .models import RecipeIngredient

FEFO_URGENCY_THRESHOLD_DAYS = 30

_SPICE_UOMS = {'g', 'ml', 'mg'}
_SPICE_THRESHOLD = 10.0


class StockedItem(Protocol):
    """What FEFO ordering reads off an item: both an ORM ``Item`` and an ``ItemDTO``
    fit.
    """

    @property
    def expiry_date(self) -> date | None: ...

    @property
    def quantity(self) -> Decimal | None: ...


def expiry_of(item: object) -> date | None:
    """The date cooking judges the record by: its batch date or, if earlier, the
    use-by given when it was opened.
    """
    meta_data: Any = getattr(item, 'meta_data', None)
    return effective_expiry(getattr(item, 'expiry_date', None), meta_data)


def is_open_pack(item: object) -> bool:
    """Whether the record is an opened package, by the mark opening writes."""
    meta_data: Any = getattr(item, 'meta_data', None)
    return is_marked_open(meta_data)


def is_past(item: StockedItem, today: date) -> bool:
    """Past its date; the date itself is still good.

    The same rule as ``services/items/expiry.py``, and *today* is the organization's
    day, as there.
    """
    return (expiry := expiry_of(item)) is not None and expiry < today


#: Sorts a record without an arrival date after every one that has it.
_NEVER = datetime.max.replace(tzinfo=UTC)


def _arrived(item: object) -> datetime:
    """When the record was written; never, if unsaid."""
    created: Any = getattr(item, 'created_at', None)
    return created if isinstance(created, datetime) and created.tzinfo else _NEVER


def _fefo_sort_key(
    item: StockedItem, today: date
) -> tuple[bool, bool, bool, date, datetime, Decimal | int]:
    # An opened pack goes before the sealed ones, as in Core's draw. Stock past its
    # date goes last: still listed, never the first pick. The quantity settles ties,
    # so the order never depends on the input's.
    return (
        is_past(item, today),
        not is_open_pack(item),
        expiry_of(item) is None,
        expiry_of(item) or date.max,
        _arrived(item),
        -(item.quantity or 0),
    )


def fefo_order[T: StockedItem](items: Iterable[T], today: date) -> list[T]:
    """Culinary order: fit goods first, the open pack, then expiry, then age.

    Shared by availability and picking.
    """
    return sorted(items, key=lambda item: _fefo_sort_key(item, today))


def fefo_days_left(sorted_items: Sequence[StockedItem], today: date) -> int | None:
    """Days left on the first pick, when it is urgent and a later one exists.

    ``None`` for a pick already past its date: that is not "short shelf life".
    """
    if len(sorted_items) < 2:
        return None
    best, second = sorted_items[0], sorted_items[1]
    best_expiry = expiry_of(best)
    if best_expiry is None or is_past(best, today):
        return None
    days_left = (best_expiry - today).days
    if days_left > FEFO_URGENCY_THRESHOLD_DAYS:
        return None
    second_expiry = expiry_of(second)
    if second_expiry and second_expiry > best_expiry:
        return days_left
    return None


def select_best_item[T: StockedItem](
    items: list[T], *, today: date
) -> tuple[T, int | None]:
    """FEFO-based best item selection. Returns (item, fefo_days_left | None)."""
    if not items:
        raise RuntimeError('No items to select from')

    sorted_items = fefo_order(items, today)
    return sorted_items[0], fefo_days_left(sorted_items, today)


def open_pack_meets_earlier_sealed(items: Sequence[StockedItem], today: date) -> bool:
    """An open pack and a sealed one that expires before it are both on hand.

    Which to use is the cook's call: the open pack will not keep, the sealed one will
    not wait. On the same date the open pack simply goes first, and a sealed pack past
    its date does not count.
    """
    open_dates = [expiry_of(i) for i in items if is_open_pack(i)]
    sealed_dates = [
        day
        for i in items
        if not is_open_pack(i)
        and (day := expiry_of(i)) is not None
        and not is_past(i, today)
    ]
    return any(
        opened is None or earliest < opened
        for opened in open_dates
        for earliest in sealed_dates
    )


class LocatedItem(Protocol):
    @property
    def location_id(self) -> UUID | None: ...


def needs_disambiguation(items: Sequence[LocatedItem]) -> bool:
    locations = {i.location_id for i in items}
    return len(locations) > 1


def _resolve_user_id(user: object) -> UUID:
    if isinstance(user, UUID):
        return user
    user_id = getattr(user, 'id', None)
    if isinstance(user_id, UUID):
        return user_id
    raise RuntimeError('User id is required for picking quantity updates')


def _should_auto_skip(ingredient: RecipeIngredient, scaled_qty: float) -> bool:
    """Whether the ingredient starts the picking session skipped.

    ``picking_skip`` decides when set, then ``is_optional``, then a small weight or
    volume. Pieces are never skipped by their amount: one egg is a main ingredient,
    not a seasoning. The recipe card draws the same line.
    """
    if ingredient.picking_skip is True:
        return True
    if ingredient.picking_skip is False:
        return False
    if ingredient.is_optional:
        return True
    uom_symbol = ingredient.uom.symbol.lower() if ingredient.uom else ''
    if uom_symbol in _SPICE_UOMS and scaled_qty <= _SPICE_THRESHOLD:
        return True
    return False
