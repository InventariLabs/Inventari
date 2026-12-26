"""How full a shelf is: the one answer every reader of a shelf shares.

A limit is per product, in its stock unit, so limits do not add up, but each
product's share of its limit does: half the rice room plus half the plum room is
a full shelf. The planner, the occupancy read and the screens all go through
``shelf_fill`` and compute no percentage of their own.

A product with no limit on the shelf adds no share; the fill says
``unmeasured``. The arithmetic is exact (``Fraction``), so thirds cannot round
past 100%.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal
from fractions import Fraction
from uuid import UUID

#: From this share on a shelf reads "nearly full".
NEARLY_FULL = Fraction(85, 100)

STATUS_EMPTY = 'empty'
STATUS_NO_LIMIT = 'no_limit'
STATUS_OK = 'ok'
STATUS_NEARLY_FULL = 'nearly_full'
STATUS_OVER = 'over'


def _decimal(value: Fraction) -> Decimal:
    return Decimal(value.numerator) / Decimal(value.denominator)


@dataclass(frozen=True)
class ProductShare:
    """One product on the shelf: its quantity, its limit, its share.

    ``share`` and ``max_quantity`` are None without a limit here: unmeasured.
    """

    product_template_id: UUID
    quantity: Decimal
    max_quantity: Decimal | None
    share: Decimal | None


@dataclass(frozen=True)
class ShelfFill:
    shares: list[ProductShare]
    #: Sum of the shares, exact. None when no product has a limit here.
    exact: Fraction | None
    #: A product stands here without a limit of its own.
    unmeasured: bool
    status: str
    _limits: Mapping[UUID, Decimal]

    @property
    def fill(self) -> Decimal | None:
        return _decimal(self.exact) if self.exact is not None else None

    @property
    def percent(self) -> int | None:
        """The fill as a whole percentage, for a reader."""
        return round(self.exact * 100) if self.exact is not None else None

    def fits(self, product_template_id: UUID | None, quantity: Decimal) -> bool:
        """Whether ``quantity`` more of the product keeps the sum within 1.

        A product with no limit here takes no share and always fits."""
        limit = self._limits.get(product_template_id) if product_template_id else None
        if not limit:
            return True
        taken = self.exact or Fraction(0)
        return taken + Fraction(quantity) / Fraction(limit) <= 1


def shelf_fill(
    quantities: Mapping[UUID, Decimal],
    limits: Mapping[UUID, Decimal],
    *,
    unlisted: int = 0,
) -> ShelfFill:
    """The fill of one shelf from what stands on it and its limits.

    ``quantities`` is each product's stock there (plus what a caller has planned
    to send), ``limits`` the limit per product, both in stock units. A limited
    product is listed even at zero, an unlimited one only while there.

    ``unlisted`` counts standing products ``quantities`` leaves out. The caller
    vouches they have no limit: no share, but the shelf is not empty and its fill
    is unmeasured.
    """
    stocked = {pid: qty for pid, qty in quantities.items() if qty and qty > 0}
    shares: list[ProductShare] = []
    exact: Fraction | None = None
    for pid, limit in limits.items():
        if not limit:
            continue
        quantity = quantities.get(pid) or Decimal('0')
        share = Fraction(quantity) / Fraction(limit)
        exact = (exact or Fraction(0)) + share
        shares.append(
            ProductShare(
                product_template_id=pid,
                quantity=quantity,
                max_quantity=limit,
                share=_decimal(share),
            )
        )
    unlimited = [pid for pid in stocked if not limits.get(pid)]
    shares.extend(
        ProductShare(
            product_template_id=pid,
            quantity=stocked[pid],
            max_quantity=None,
            share=None,
        )
        for pid in unlimited
    )

    if not stocked and not unlisted:
        status = STATUS_EMPTY
    elif exact is None:
        status = STATUS_NO_LIMIT
    elif exact > 1:
        status = STATUS_OVER
    elif exact >= NEARLY_FULL:
        status = STATUS_NEARLY_FULL
    else:
        status = STATUS_OK
    return ShelfFill(
        shares=shares,
        exact=exact,
        unmeasured=bool(unlimited) or unlisted > 0,
        status=status,
        _limits={pid: lim for pid, lim in limits.items() if lim},
    )
