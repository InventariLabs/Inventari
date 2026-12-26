"""Total weight of a stock line, computed rather than stored (ADR-015).

The weight of one piece belongs to the product
(``ProductTemplate.weight_value`` and its unit); a total stored on the item
would need syncing on every quantity change.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import TYPE_CHECKING, NamedTuple

from app.core.money import quantise
from app.models.uom import PIECE_CATEGORY
from app.schemas.validators import PRICE_SCALE

if TYPE_CHECKING:
    from app.models.product_template import ProductTemplate
    from app.models.uom import Uom

# UoM factors are relative to a category's reference unit (gram, millilitre),
# while a stored weight is expressed in kilograms or litres.
REFERENCE_UNITS_PER_STORED_UNIT = Decimal('1000')


#: Places a converted weight keeps: one gram of a kilogram, one millilitre
#: of a litre. Unrounded, the Decimal division prints an exact 1.6 kg as
#: "1.6000000000000".
STORED_UNIT_PLACES = 3

#: The UoM category counted in litres rather than kilograms.
VOLUME_UOM_CATEGORY = 'Volume'

#: UoM categories where the quantity is itself a weight or a volume.
CONTINUOUS_UOM_CATEGORIES = frozenset({'Weight', VOLUME_UOM_CATEGORY})


def quantity_as_weight(
    quantity: Decimal | float | None,
    uom_factor: Decimal | float | None = None,
) -> Decimal | None:
    """Weight of a line counted in a weight or volume unit, where the quantity
    is itself the weight and only needs converting.
    """
    if quantity is None:
        return None

    factor = Decimal(str(uom_factor)) if uom_factor else Decimal('1')
    return _to_stored_unit(
        Decimal(str(quantity)) * factor / REFERENCE_UNITS_PER_STORED_UNIT
    )


def total_weight(
    quantity: Decimal | float | None,
    weight_value: Decimal | float | None,
    weight_uom_factor: Decimal | float | None = None,
) -> Decimal | None:
    """Weight of a whole line, in kilograms (or litres for volume units).

    ``weight_value`` is the weight of one unit, in the UoM whose conversion
    ``factor`` is passed here; without a factor, in the category's reference
    unit (grams). ``None`` when the product has no unit weight.
    """
    if not weight_value or quantity is None:
        return None

    factor = Decimal(str(weight_uom_factor)) if weight_uom_factor else Decimal('1')
    per_unit = Decimal(str(weight_value)) * factor / REFERENCE_UNITS_PER_STORED_UNIT
    return _to_stored_unit(Decimal(str(quantity)) * per_unit)


def line_measure(
    quantity: Decimal | float | None,
    *,
    uom_category: str | None,
    uom_factor: Decimal | float | None,
    weight_value: Decimal | float | None,
    weight_uom_factor: Decimal | float | None,
    weight_uom_category: str | None,
) -> tuple[Decimal, str] | None:
    """A quantity as a weight or a volume, with the unit: ``kg`` or ``l``.

    A weight or volume unit says it itself; anything else takes the unit weight
    of its product. ``None`` where neither does.
    """
    category: str | None
    if uom_category in CONTINUOUS_UOM_CATEGORIES:
        measure = quantity_as_weight(quantity, uom_factor)
        category = uom_category
    else:
        measure = total_weight(quantity, weight_value, weight_uom_factor)
        category = weight_uom_category
    if measure is None:
        return None
    return measure, 'l' if category == VOLUME_UOM_CATEGORY else 'kg'


class PartialPackage(NamedTuple):
    """A partly used package, restated the way the screen shows it."""

    #: What is left, in the measure's unit: 225 for 4.5 packets of 50 g.
    amount: Decimal
    measure: Uom
    #: What one full package holds, in the same unit.
    size: Decimal

    def price_per_measure(self, price_per_piece: Decimal) -> Decimal:
        """The price of one measure unit, so the value stays what it was."""
        return quantise(price_per_piece / self.size, PRICE_SCALE)


def partial_package(
    quantity: Decimal | None,
    uom_category: str | None,
    card: ProductTemplate | None,
) -> PartialPackage | None:
    """A fraction of pieces as the weight or volume its card records.

    Must agree with the screen (``utils/partialPackage.ts``): ``None`` for a
    whole number, a record not counted in pieces and a card with no size per
    piece; weight wins when a card records both.
    """
    if card is None or uom_category != PIECE_CATEGORY:
        return None
    if quantity is None or quantity <= 0 or quantity == quantity.to_integral_value():
        return None
    for size, measure in (
        (card.weight_value, card.weight_uom),
        (card.volume_value, card.volume_uom),
    ):
        if size and size > 0 and measure is not None:
            # Rounded to the unit's own step, so the number can be typed back.
            step = Decimal(str(measure.rounding)).normalize()
            amount = (quantity * size).quantize(step, rounding=ROUND_HALF_UP)
            return PartialPackage(amount, measure, size)
    return None


def _to_stored_unit(value: Decimal) -> Decimal:
    """Round a converted weight to the unit it was converted from."""
    return value.quantize(Decimal(10) ** -STORED_UNIT_PLACES, rounding=ROUND_HALF_UP)
