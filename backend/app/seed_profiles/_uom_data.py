"""Unit-of-measure seed data — one catalogue, for every path that seeds it.

No DB access: :func:`app.seed_profiles.base.seed_uom` persists it and
:mod:`app._seed_uom` delegates there, so every installation gets the same units and
rounding (pieces are whole, not the column default 0.01).

``factor`` is relative to the category's reference unit (factor 1). Factors and
roundings are ``Decimal`` as the columns are exact. Length is in centimetres.
"""

from decimal import Decimal
from typing import Any

UOM_CATEGORIES: list[dict[str, str]] = [
    {'name': 'Weight'},
    {'name': 'Volume'},
    {'name': 'Unit'},
    {'name': 'Length'},
    # Bulk packaging gets a category per unit: the ratio of package to contents
    # belongs to the product, so no conversion may equate pack and pcs.
    {'name': 'Pack'},
    {'name': 'Can'},
    {'name': 'Bottle'},
    {'name': 'Box'},
    {'name': 'Bag'},
]

# Household measures (pinch, clove, cube, sheet) depend on the ingredient, so no
# factor lives here: each is the reference of its own category, outside every
# factor-ratio conversion; the recipes module states amounts. Units count whole.
UOM_CATEGORIES_HOUSEHOLD: list[dict[str, str]] = [
    {'name': 'Pinch'},
    {'name': 'Clove'},
    {'name': 'Cube'},
    {'name': 'Sheet'},
]

UOM_UNITS: list[dict[str, Any]] = [
    # Weight — reference: gram
    {
        'category': 'Weight',
        'name': 'Gram',
        'symbol': 'g',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('0.001'),
    },
    {
        'category': 'Weight',
        'name': 'Kilogram',
        'symbol': 'kg',
        'factor': Decimal('1000.0'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
    {
        'category': 'Weight',
        'name': 'Milligram',
        'symbol': 'mg',
        'factor': Decimal('0.001'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
    {
        'category': 'Weight',
        'name': 'Ounce',
        'symbol': 'oz',
        'factor': Decimal('28.3495'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
    {
        'category': 'Weight',
        'name': 'Pound',
        'symbol': 'lb',
        'factor': Decimal('453.592'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
    # Volume — reference: millilitre
    {
        'category': 'Volume',
        'name': 'Milliliter',
        'symbol': 'ml',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('0.001'),
    },
    {
        'category': 'Volume',
        'name': 'Liter',
        'symbol': 'l',
        'factor': Decimal('1000.0'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
    # Unit — counted, never divided: rounding 1.0. Piece is the only unit.
    {
        'category': 'Unit',
        'name': 'Piece',
        'symbol': 'pcs',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('1.0'),
    },
    # Bulk packaging: each the reference of its own category, never converted
    {
        'category': 'Pack',
        'name': 'Pack',
        'symbol': 'pack',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('1.0'),
    },
    {
        'category': 'Can',
        'name': 'Can',
        'symbol': 'can',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('1.0'),
    },
    {
        'category': 'Bottle',
        'name': 'Bottle',
        'symbol': 'bottle',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('1.0'),
    },
    {
        'category': 'Box',
        'name': 'Box',
        'symbol': 'box',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('1.0'),
    },
    {
        'category': 'Bag',
        'name': 'Bag',
        'symbol': 'bag',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('1.0'),
    },
    # Length — reference: centimetre, which is what the factors are stated in
    {
        'category': 'Length',
        'name': 'Centimeter',
        'symbol': 'cm',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('0.01'),
    },
    {
        'category': 'Length',
        'name': 'Meter',
        'symbol': 'm',
        'factor': Decimal('100.0'),
        'is_reference': False,
        'rounding': Decimal('0.01'),
    },
]


# US kitchen measures, added by the food profile, not the neutral base. Existing
# rows stay: ``uoms`` has no owner column and items reference it.
UOM_UNITS_US_KITCHEN: list[dict[str, Any]] = [
    {
        'category': 'Volume',
        'name': 'Fluid Ounce',
        'symbol': 'fl oz',
        'factor': Decimal('29.5735'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
    {
        'category': 'Volume',
        'name': 'Cup (US)',
        'symbol': 'cup',
        'factor': Decimal('236.588'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
    {
        'category': 'Volume',
        'name': 'Tablespoon',
        'symbol': 'tbsp',
        'factor': Decimal('14.7868'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
    {
        'category': 'Volume',
        'name': 'Teaspoon',
        'symbol': 'tsp',
        'factor': Decimal('4.92892'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
    {
        'category': 'Volume',
        'name': 'Pint (US)',
        'symbol': 'pt',
        'factor': Decimal('473.176'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
    {
        'category': 'Volume',
        'name': 'Quart (US)',
        'symbol': 'qt',
        'factor': Decimal('946.353'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
    {
        'category': 'Volume',
        'name': 'Gallon (US)',
        'symbol': 'gal',
        'factor': Decimal('3785.41'),
        'is_reference': False,
        'rounding': Decimal('0.001'),
    },
]


# Household measures (see the categories above).
UOM_UNITS_HOUSEHOLD: list[dict[str, Any]] = [
    {
        'category': 'Pinch',
        'name': 'Pinch',
        'symbol': 'pinch',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('1.0'),
    },
    {
        'category': 'Clove',
        'name': 'Clove',
        'symbol': 'clove',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('1.0'),
    },
    {
        'category': 'Cube',
        'name': 'Cube',
        'symbol': 'cube',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('1.0'),
    },
    {
        'category': 'Sheet',
        'name': 'Sheet',
        'symbol': 'sheet',
        'factor': Decimal('1.0'),
        'is_reference': True,
        'rounding': Decimal('1.0'),
    },
]
