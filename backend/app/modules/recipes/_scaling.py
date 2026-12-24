"""The one definition of a recipe multiplier, in exact ``Decimal`` arithmetic."""

from decimal import ROUND_HALF_UP, Decimal


def resolve_multiplier(
    recipe_servings: int,
    servings_requested: int | Decimal | None,
    scale: Decimal | None,
) -> Decimal:
    """The factor a recipe's quantities are multiplied by.

    ``scale`` wins over ``servings``: servings hint at what was wanted, the scale is
    what was decided. The servings asked for may be fractional; zero or ``None`` means
    "as written". A recipe of zero servings divides by one rather than raising.
    """
    if scale is not None:
        return Decimal(str(scale))
    effective = servings_requested if servings_requested else recipe_servings
    return Decimal(str(effective)) / Decimal(str(max(int(recipe_servings), 1)))


def serving_equivalent(recipe_servings: int, multiplier: Decimal) -> Decimal:
    """How many servings this cook is for, exact and never rounded.

    Per-serving figures divide by this, not by the whole number the response shows
    (``rounded_servings``): 5.6 servings of food divided by 6 would be wrong.
    """
    return Decimal(str(recipe_servings)) * multiplier


def rounded_servings(exact: Decimal) -> int:
    """The count the response shows: the nearest whole serving, halves up."""
    return int(exact.to_integral_value(rounding=ROUND_HALF_UP))
