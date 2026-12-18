"""Unit conversion management service.

Manages culinary-to-metric conversion reference data.
System defaults (org_id=NULL) are seeded once; org overrides take precedence.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal
from typing import cast
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictException
from app.core.logging import get_logger
from app.core.module_sdk import hit_constraint
from app.core.uom_resolver import canonical_unit_symbol
from app.i18n.service import get_current_lang, get_error_message

from ._name_matching import normalize_name
from .models import UnitConversion

log = get_logger(__name__)

_CONVERSION_UNIQUE = 'uq_unit_conv_org_ingredient_unit_lang'


@dataclass(frozen=True)
class MetricConversion:
    """What one of a conversion row's units amounts to, in its metric unit.

    ``quantity`` is what one source unit weighs or holds; ``metric_unit`` is
    the catalogue symbol it is stated in ("g" or "ml"). The recipes module
    reads it to put a household measure on the same scale as the ingredient's
    own unit, which no factor ratio can do: a tablespoon of flour is 10 g and
    a tablespoon of honey is 21 g.
    """

    quantity: Decimal
    metric_unit: str


_NON_ALPHANUMERIC = re.compile(r'[^a-z0-9]+')


def _conversion_name(name: str) -> str:
    """Return *name* the way the table compares one ingredient with another.

    :func:`normalize_name` keeps punctuation because the nutrition search
    stores it; a conversion row names an ingredient as a catalogue writes it
    ("Mąka (pszenna)") while a recipe line names it as a cook types it ("Mąka
    pszenna"), so punctuation and symbols collapse to one space here and the
    words alone decide.
    """
    return ' '.join(_NON_ALPHANUMERIC.sub(' ', normalize_name(name)).split())


def _names_the_ingredient(row_name: str, ingredient_name: str) -> bool:
    """Whether *row_name* names *ingredient_name*, qualifiers allowed.

    One folded name may be a whole prefix of the other at a word boundary:
    "Mąka (pszenna)" answers "mąka pszenna typ 550" and "Flour" answers
    "Flour (wheat)". "Salt" does not answer "saltwater".
    """
    row = _conversion_name(row_name)
    line = _conversion_name(ingredient_name)
    if not row or not line:
        return False
    if row == line:
        return True
    return (
        line.startswith(f'{row} ')
        or row.startswith(f'{line} ')
        or f' {row} ' in f' {line} '
        or f' {line} ' in f' {row} '
    )


def index_conversions(
    conversions: list[UnitConversion],
) -> dict[tuple[str, str], MetricConversion]:
    """Index conversions by ingredient name and source unit symbol.

    A recipe line names its ingredient as a person typed it, so both the
    row's display name and its key are folded to words alone — case,
    diacritics and punctuation away — and its unit to the catalogue's symbol.
    The lookup is therefore insensitive to which spelling of "tablespoon" the
    row was saved with, and to the qualifier a catalogue writes in brackets.
    The first row wins: the list is already narrowed to one row per
    (ingredient, unit, language).
    """
    index: dict[tuple[str, str], MetricConversion] = {}
    for row in conversions:
        conversion = MetricConversion(row.metric_quantity, row.metric_unit)
        unit = canonical_unit_symbol(row.source_unit)
        for name in (row.ingredient_name, row.ingredient_key):
            index.setdefault((_conversion_name(name), unit), conversion)
    return index


def conversion_for_line(
    index: dict[tuple[str, str], MetricConversion],
    ingredient_name: str,
    unit_symbol: str | None,
) -> MetricConversion | None:
    """The table's row for *ingredient_name* in *unit_symbol*, or None.

    The exact folded name wins. A row that states a qualifier the line leaves
    out still answers, under the same rule the recipe sheet's picker applies,
    so the line is never offered a measure the saved recipe cannot read.
    """
    if not unit_symbol:
        return None
    unit = canonical_unit_symbol(unit_symbol)
    exact = index.get((_conversion_name(ingredient_name), unit))
    if exact is not None:
        return exact
    for (row_name, row_unit), conversion in index.items():
        if row_unit == unit and _names_the_ingredient(row_name, ingredient_name):
            return conversion
    return None


async def _conversion_exists(
    db: AsyncSession,
    organization_id: UUID,
    ingredient_key: str,
    source_unit: str,
    lang: str,
) -> ConflictException:
    """The refusal, naming the conversion that already holds the unique key.

    Call it after the refused write's savepoint is rolled back, so the session
    can still be read. A holder deleted before the response is named by its key.
    """
    holder_name = await db.scalar(
        select(UnitConversion.ingredient_name).where(
            UnitConversion.organization_id == organization_id,
            UnitConversion.ingredient_key == ingredient_key,
            UnitConversion.source_unit == source_unit,
            UnitConversion.lang == lang,
        )
    )
    return ConflictException(
        'UNIT_CONVERSION_ALREADY_EXISTS',
        get_error_message(
            'unit_conversion_already_exists',
            get_current_lang(),
            ingredient=holder_name or ingredient_key,
            unit=source_unit,
        ),
    )


# ---------------------------------------------------------------------------
# System seed data
# ---------------------------------------------------------------------------

_SYSTEM_CONVERSIONS_EN: list[tuple[str, str, str, str, str, str]] = [
    ('flour', 'Flour (wheat)', 'cup', '125', 'g', 'dry'),
    ('sugar', 'Sugar (granulated)', 'cup', '200', 'g', 'dry'),
    ('powdered_sugar', 'Powdered sugar', 'cup', '120', 'g', 'dry'),
    ('brown_sugar', 'Brown sugar', 'cup', '220', 'g', 'dry'),
    ('breadcrumbs', 'Breadcrumbs', 'cup', '110', 'g', 'dry'),
    ('oats', 'Oats (rolled)', 'cup', '90', 'g', 'dry'),
    ('rice', 'Rice (raw)', 'cup', '185', 'g', 'dry'),
    ('grated_cheese', 'Grated cheese', 'cup', '100', 'g', 'dry'),
    ('cocoa', 'Cocoa powder', 'cup', '85', 'g', 'dry'),
    ('nuts', 'Nuts (chopped)', 'cup', '140', 'g', 'dry'),
    ('cornstarch', 'Cornstarch', 'cup', '130', 'g', 'dry'),
    ('semolina', 'Semolina', 'cup', '170', 'g', 'dry'),
    ('dried_fruit', 'Dried fruit', 'cup', '150', 'g', 'dry'),
    ('coconut_flakes', 'Coconut flakes', 'cup', '80', 'g', 'dry'),
    ('potato_starch', 'Potato starch', 'cup', '150', 'g', 'dry'),
    ('almond_flour', 'Almond flour', 'cup', '95', 'g', 'dry'),
    ('flour', 'Flour (wheat)', 'tablespoon', '10', 'g', 'dry'),
    ('sugar', 'Sugar (granulated)', 'tablespoon', '13', 'g', 'dry'),
    ('powdered_sugar', 'Powdered sugar', 'tablespoon', '8', 'g', 'dry'),
    ('cocoa', 'Cocoa powder', 'tablespoon', '6', 'g', 'dry'),
    ('cornstarch', 'Cornstarch', 'tablespoon', '8', 'g', 'dry'),
    ('breadcrumbs', 'Breadcrumbs', 'tablespoon', '7', 'g', 'dry'),
    ('rice', 'Rice (raw)', 'tablespoon', '12', 'g', 'dry'),
    ('oats', 'Oats (rolled)', 'tablespoon', '6', 'g', 'dry'),
    ('sugar', 'Sugar (granulated)', 'teaspoon', '4', 'g', 'dry'),
    ('salt', 'Salt', 'teaspoon', '6', 'g', 'dry'),
    ('baking_powder', 'Baking powder', 'teaspoon', '4', 'g', 'dry'),
    ('baking_soda', 'Baking soda', 'teaspoon', '5', 'g', 'dry'),
    ('cinnamon', 'Cinnamon', 'teaspoon', '3', 'g', 'dry'),
    ('pepper', 'Pepper (ground)', 'teaspoon', '2', 'g', 'dry'),
    ('vanilla_sugar', 'Vanilla sugar', 'teaspoon', '4', 'g', 'dry'),
    ('cocoa', 'Cocoa powder', 'teaspoon', '2', 'g', 'dry'),
    ('water', 'Water', 'cup', '250', 'ml', 'liquid'),
    ('milk', 'Milk', 'cup', '250', 'ml', 'liquid'),
    ('cream', 'Cream', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Oil (cooking)', 'cup', '220', 'ml', 'liquid'),
    ('broth', 'Broth / stock', 'cup', '250', 'ml', 'liquid'),
    ('juice', 'Juice', 'cup', '250', 'ml', 'liquid'),
    ('wine', 'Wine (cooking)', 'cup', '250', 'ml', 'liquid'),
    ('vinegar', 'Vinegar', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Oil (cooking)', 'tablespoon', '14', 'ml', 'liquid'),
    ('water', 'Water', 'tablespoon', '15', 'ml', 'liquid'),
    ('milk', 'Milk', 'tablespoon', '15', 'ml', 'liquid'),
    ('cream', 'Cream', 'tablespoon', '15', 'ml', 'liquid'),
    ('vinegar', 'Vinegar', 'tablespoon', '15', 'ml', 'liquid'),
    ('soy_sauce', 'Soy sauce', 'tablespoon', '15', 'ml', 'liquid'),
    ('honey', 'Honey', 'tablespoon', '21', 'g', 'liquid'),
    ('lemon_juice', 'Lemon juice', 'tablespoon', '15', 'ml', 'liquid'),
    ('oil', 'Oil (cooking)', 'teaspoon', '5', 'ml', 'liquid'),
    ('vanilla_extract', 'Vanilla extract', 'teaspoon', '5', 'ml', 'liquid'),
    ('lemon_juice', 'Lemon juice', 'teaspoon', '5', 'ml', 'liquid'),
    ('honey', 'Honey', 'teaspoon', '7', 'g', 'liquid'),
    ('butter', 'Butter', 'cup', '225', 'g', 'fat'),
    ('lard', 'Lard / fat', 'cup', '205', 'g', 'fat'),
    ('butter', 'Butter', 'tablespoon', '14', 'g', 'fat'),
    ('lard', 'Lard / fat', 'tablespoon', '13', 'g', 'fat'),
    ('garlic', 'Garlic (1 clove)', 'clove', '3', 'g', 'other'),
    ('salt', 'Salt', 'pinch', '1', 'g', 'other'),
    ('pepper', 'Pepper', 'pinch', '0.5', 'g', 'other'),
    ('yeast_fresh', 'Fresh yeast', 'cube', '42', 'g', 'other'),
    ('gelatin', 'Gelatin', 'sheet', '2', 'g', 'other'),
]

_SYSTEM_CONVERSIONS_PL: list[tuple[str, str, str, str, str, str]] = [
    ('flour', 'Mąka (pszenna)', 'cup', '125', 'g', 'dry'),
    ('sugar', 'Cukier (kryształ)', 'cup', '200', 'g', 'dry'),
    ('powdered_sugar', 'Cukier puder', 'cup', '120', 'g', 'dry'),
    ('brown_sugar', 'Cukier brązowy', 'cup', '220', 'g', 'dry'),
    ('breadcrumbs', 'Bułka tarta', 'cup', '110', 'g', 'dry'),
    ('oats', 'Płatki owsiane', 'cup', '90', 'g', 'dry'),
    ('rice', 'Ryż (surowy)', 'cup', '185', 'g', 'dry'),
    ('grated_cheese', 'Ser tarty', 'cup', '100', 'g', 'dry'),
    ('cocoa', 'Kakao', 'cup', '85', 'g', 'dry'),
    ('nuts', 'Orzechy (posiekane)', 'cup', '140', 'g', 'dry'),
    ('cornstarch', 'Skrobia kukurydziana', 'cup', '130', 'g', 'dry'),
    ('semolina', 'Kasza manna', 'cup', '170', 'g', 'dry'),
    ('dried_fruit', 'Bakalie', 'cup', '150', 'g', 'dry'),
    ('coconut_flakes', 'Wiórki kokosowe', 'cup', '80', 'g', 'dry'),
    ('potato_starch', 'Mąka ziemniaczana', 'cup', '150', 'g', 'dry'),
    ('almond_flour', 'Mąka migdałowa', 'cup', '95', 'g', 'dry'),
    ('flour', 'Mąka (pszenna)', 'tablespoon', '10', 'g', 'dry'),
    ('sugar', 'Cukier (kryształ)', 'tablespoon', '13', 'g', 'dry'),
    ('powdered_sugar', 'Cukier puder', 'tablespoon', '8', 'g', 'dry'),
    ('cocoa', 'Kakao', 'tablespoon', '6', 'g', 'dry'),
    ('cornstarch', 'Skrobia kukurydziana', 'tablespoon', '8', 'g', 'dry'),
    ('breadcrumbs', 'Bułka tarta', 'tablespoon', '7', 'g', 'dry'),
    ('rice', 'Ryż (surowy)', 'tablespoon', '12', 'g', 'dry'),
    ('oats', 'Płatki owsiane', 'tablespoon', '6', 'g', 'dry'),
    ('sugar', 'Cukier (kryształ)', 'teaspoon', '4', 'g', 'dry'),
    ('salt', 'Sól', 'teaspoon', '6', 'g', 'dry'),
    ('baking_powder', 'Proszek do pieczenia', 'teaspoon', '4', 'g', 'dry'),
    ('baking_soda', 'Soda oczyszczona', 'teaspoon', '5', 'g', 'dry'),
    ('cinnamon', 'Cynamon', 'teaspoon', '3', 'g', 'dry'),
    ('pepper', 'Pieprz (mielony)', 'teaspoon', '2', 'g', 'dry'),
    ('vanilla_sugar', 'Cukier waniliowy', 'teaspoon', '4', 'g', 'dry'),
    ('cocoa', 'Kakao', 'teaspoon', '2', 'g', 'dry'),
    ('water', 'Woda', 'cup', '250', 'ml', 'liquid'),
    ('milk', 'Mleko', 'cup', '250', 'ml', 'liquid'),
    ('cream', 'Śmietana', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Olej (kuchenny)', 'cup', '220', 'ml', 'liquid'),
    ('broth', 'Bulion / wywar', 'cup', '250', 'ml', 'liquid'),
    ('juice', 'Sok', 'cup', '250', 'ml', 'liquid'),
    ('wine', 'Wino (do gotowania)', 'cup', '250', 'ml', 'liquid'),
    ('vinegar', 'Ocet', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Olej (kuchenny)', 'tablespoon', '14', 'ml', 'liquid'),
    ('water', 'Woda', 'tablespoon', '15', 'ml', 'liquid'),
    ('milk', 'Mleko', 'tablespoon', '15', 'ml', 'liquid'),
    ('cream', 'Śmietana', 'tablespoon', '15', 'ml', 'liquid'),
    ('vinegar', 'Ocet', 'tablespoon', '15', 'ml', 'liquid'),
    ('soy_sauce', 'Sos sojowy', 'tablespoon', '15', 'ml', 'liquid'),
    ('honey', 'Miód', 'tablespoon', '21', 'g', 'liquid'),
    ('lemon_juice', 'Sok z cytryny', 'tablespoon', '15', 'ml', 'liquid'),
    ('oil', 'Olej (kuchenny)', 'teaspoon', '5', 'ml', 'liquid'),
    ('vanilla_extract', 'Ekstrakt waniliowy', 'teaspoon', '5', 'ml', 'liquid'),
    ('lemon_juice', 'Sok z cytryny', 'teaspoon', '5', 'ml', 'liquid'),
    ('honey', 'Miód', 'teaspoon', '7', 'g', 'liquid'),
    ('butter', 'Masło', 'cup', '225', 'g', 'fat'),
    ('lard', 'Smalec', 'cup', '205', 'g', 'fat'),
    ('butter', 'Masło', 'tablespoon', '14', 'g', 'fat'),
    ('lard', 'Smalec', 'tablespoon', '13', 'g', 'fat'),
    ('garlic', 'Czosnek (1 ząbek)', 'clove', '3', 'g', 'other'),
    ('salt', 'Sól', 'pinch', '1', 'g', 'other'),
    ('pepper', 'Pieprz', 'pinch', '0.5', 'g', 'other'),
    ('yeast_fresh', 'Drożdże świeże', 'cube', '42', 'g', 'other'),
    ('gelatin', 'Żelatyna', 'sheet', '2', 'g', 'other'),
]


_SYSTEM_CONVERSIONS_DE: list[tuple[str, str, str, str, str, str]] = [
    ('flour', 'Mehl (Weizen)', 'cup', '125', 'g', 'dry'),
    ('sugar', 'Zucker (Kristall)', 'cup', '200', 'g', 'dry'),
    ('powdered_sugar', 'Puderzucker', 'cup', '120', 'g', 'dry'),
    ('brown_sugar', 'Brauner Zucker', 'cup', '220', 'g', 'dry'),
    ('breadcrumbs', 'Semmelbrösel', 'cup', '110', 'g', 'dry'),
    ('oats', 'Haferflocken', 'cup', '90', 'g', 'dry'),
    ('rice', 'Reis (roh)', 'cup', '185', 'g', 'dry'),
    ('grated_cheese', 'Geriebener Käse', 'cup', '100', 'g', 'dry'),
    ('cocoa', 'Kakaopulver', 'cup', '85', 'g', 'dry'),
    ('nuts', 'Nüsse (gehackt)', 'cup', '140', 'g', 'dry'),
    ('cornstarch', 'Maisstärke', 'cup', '130', 'g', 'dry'),
    ('semolina', 'Grieß', 'cup', '170', 'g', 'dry'),
    ('dried_fruit', 'Trockenfrüchte', 'cup', '150', 'g', 'dry'),
    ('coconut_flakes', 'Kokosflocken', 'cup', '80', 'g', 'dry'),
    ('potato_starch', 'Kartoffelstärke', 'cup', '150', 'g', 'dry'),
    ('almond_flour', 'Mandelmehl', 'cup', '95', 'g', 'dry'),
    ('flour', 'Mehl (Weizen)', 'tablespoon', '10', 'g', 'dry'),
    ('sugar', 'Zucker (Kristall)', 'tablespoon', '13', 'g', 'dry'),
    ('powdered_sugar', 'Puderzucker', 'tablespoon', '8', 'g', 'dry'),
    ('cocoa', 'Kakaopulver', 'tablespoon', '6', 'g', 'dry'),
    ('cornstarch', 'Maisstärke', 'tablespoon', '8', 'g', 'dry'),
    ('breadcrumbs', 'Semmelbrösel', 'tablespoon', '7', 'g', 'dry'),
    ('rice', 'Reis (roh)', 'tablespoon', '12', 'g', 'dry'),
    ('oats', 'Haferflocken', 'tablespoon', '6', 'g', 'dry'),
    ('sugar', 'Zucker (Kristall)', 'teaspoon', '4', 'g', 'dry'),
    ('salt', 'Salz', 'teaspoon', '6', 'g', 'dry'),
    ('baking_powder', 'Backpulver', 'teaspoon', '4', 'g', 'dry'),
    ('baking_soda', 'Natron', 'teaspoon', '5', 'g', 'dry'),
    ('cinnamon', 'Zimt', 'teaspoon', '3', 'g', 'dry'),
    ('pepper', 'Pfeffer (gemahlen)', 'teaspoon', '2', 'g', 'dry'),
    ('vanilla_sugar', 'Vanillezucker', 'teaspoon', '4', 'g', 'dry'),
    ('cocoa', 'Kakaopulver', 'teaspoon', '2', 'g', 'dry'),
    ('water', 'Wasser', 'cup', '250', 'ml', 'liquid'),
    ('milk', 'Milch', 'cup', '250', 'ml', 'liquid'),
    ('cream', 'Sahne', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Öl (zum Kochen)', 'cup', '220', 'ml', 'liquid'),
    ('broth', 'Brühe / Fond', 'cup', '250', 'ml', 'liquid'),
    ('juice', 'Saft', 'cup', '250', 'ml', 'liquid'),
    ('wine', 'Wein (zum Kochen)', 'cup', '250', 'ml', 'liquid'),
    ('vinegar', 'Essig', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Öl (zum Kochen)', 'tablespoon', '14', 'ml', 'liquid'),
    ('water', 'Wasser', 'tablespoon', '15', 'ml', 'liquid'),
    ('milk', 'Milch', 'tablespoon', '15', 'ml', 'liquid'),
    ('cream', 'Sahne', 'tablespoon', '15', 'ml', 'liquid'),
    ('vinegar', 'Essig', 'tablespoon', '15', 'ml', 'liquid'),
    ('soy_sauce', 'Sojasauce', 'tablespoon', '15', 'ml', 'liquid'),
    ('honey', 'Honig', 'tablespoon', '21', 'g', 'liquid'),
    ('lemon_juice', 'Zitronensaft', 'tablespoon', '15', 'ml', 'liquid'),
    ('oil', 'Öl (zum Kochen)', 'teaspoon', '5', 'ml', 'liquid'),
    ('vanilla_extract', 'Vanilleextrakt', 'teaspoon', '5', 'ml', 'liquid'),
    ('lemon_juice', 'Zitronensaft', 'teaspoon', '5', 'ml', 'liquid'),
    ('honey', 'Honig', 'teaspoon', '7', 'g', 'liquid'),
    ('butter', 'Butter', 'cup', '225', 'g', 'fat'),
    ('lard', 'Schmalz / Fett', 'cup', '205', 'g', 'fat'),
    ('butter', 'Butter', 'tablespoon', '14', 'g', 'fat'),
    ('lard', 'Schmalz / Fett', 'tablespoon', '13', 'g', 'fat'),
    ('garlic', 'Knoblauch (1 Zehe)', 'clove', '3', 'g', 'other'),
    ('salt', 'Salz', 'pinch', '1', 'g', 'other'),
    ('pepper', 'Pfeffer', 'pinch', '0.5', 'g', 'other'),
    ('yeast_fresh', 'Frische Hefe', 'cube', '42', 'g', 'other'),
    ('gelatin', 'Gelatine', 'sheet', '2', 'g', 'other'),
]

_SYSTEM_CONVERSIONS_FR: list[tuple[str, str, str, str, str, str]] = [
    ('flour', 'Farine (blé)', 'cup', '125', 'g', 'dry'),
    ('sugar', 'Sucre (semoule)', 'cup', '200', 'g', 'dry'),
    ('powdered_sugar', 'Sucre glace', 'cup', '120', 'g', 'dry'),
    ('brown_sugar', 'Sucre roux', 'cup', '220', 'g', 'dry'),
    ('breadcrumbs', 'Chapelure', 'cup', '110', 'g', 'dry'),
    ('oats', 'Flocons d’avoine', 'cup', '90', 'g', 'dry'),
    ('rice', 'Riz (cru)', 'cup', '185', 'g', 'dry'),
    ('grated_cheese', 'Fromage râpé', 'cup', '100', 'g', 'dry'),
    ('cocoa', 'Cacao en poudre', 'cup', '85', 'g', 'dry'),
    ('nuts', 'Noix (hachées)', 'cup', '140', 'g', 'dry'),
    ('cornstarch', 'Fécule de maïs', 'cup', '130', 'g', 'dry'),
    ('semolina', 'Semoule', 'cup', '170', 'g', 'dry'),
    ('dried_fruit', 'Fruits secs', 'cup', '150', 'g', 'dry'),
    ('coconut_flakes', 'Noix de coco râpée', 'cup', '80', 'g', 'dry'),
    ('potato_starch', 'Fécule de pomme de terre', 'cup', '150', 'g', 'dry'),
    ('almond_flour', 'Farine d’amande', 'cup', '95', 'g', 'dry'),
    ('flour', 'Farine (blé)', 'tablespoon', '10', 'g', 'dry'),
    ('sugar', 'Sucre (semoule)', 'tablespoon', '13', 'g', 'dry'),
    ('powdered_sugar', 'Sucre glace', 'tablespoon', '8', 'g', 'dry'),
    ('cocoa', 'Cacao en poudre', 'tablespoon', '6', 'g', 'dry'),
    ('cornstarch', 'Fécule de maïs', 'tablespoon', '8', 'g', 'dry'),
    ('breadcrumbs', 'Chapelure', 'tablespoon', '7', 'g', 'dry'),
    ('rice', 'Riz (cru)', 'tablespoon', '12', 'g', 'dry'),
    ('oats', 'Flocons d’avoine', 'tablespoon', '6', 'g', 'dry'),
    ('sugar', 'Sucre (semoule)', 'teaspoon', '4', 'g', 'dry'),
    ('salt', 'Sel', 'teaspoon', '6', 'g', 'dry'),
    ('baking_powder', 'Levure chimique', 'teaspoon', '4', 'g', 'dry'),
    ('baking_soda', 'Bicarbonate de soude', 'teaspoon', '5', 'g', 'dry'),
    ('cinnamon', 'Cannelle', 'teaspoon', '3', 'g', 'dry'),
    ('pepper', 'Poivre (moulu)', 'teaspoon', '2', 'g', 'dry'),
    ('vanilla_sugar', 'Sucre vanillé', 'teaspoon', '4', 'g', 'dry'),
    ('cocoa', 'Cacao en poudre', 'teaspoon', '2', 'g', 'dry'),
    ('water', 'Eau', 'cup', '250', 'ml', 'liquid'),
    ('milk', 'Lait', 'cup', '250', 'ml', 'liquid'),
    ('cream', 'Crème', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Huile (de cuisson)', 'cup', '220', 'ml', 'liquid'),
    ('broth', 'Bouillon', 'cup', '250', 'ml', 'liquid'),
    ('juice', 'Jus', 'cup', '250', 'ml', 'liquid'),
    ('wine', 'Vin (de cuisson)', 'cup', '250', 'ml', 'liquid'),
    ('vinegar', 'Vinaigre', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Huile (de cuisson)', 'tablespoon', '14', 'ml', 'liquid'),
    ('water', 'Eau', 'tablespoon', '15', 'ml', 'liquid'),
    ('milk', 'Lait', 'tablespoon', '15', 'ml', 'liquid'),
    ('cream', 'Crème', 'tablespoon', '15', 'ml', 'liquid'),
    ('vinegar', 'Vinaigre', 'tablespoon', '15', 'ml', 'liquid'),
    ('soy_sauce', 'Sauce soja', 'tablespoon', '15', 'ml', 'liquid'),
    ('honey', 'Miel', 'tablespoon', '21', 'g', 'liquid'),
    ('lemon_juice', 'Jus de citron', 'tablespoon', '15', 'ml', 'liquid'),
    ('oil', 'Huile (de cuisson)', 'teaspoon', '5', 'ml', 'liquid'),
    ('vanilla_extract', 'Extrait de vanille', 'teaspoon', '5', 'ml', 'liquid'),
    ('lemon_juice', 'Jus de citron', 'teaspoon', '5', 'ml', 'liquid'),
    ('honey', 'Miel', 'teaspoon', '7', 'g', 'liquid'),
    ('butter', 'Beurre', 'cup', '225', 'g', 'fat'),
    ('lard', 'Saindoux / graisse', 'cup', '205', 'g', 'fat'),
    ('butter', 'Beurre', 'tablespoon', '14', 'g', 'fat'),
    ('lard', 'Saindoux / graisse', 'tablespoon', '13', 'g', 'fat'),
    ('garlic', 'Ail (1 gousse)', 'clove', '3', 'g', 'other'),
    ('salt', 'Sel', 'pinch', '1', 'g', 'other'),
    ('pepper', 'Poivre', 'pinch', '0.5', 'g', 'other'),
    ('yeast_fresh', 'Levure fraîche', 'cube', '42', 'g', 'other'),
    ('gelatin', 'Gélatine', 'sheet', '2', 'g', 'other'),
]

_SYSTEM_CONVERSIONS_ES: list[tuple[str, str, str, str, str, str]] = [
    ('flour', 'Harina (trigo)', 'cup', '125', 'g', 'dry'),
    ('sugar', 'Azúcar (granulado)', 'cup', '200', 'g', 'dry'),
    ('powdered_sugar', 'Azúcar glas', 'cup', '120', 'g', 'dry'),
    ('brown_sugar', 'Azúcar moreno', 'cup', '220', 'g', 'dry'),
    ('breadcrumbs', 'Pan rallado', 'cup', '110', 'g', 'dry'),
    ('oats', 'Copos de avena', 'cup', '90', 'g', 'dry'),
    ('rice', 'Arroz (crudo)', 'cup', '185', 'g', 'dry'),
    ('grated_cheese', 'Queso rallado', 'cup', '100', 'g', 'dry'),
    ('cocoa', 'Cacao en polvo', 'cup', '85', 'g', 'dry'),
    ('nuts', 'Frutos secos (picados)', 'cup', '140', 'g', 'dry'),
    ('cornstarch', 'Almidón de maíz', 'cup', '130', 'g', 'dry'),
    ('semolina', 'Sémola', 'cup', '170', 'g', 'dry'),
    ('dried_fruit', 'Fruta seca', 'cup', '150', 'g', 'dry'),
    ('coconut_flakes', 'Coco rallado', 'cup', '80', 'g', 'dry'),
    ('potato_starch', 'Fécula de patata', 'cup', '150', 'g', 'dry'),
    ('almond_flour', 'Harina de almendra', 'cup', '95', 'g', 'dry'),
    ('flour', 'Harina (trigo)', 'tablespoon', '10', 'g', 'dry'),
    ('sugar', 'Azúcar (granulado)', 'tablespoon', '13', 'g', 'dry'),
    ('powdered_sugar', 'Azúcar glas', 'tablespoon', '8', 'g', 'dry'),
    ('cocoa', 'Cacao en polvo', 'tablespoon', '6', 'g', 'dry'),
    ('cornstarch', 'Almidón de maíz', 'tablespoon', '8', 'g', 'dry'),
    ('breadcrumbs', 'Pan rallado', 'tablespoon', '7', 'g', 'dry'),
    ('rice', 'Arroz (crudo)', 'tablespoon', '12', 'g', 'dry'),
    ('oats', 'Copos de avena', 'tablespoon', '6', 'g', 'dry'),
    ('sugar', 'Azúcar (granulado)', 'teaspoon', '4', 'g', 'dry'),
    ('salt', 'Sal', 'teaspoon', '6', 'g', 'dry'),
    ('baking_powder', 'Levadura en polvo', 'teaspoon', '4', 'g', 'dry'),
    ('baking_soda', 'Bicarbonato de sodio', 'teaspoon', '5', 'g', 'dry'),
    ('cinnamon', 'Canela', 'teaspoon', '3', 'g', 'dry'),
    ('pepper', 'Pimienta (molida)', 'teaspoon', '2', 'g', 'dry'),
    ('vanilla_sugar', 'Azúcar avainillado', 'teaspoon', '4', 'g', 'dry'),
    ('cocoa', 'Cacao en polvo', 'teaspoon', '2', 'g', 'dry'),
    ('water', 'Agua', 'cup', '250', 'ml', 'liquid'),
    ('milk', 'Leche', 'cup', '250', 'ml', 'liquid'),
    ('cream', 'Nata', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Aceite (de cocina)', 'cup', '220', 'ml', 'liquid'),
    ('broth', 'Caldo', 'cup', '250', 'ml', 'liquid'),
    ('juice', 'Zumo', 'cup', '250', 'ml', 'liquid'),
    ('wine', 'Vino (de cocina)', 'cup', '250', 'ml', 'liquid'),
    ('vinegar', 'Vinagre', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Aceite (de cocina)', 'tablespoon', '14', 'ml', 'liquid'),
    ('water', 'Agua', 'tablespoon', '15', 'ml', 'liquid'),
    ('milk', 'Leche', 'tablespoon', '15', 'ml', 'liquid'),
    ('cream', 'Nata', 'tablespoon', '15', 'ml', 'liquid'),
    ('vinegar', 'Vinagre', 'tablespoon', '15', 'ml', 'liquid'),
    ('soy_sauce', 'Salsa de soja', 'tablespoon', '15', 'ml', 'liquid'),
    ('honey', 'Miel', 'tablespoon', '21', 'g', 'liquid'),
    ('lemon_juice', 'Zumo de limón', 'tablespoon', '15', 'ml', 'liquid'),
    ('oil', 'Aceite (de cocina)', 'teaspoon', '5', 'ml', 'liquid'),
    ('vanilla_extract', 'Extracto de vainilla', 'teaspoon', '5', 'ml', 'liquid'),
    ('lemon_juice', 'Zumo de limón', 'teaspoon', '5', 'ml', 'liquid'),
    ('honey', 'Miel', 'teaspoon', '7', 'g', 'liquid'),
    ('butter', 'Mantequilla', 'cup', '225', 'g', 'fat'),
    ('lard', 'Manteca / grasa', 'cup', '205', 'g', 'fat'),
    ('butter', 'Mantequilla', 'tablespoon', '14', 'g', 'fat'),
    ('lard', 'Manteca / grasa', 'tablespoon', '13', 'g', 'fat'),
    ('garlic', 'Ajo (1 diente)', 'clove', '3', 'g', 'other'),
    ('salt', 'Sal', 'pinch', '1', 'g', 'other'),
    ('pepper', 'Pimienta', 'pinch', '0.5', 'g', 'other'),
    ('yeast_fresh', 'Levadura fresca', 'cube', '42', 'g', 'other'),
    ('gelatin', 'Gelatina', 'sheet', '2', 'g', 'other'),
]

_SYSTEM_CONVERSIONS_PT: list[tuple[str, str, str, str, str, str]] = [
    ('flour', 'Farinha (trigo)', 'cup', '125', 'g', 'dry'),
    ('sugar', 'Açúcar (refinado)', 'cup', '200', 'g', 'dry'),
    ('powdered_sugar', 'Açúcar de confeiteiro', 'cup', '120', 'g', 'dry'),
    ('brown_sugar', 'Açúcar mascavo', 'cup', '220', 'g', 'dry'),
    ('breadcrumbs', 'Farinha de rosca', 'cup', '110', 'g', 'dry'),
    ('oats', 'Flocos de aveia', 'cup', '90', 'g', 'dry'),
    ('rice', 'Arroz (cru)', 'cup', '185', 'g', 'dry'),
    ('grated_cheese', 'Queijo ralado', 'cup', '100', 'g', 'dry'),
    ('cocoa', 'Cacau em pó', 'cup', '85', 'g', 'dry'),
    ('nuts', 'Nozes (picadas)', 'cup', '140', 'g', 'dry'),
    ('cornstarch', 'Amido de milho', 'cup', '130', 'g', 'dry'),
    ('semolina', 'Sêmola', 'cup', '170', 'g', 'dry'),
    ('dried_fruit', 'Fruta seca', 'cup', '150', 'g', 'dry'),
    ('coconut_flakes', 'Coco ralado', 'cup', '80', 'g', 'dry'),
    ('potato_starch', 'Amido de batata', 'cup', '150', 'g', 'dry'),
    ('almond_flour', 'Farinha de amêndoa', 'cup', '95', 'g', 'dry'),
    ('flour', 'Farinha (trigo)', 'tablespoon', '10', 'g', 'dry'),
    ('sugar', 'Açúcar (refinado)', 'tablespoon', '13', 'g', 'dry'),
    ('powdered_sugar', 'Açúcar de confeiteiro', 'tablespoon', '8', 'g', 'dry'),
    ('cocoa', 'Cacau em pó', 'tablespoon', '6', 'g', 'dry'),
    ('cornstarch', 'Amido de milho', 'tablespoon', '8', 'g', 'dry'),
    ('breadcrumbs', 'Farinha de rosca', 'tablespoon', '7', 'g', 'dry'),
    ('rice', 'Arroz (cru)', 'tablespoon', '12', 'g', 'dry'),
    ('oats', 'Flocos de aveia', 'tablespoon', '6', 'g', 'dry'),
    ('sugar', 'Açúcar (refinado)', 'teaspoon', '4', 'g', 'dry'),
    ('salt', 'Sal', 'teaspoon', '6', 'g', 'dry'),
    ('baking_powder', 'Fermento em pó', 'teaspoon', '4', 'g', 'dry'),
    ('baking_soda', 'Bicarbonato de sódio', 'teaspoon', '5', 'g', 'dry'),
    ('cinnamon', 'Canela', 'teaspoon', '3', 'g', 'dry'),
    ('pepper', 'Pimenta (moída)', 'teaspoon', '2', 'g', 'dry'),
    ('vanilla_sugar', 'Açúcar de baunilha', 'teaspoon', '4', 'g', 'dry'),
    ('cocoa', 'Cacau em pó', 'teaspoon', '2', 'g', 'dry'),
    ('water', 'Água', 'cup', '250', 'ml', 'liquid'),
    ('milk', 'Leite', 'cup', '250', 'ml', 'liquid'),
    ('cream', 'Creme de leite', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Óleo (de cozinha)', 'cup', '220', 'ml', 'liquid'),
    ('broth', 'Caldo', 'cup', '250', 'ml', 'liquid'),
    ('juice', 'Suco', 'cup', '250', 'ml', 'liquid'),
    ('wine', 'Vinho (de cozinha)', 'cup', '250', 'ml', 'liquid'),
    ('vinegar', 'Vinagre', 'cup', '250', 'ml', 'liquid'),
    ('oil', 'Óleo (de cozinha)', 'tablespoon', '14', 'ml', 'liquid'),
    ('water', 'Água', 'tablespoon', '15', 'ml', 'liquid'),
    ('milk', 'Leite', 'tablespoon', '15', 'ml', 'liquid'),
    ('cream', 'Creme de leite', 'tablespoon', '15', 'ml', 'liquid'),
    ('vinegar', 'Vinagre', 'tablespoon', '15', 'ml', 'liquid'),
    ('soy_sauce', 'Molho de soja', 'tablespoon', '15', 'ml', 'liquid'),
    ('honey', 'Mel', 'tablespoon', '21', 'g', 'liquid'),
    ('lemon_juice', 'Suco de limão', 'tablespoon', '15', 'ml', 'liquid'),
    ('oil', 'Óleo (de cozinha)', 'teaspoon', '5', 'ml', 'liquid'),
    ('vanilla_extract', 'Extrato de baunilha', 'teaspoon', '5', 'ml', 'liquid'),
    ('lemon_juice', 'Suco de limão', 'teaspoon', '5', 'ml', 'liquid'),
    ('honey', 'Mel', 'teaspoon', '7', 'g', 'liquid'),
    ('butter', 'Manteiga', 'cup', '225', 'g', 'fat'),
    ('lard', 'Banha / gordura', 'cup', '205', 'g', 'fat'),
    ('butter', 'Manteiga', 'tablespoon', '14', 'g', 'fat'),
    ('lard', 'Banha / gordura', 'tablespoon', '13', 'g', 'fat'),
    ('garlic', 'Alho (1 dente)', 'clove', '3', 'g', 'other'),
    ('salt', 'Sal', 'pinch', '1', 'g', 'other'),
    ('pepper', 'Pimenta', 'pinch', '0.5', 'g', 'other'),
    ('yeast_fresh', 'Fermento fresco', 'cube', '42', 'g', 'other'),
    ('gelatin', 'Gelatina', 'sheet', '2', 'g', 'other'),
]

_SYSTEM_CONVERSIONS_BY_LANG: dict[str, list[tuple[str, str, str, str, str, str]]] = {
    'en': _SYSTEM_CONVERSIONS_EN,
    'pl': _SYSTEM_CONVERSIONS_PL,
    'de': _SYSTEM_CONVERSIONS_DE,
    'fr': _SYSTEM_CONVERSIONS_FR,
    'es': _SYSTEM_CONVERSIONS_ES,
    'pt': _SYSTEM_CONVERSIONS_PT,
}


async def seed_system_conversions(db: AsyncSession) -> int:
    """Insert system-wide conversion defaults if they don't exist yet.

    Seeds all supported languages. Returns the number of rows inserted.
    """
    result = await db.execute(
        select(
            UnitConversion.ingredient_key,
            UnitConversion.source_unit,
            UnitConversion.lang,
        ).where(UnitConversion.organization_id.is_(None))
    )
    existing = {(r.ingredient_key, r.source_unit, r.lang) for r in result.all()}

    added = 0
    for lang, conversions in _SYSTEM_CONVERSIONS_BY_LANG.items():
        for key, name, unit, qty, m_unit, cat in conversions:
            if (key, unit, lang) in existing:
                continue
            db.add(
                UnitConversion(
                    organization_id=None,
                    lang=lang,
                    ingredient_key=key,
                    ingredient_name=name,
                    source_unit=unit,
                    metric_quantity=Decimal(qty),
                    metric_unit=m_unit,
                    category=cat,
                    is_system=True,
                )
            )
            added += 1

    if added:
        await db.flush()
        log.info('Seeded %d system unit conversions', added)
    return added


# ---------------------------------------------------------------------------
# Query helpers
# ---------------------------------------------------------------------------


def render_conversion_table(conversions: list[UnitConversion]) -> str | None:
    """Render conversions as prompt-friendly text grouped by source unit.

    Returns ``None`` when the list is empty so the caller can fall back to
    a hardcoded table.
    """
    if not conversions:
        return None
    by_unit: dict[str, list[UnitConversion]] = {}
    for conv in conversions:
        by_unit.setdefault(conv.source_unit, []).append(conv)
    lines: list[str] = []
    for unit, entries in sorted(by_unit.items()):
        parts = [f'1 {unit}:']
        for e in entries:
            parts.append(
                f'  {e.ingredient_name} \u2248 {e.metric_quantity} {e.metric_unit}'
            )
        lines.append('\n'.join(parts))
    return '\n'.join(lines)


async def list_conversions(
    db: AsyncSession,
    organization_id: UUID,
    lang: str,
) -> list[UnitConversion]:
    """Return one conversion per (ingredient, unit) for a reader of *lang*.

    System defaults come in *lang*, or in English when *lang* has none seeded.
    The organization's own rows are listed whatever language they were written
    in and win over a system default; among several of them the one in *lang*
    wins, then the English one.
    """
    system_lang = lang if lang in _SYSTEM_CONVERSIONS_BY_LANG else 'en'
    result = await db.execute(
        select(UnitConversion)
        .where(
            or_(
                and_(
                    UnitConversion.organization_id.is_(None),
                    UnitConversion.lang == system_lang,
                ),
                UnitConversion.organization_id == organization_id,
            ),
        )
        .order_by(
            UnitConversion.category,
            UnitConversion.ingredient_key,
            UnitConversion.source_unit,
            UnitConversion.lang,
        )
    )

    def preference(row: UnitConversion) -> tuple[bool, bool, bool]:
        return (row.organization_id is not None, row.lang == lang, row.lang == 'en')

    seen: dict[tuple[str, str], UnitConversion] = {}
    for row in result.scalars():
        # One row per ingredient and measure: a row saved before the source
        # unit was folded onto the catalogue symbol ("łyżka", "tablespoon")
        # and one saved after ("tbsp") are the same unit to a picker.
        k = (row.ingredient_key, canonical_unit_symbol(row.source_unit))
        if k not in seen or preference(row) > preference(seen[k]):
            seen[k] = row
    return list(seen.values())


async def get_conversion(
    db: AsyncSession, conversion_id: UUID, organization_id: UUID | None = None
) -> UnitConversion | None:
    result = await db.execute(
        select(UnitConversion).where(UnitConversion.id == conversion_id)
    )
    conv = result.scalars().first()
    if not conv:
        return None
    if conv.organization_id is not None and conv.organization_id != organization_id:
        return None
    return conv


def _normalized[V](fields: dict[str, V]) -> dict[str, V]:
    """The spelling a conversion is stored in, on a create and on an edit.

    Text is stripped, and everything but the display name is lower-cased, so a
    case variant of a taken (ingredient, unit) meets the unique index. The
    source unit folds onto the catalogue's symbol too: "łyżka", "tablespoon"
    and "TBSP" are one unit to the recipe line's picker, and storing three
    spellings would give it three rows to choose between.
    """
    stored: dict[str, V] = {}
    for field, value in fields.items():
        if isinstance(value, str):
            text = value.strip()
            if field != 'ingredient_name':
                text = text.lower()
            if field == 'source_unit':
                text = canonical_unit_symbol(text)
            value = cast(V, text)
        stored[field] = value
    return stored


async def create_conversion(
    db: AsyncSession,
    organization_id: UUID,
    ingredient_key: str | None,
    ingredient_name: str,
    source_unit: str,
    metric_quantity: Decimal,
    metric_unit: str,
    category: str = 'other',
    lang: str = 'en',
) -> UnitConversion:
    """Create an org-specific conversion (or override a system default).

    The display name is the key a person can type: a form that asks for a
    second, English name makes the polish name they have already written
    insufficient for their own table. ``ingredient_key`` is still honoured
    when a caller has one — the AI import's canonical name, or the key of the
    system row being overridden — and derived from the name otherwise.

    A second conversion for the same (ingredient, unit, language) in the same
    organization is refused with 409: the unique index holds one row per key,
    and a caller who wants different numbers edits the row rather than adding
    a twin. The savepoint keeps that refusal from poisoning the request's
    transaction — without it the constraint surfaced as a bare 500.
    """
    text = _normalized(
        {
            'ingredient_key': ingredient_key or normalize_name(ingredient_name),
            'ingredient_name': ingredient_name,
            'source_unit': source_unit,
            'metric_unit': metric_unit,
            'category': category,
        }
    )
    conv = UnitConversion(
        organization_id=organization_id,
        lang=lang,
        metric_quantity=metric_quantity,
        is_system=False,
        **text,
    )
    try:
        async with db.begin_nested():
            db.add(conv)
            await db.flush()
    except IntegrityError as exc:
        if hit_constraint(exc, _CONVERSION_UNIQUE):
            raise await _conversion_exists(
                db,
                organization_id,
                text['ingredient_key'],
                text['source_unit'],
                lang,
            ) from exc
        raise
    await db.flush()
    await db.refresh(conv)
    return conv


async def update_conversion(
    db: AsyncSession,
    conversion_id: UUID,
    organization_id: UUID,
    **updates: object,
) -> UnitConversion | None:
    """Update an existing conversion. System defaults can't be edited — create an override instead."""
    conv = await get_conversion(db, conversion_id, organization_id)
    if not conv:
        return None

    if conv.organization_id is None:
        return await create_conversion(
            db,
            organization_id=organization_id,
            ingredient_key=updates.get('ingredient_key', conv.ingredient_key),  # type: ignore[arg-type]
            ingredient_name=updates.get('ingredient_name', conv.ingredient_name),  # type: ignore[arg-type]
            source_unit=updates.get('source_unit', conv.source_unit),  # type: ignore[arg-type]
            metric_quantity=updates.get('metric_quantity', conv.metric_quantity),  # type: ignore[arg-type]
            metric_unit=updates.get('metric_unit', conv.metric_unit),  # type: ignore[arg-type]
            category=updates.get('category', conv.category),  # type: ignore[arg-type]
            lang=conv.lang,
        )

    changes = {
        key: value
        for key, value in _normalized(updates).items()
        if hasattr(conv, key) and value is not None
    }
    # The key the edit asks for, read before the savepoint: rolling it back
    # expires the instance.
    ingredient_key = str(changes.get('ingredient_key', conv.ingredient_key))
    source_unit = str(changes.get('source_unit', conv.source_unit))
    lang = conv.lang
    try:
        # Opening a savepoint flushes what is already pending, so the changes
        # are applied inside it.
        async with db.begin_nested():
            for key, value in changes.items():
                setattr(conv, key, value)
            await db.flush()
    except IntegrityError as exc:
        if hit_constraint(exc, _CONVERSION_UNIQUE):
            raise await _conversion_exists(
                db, organization_id, ingredient_key, source_unit, lang
            ) from exc
        raise
    await db.flush()
    await db.refresh(conv)
    return conv


async def delete_conversion(
    db: AsyncSession,
    conversion_id: UUID,
    organization_id: UUID,
) -> bool:
    """Delete an org-specific conversion. System defaults cannot be deleted."""
    conv = await get_conversion(db, conversion_id, organization_id)
    if not conv or conv.organization_id is None:
        return False
    await db.delete(conv)
    await db.flush()
    return True
