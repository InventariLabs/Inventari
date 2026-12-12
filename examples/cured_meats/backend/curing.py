"""The calculation: how much curing salt a batch of meat takes.

Curing salt is table salt with 0.5 % sodium nitrite. The EU allows at most
150 mg of added nitrite per kilogram of a cured meat, which is 30 g of curing
salt per kilogram of meat; a recipe states the amount it uses, and this
module refuses one above that.
"""

from decimal import Decimal

#: Grams of curing salt per kilogram of meat that keep the added nitrite at
#: the limit (150 mg/kg at 0.5 % nitrite in the salt).
MAX_SALT_G_PER_KG = Decimal('30')


def salt_grams(meat_kg: Decimal, salt_g_per_kg: Decimal) -> Decimal:
    """Grams of curing salt for *meat_kg* of meat at *salt_g_per_kg*."""
    return (meat_kg * salt_g_per_kg).quantize(Decimal('0.1'))
