"""Canonical money arithmetic: rounding and net/tax/gross.

* **Rounding is HALF_UP**, not ``Decimal.quantize``'s banker's default, which
  surprises on an invoice.
* **Rounding happens line by line.** The net is rounded to money, the tax is a
  percentage of that rounded net, and the gross is their sum. A stored line, a
  printed order and a receipt made from a line carry the same figures, and a
  total is the sum of printed lines, so the footer adds up.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

ZERO = Decimal('0')


def quantise(value: Decimal, places: int = 2) -> Decimal:
    """Round *value* to *places* decimals, half away from zero."""
    return value.quantize(Decimal(10) ** -places, rounding=ROUND_HALF_UP)


def quantise_or_none(value: Decimal | None, places: int = 2) -> Decimal | None:
    """``quantise`` that passes ``None`` through."""
    return None if value is None else quantise(value, places)


@dataclass(frozen=True)
class LineAmounts:
    """What one priced line is worth: before tax, the tax, and together."""

    net: Decimal
    tax: Decimal
    gross: Decimal


def line_amounts(
    quantity: Decimal,
    unit_price: Decimal | None,
    tax_rate_pct: Decimal | None,
) -> LineAmounts:
    """Net, tax and gross for *quantity* at *unit_price* with a percentage rate.

    The unit price keeps its stored precision (6000 ml at 0.01998 is 119.88).
    The tax is taken on the rounded net. A missing price or rate counts as zero.
    """
    net = quantise(
        Decimal(quantity) * Decimal(unit_price if unit_price is not None else ZERO)
    )
    rate = Decimal(tax_rate_pct if tax_rate_pct is not None else ZERO)
    tax = quantise(net * rate / Decimal('100'))
    return LineAmounts(net=net, tax=tax, gross=net + tax)


@dataclass(frozen=True)
class RateAmounts:
    """What the lines taxed at one rate add up to."""

    rate: Decimal
    net: Decimal
    tax: Decimal
    gross: Decimal


def amounts_by_rate(
    rows: Iterable[tuple[Decimal | None, Decimal | None, Decimal | None]],
) -> list[RateAmounts]:
    """Net and tax summed per tax rate, highest rate first, as the law asks.

    *rows* are ``(rate, net, tax)``, rounded or not; each sum is rounded once
    and the gross adds the rounded parts. A row without a rate or a net belongs
    to no rate.
    """
    sums: dict[Decimal, tuple[Decimal, Decimal]] = {}
    for rate, net, tax in rows:
        if rate is None or net is None:
            continue
        key = quantise(Decimal(rate))
        prior_net, prior_tax = sums.get(key, (ZERO, ZERO))
        sums[key] = (prior_net + Decimal(net), prior_tax + Decimal(tax or ZERO))
    result = []
    for rate in sorted(sums, reverse=True):
        net, tax = (quantise(value) for value in sums[rate])
        result.append(RateAmounts(rate=rate, net=net, tax=tax, gross=net + tax))
    return result
