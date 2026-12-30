"""UOM conversion helpers for recipe availability, cost and picking.

All of them delegate to the core converter (``core_api.uoms``), and an impossible
conversion is ``None``, never the same number back: 400 g and 7 pieces are not
comparable until something says what one piece weighs.
"""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
from typing import Protocol, cast
from uuid import UUID

from app.core.contracts import ProductTemplateDTO, UomDTO
from app.core.uom_resolver import UOM_ALIASES, canonical_unit_symbol


class UomLike(Protocol):
    """The UOM attributes the helpers read; both the ORM ``Uom`` and ``UomDTO`` fit."""

    @property
    def id(self) -> UUID: ...

    @property
    def category_id(self) -> UUID: ...

    @property
    def factor(self) -> Decimal: ...


class PackagedTemplate(Protocol):
    """The template fields that bridge a countable unit to a physical measure.

    ``weight_value`` / ``volume_value`` state what one stock unit of the template
    amounts to (1 piece = 500 g).
    """

    @property
    def uom_id(self) -> UUID | None: ...

    @property
    def weight_value(self) -> Decimal | float | None: ...

    @property
    def weight_uom_id(self) -> UUID | None: ...

    @property
    def volume_value(self) -> Decimal | float | None: ...

    @property
    def volume_uom_id(self) -> UUID | None: ...


class MetricConversionLike(Protocol):
    """A conversion-table row: what one household unit of one ingredient amounts to.

    Structural, so this module does not depend on the recipes model or the service
    that loads the rows.
    """

    @property
    def quantity(self) -> Decimal: ...

    @property
    def metric_unit(self) -> str: ...


def _convert_qty_to_uom(
    qty: Decimal,
    source_uom: UomLike | None,
    target_uom: UomLike | None,
) -> Decimal | None:
    """Convert *qty* by the units' factor ratio.

    ``None`` when a unit is missing, the categories differ or the target factor is
    zero.
    """
    from app.core.public_api import core_api

    converted, ok = core_api.uoms.convert_quantity(
        qty,
        cast('UomDTO | None', source_uom),
        cast('UomDTO | None', target_uom),
    )
    return converted if ok else None


def convert_qty_for_template(
    qty: Decimal,
    source_uom: UomLike | None,
    target_uom: UomLike | None,
    template: PackagedTemplate | None = None,
    uoms_by_id: Mapping[UUID, UomLike] | None = None,
) -> Decimal | None:
    """Convert *qty* into *target_uom*, or return None when the measures don't meet.

    Across kinds of unit the answer goes through what one stock unit of *template*
    weighs or holds. ``None`` is not "there is none left", and callers must not
    collapse the two.
    """
    from app.core.public_api import core_api

    if source_uom is None and target_uom is None:
        return qty
    converted, ok = core_api.uoms.convert_for_product(
        qty,
        cast('UomDTO | None', source_uom),
        cast('UomDTO | None', target_uom),
        cast('ProductTemplateDTO | None', template),
        cast('Mapping[UUID, UomDTO]', uoms_by_id or {}),
    )
    return converted if ok else None


def convert_line_qty_for_template(
    qty: Decimal,
    source_uom: UomLike | None,
    target_uom: UomLike | None,
    template: PackagedTemplate | None = None,
    uoms_by_id: Mapping[UUID, UomLike] | None = None,
    *,
    household: MetricConversionLike | None = None,
    household_uom: UomLike | None = None,
    uoms_by_symbol: Mapping[str, UomLike] | None = None,
) -> Decimal | None:
    """Convert a recipe line's amount, reading its household measure first.

    What a tablespoon amounts to depends on the ingredient (10 g of flour, 21 g of
    honey), so no factor ratio answers it. The conversion table's row restates it in a
    metric unit, which then goes through the ordinary bridge. Without a usable row the
    plain conversion answers.
    """
    if household is not None and household_uom is not None:
        metric_uom = (uoms_by_symbol or {}).get(household.metric_unit)
        if metric_uom is not None:
            if source_uom is not None and household_uom.id == source_uom.id:
                converted = convert_qty_for_template(
                    qty * household.quantity,
                    metric_uom,
                    target_uom,
                    template,
                    uoms_by_id,
                )
                if converted is not None:
                    return converted
            elif target_uom is not None and household_uom.id == target_uom.id:
                in_metric = convert_qty_for_template(
                    qty, source_uom, metric_uom, template, uoms_by_id
                )
                if in_metric is not None and household.quantity:
                    return in_metric / household.quantity
    return convert_qty_for_template(qty, source_uom, target_uom, template, uoms_by_id)


# Kitchen words of the maintained languages beside the core's aliases. Kept here:
# "el" and "tl" mean spoons in a recipe line, not in a stock sheet.
_KITCHEN_WORDS: dict[str, str] = {
    word: symbol
    for symbol, words in {
        'tbsp': (
            'tbsps', 'el', 'esslöffel', 'c. à soupe', 'cuillère à soupe',
            'cuillères à soupe', 'cda', 'cucharada', 'cucharadas',
            'colher de sopa', 'colheres de sopa',
        ),
        'tsp': (
            'tsps', 'tl', 'teelöffel', 'c. à café', 'cuillère à café',
            'cuillères à café', 'cdta', 'cucharadita', 'cucharaditas',
            'colher de chá', 'colheres de chá',
        ),
        'cup': ('tasse', 'tassen', 'tasses', 'taza', 'tazas', 'xícara', 'xícaras'),
        'pinch': ('prise', 'prisen', 'pincée', 'pincées', 'pizca', 'pizcas',
                  'pitada', 'pitadas'),
        'clove': ('zehe', 'zehen', 'gousse', 'gousses', 'diente', 'dientes',
                  'dente', 'dentes'),
    }.items()
    for word in words
}  # fmt: skip


def original_unit_symbol(text: str | None) -> str | None:
    """The unit symbol an imported line's source word names ("cups" is ``cup``).

    A word that names no unit comes back as it is, lowercased.
    """
    if not text:
        return None
    word = text.strip().lower().rstrip('.')
    return _KITCHEN_WORDS.get(word) or canonical_unit_symbol(word)


def names_known_unit(text: str | None) -> bool:
    """Whether the catalogue can name the unit *text* stands for."""
    return original_unit_symbol(text) in UOM_ALIASES.values()
