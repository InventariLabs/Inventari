"""Recipe cost estimates, on the shared Core stock-unit cost policy.

Priced layers come before current supplier offers; the price typed on the ingredient
is the final fallback. Quantities are converted to the price's unit before a rate is
applied.
"""

from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ProductTemplateDTO, UomDTO
from app.core.cost_estimates import UnitCostEstimate
from app.core.money import quantise
from app.core.public_api import core_api

from ._availability import StockContext, build_stock_context, resolve_template
from ._helpers import display_servings
from ._types import CostEstimate, IngredientCost
from ._uom_helpers import convert_line_qty_for_template
from .unit_conversion_service import MetricConversion

if TYPE_CHECKING:
    from app.modules.recipes.models import Recipe, RecipeIngredient


# 'avco' | 'supplier' | 'last_purchase' | 'typed' | 'ingredient' | 'none'
_PriceSource = str


async def get_recipe_cost(
    db: AsyncSession,
    recipe: Recipe,
    org_id: UUID,
    servings: int | Decimal,
) -> CostEstimate:
    """Estimate recipe cost for the given serving count.

    Returns a dict matching the ``RecipeCost`` schema; ``price_source`` says where
    each ingredient's price came from.
    """
    from ._scaling import resolve_multiplier

    scale = resolve_multiplier(recipe.servings, servings, None)

    # The implicit currency of an ingredient's own price that names none.
    org = await core_api.organizations.get_async(db, org_id)
    org_currency = org.currency if org and org.currency else None

    ingredient_results: list[IngredientCost] = []
    total_cost = Decimal('0')
    currencies: set[str] = set()
    missing_cost: list[str] = []
    costed_count = 0
    total_ingredients = 0

    context = await build_stock_context(db, list(recipe.ingredients), org_id)
    uoms_by_id = {
        uom.id: uom for uom in await core_api.uoms.list_for_org_async(db, org_id)
    }

    templates = [
        resolve_template(ingredient, context) for ingredient in recipe.ingredients
    ]
    estimates = await core_api.valuation.estimate_unit_cost_async(
        db, org_id, [template.id for template in templates if template is not None]
    )

    for ingredient in recipe.ingredients:
        # Every ingredient counts, priced or not. Counting only the priced ones would
        # report full coverage over one costed ingredient out of six.
        total_ingredients += 1

        required_qty = Decimal(str(ingredient.quantity)) * scale
        # From the loaded batch, not the relationship: one query for the whole
        # request, whichever way the caller loaded the recipe.
        ingredient_uom = (
            uoms_by_id.get(ingredient.uom_id) if ingredient.uom_id else None
        )
        uom_symbol = ingredient_uom.symbol if ingredient_uom else None

        ingredient_cost, currency, source = _ingredient_cost(
            org_currency,
            ingredient,
            required_qty,
            ingredient_uom,
            context,
            uoms_by_id,
            estimates,
            context.conversion_for(ingredient.name, ingredient_uom),
        )

        if ingredient_cost is None:
            missing_cost.append(ingredient.name)
            ingredient_results.append(
                {
                    'ingredient_name': ingredient.name,
                    'quantity': float(required_qty),
                    'uom': uom_symbol,
                    'estimated_cost': None,
                    'currency': None,
                    'has_price_data': False,
                    'price_source': source,
                }
            )
            continue

        # Shared product prices are in the organization's currency; a manually priced
        # ingredient may name another.
        if currency:
            currencies.add(currency)
            if len(currencies) > 1:
                missing_cost.append(ingredient.name)
                ingredient_results.append(
                    {
                        'ingredient_name': ingredient.name,
                        'quantity': float(required_qty),
                        'uom': uom_symbol,
                        'estimated_cost': None,
                        'currency': currency,
                        'has_price_data': False,
                        'price_source': source,
                    }
                )
                continue

        costed_count += 1
        # Each line is rounded to grosze and the total sums them, so the lines add up
        # to it.
        total_cost += quantise(ingredient_cost)

        ingredient_results.append(
            {
                'ingredient_name': ingredient.name,
                'quantity': float(required_qty),
                'uom': uom_symbol,
                # Quantized in Decimal (HALF_UP) before the wire's float:
                # round(float(...)) rounds in binary, where 2.675 is 2.67499999....
                'estimated_cost': float(quantise(ingredient_cost)),
                'currency': currency,
                'has_price_data': True,
                'price_source': source,
            }
        )

    mixed = len(currencies) > 1
    coverage = costed_count / total_ingredients if total_ingredients > 0 else 0.0
    estimated = float(total_cost) if (costed_count > 0 and not mixed) else None
    final_currency = currencies.pop() if len(currencies) == 1 else None

    return {
        'recipe_id': recipe.id,
        'servings': display_servings(servings),
        'estimated_cost': estimated,
        'currency': final_currency,
        'cost_coverage': round(coverage, 4),
        'mixed_currencies': mixed,
        'missing_cost_ingredients': missing_cost,
        'ingredients': ingredient_results,
    }


def _ingredient_cost(
    org_currency: str | None,
    ingredient: RecipeIngredient,
    required_qty: Decimal,
    ingredient_uom: UomDTO | None,
    context: StockContext,
    uoms_by_id: dict[UUID, UomDTO],
    estimates: dict[UUID, UnitCostEstimate],
    household: MetricConversion | None = None,
) -> tuple[Decimal | None, str | None, _PriceSource]:
    """Cost this ingredient's requirement: its product's price, else its own.

    The product's price is a measurement (valuation or an offer) and the typed one an
    estimate, so the typed one answers only when the product cannot.
    """
    cost, currency, source = _product_cost(
        ingredient,
        required_qty,
        ingredient_uom,
        context,
        uoms_by_id,
        estimates,
        household,
    )
    if cost is not None:
        return cost, currency, source
    own = _own_price_cost(
        ingredient,
        required_qty,
        ingredient_uom,
        org_currency,
        resolve_template(ingredient, context),
        uoms_by_id,
        household,
        context.uoms_by_symbol,
    )
    if own is not None:
        return own[0], own[1], 'ingredient'
    return cost, currency, source


def _own_price_cost(
    ingredient: RecipeIngredient,
    required_qty: Decimal,
    ingredient_uom: UomDTO | None,
    org_currency: str | None,
    template: ProductTemplateDTO | None,
    uoms_by_id: dict[UUID, UomDTO],
    household: MetricConversion | None = None,
    uoms_by_symbol: dict[str, UomDTO] | None = None,
) -> tuple[Decimal, str | None] | None:
    """The requirement priced by the ingredient's own price.

    The price is per ``price_uom_id`` (a kilogram of curing salt, a gram of saffron),
    so the requirement is converted into that unit first: 220 g at 4 a kilogram is
    0.88. A price with no unit is read per the line's unit. ``None`` when the two
    measures cannot meet.
    """
    if ingredient.price is None or ingredient.price < 0:
        return None
    price_uom = (
        uoms_by_id.get(ingredient.price_uom_id) if ingredient.price_uom_id else None
    )
    quantity: Decimal | None = required_qty
    if price_uom is not None and (
        ingredient_uom is None or price_uom.id != ingredient_uom.id
    ):
        quantity = convert_line_qty_for_template(
            required_qty,
            ingredient_uom,
            price_uom,
            template,
            uoms_by_id,
            household=household,
            household_uom=ingredient_uom,
            uoms_by_symbol=uoms_by_symbol,
        )
    elif ingredient.price_uom_id is not None and price_uom is None:
        return None
    if quantity is None:
        return None
    return (
        Decimal(str(ingredient.price)) * quantity,
        ingredient.price_currency or org_currency,
    )


def _product_cost(
    ingredient: RecipeIngredient,
    required_qty: Decimal,
    ingredient_uom: UomDTO | None,
    context: StockContext,
    uoms_by_id: dict[UUID, UomDTO],
    estimates: dict[UUID, UnitCostEstimate],
    household: MetricConversion | None = None,
) -> tuple[Decimal | None, str | None, _PriceSource]:
    """Cost this ingredient's requirement from its product, or None.

    The product comes from the shared matcher, so an ingredient typed by hand is
    priced like a linked one. Prices are per stock unit, so the requirement is
    converted first: a price per can times 400 grams would value one tin of chickpeas
    at four hundred. When the two measures cannot meet, the ingredient is unpriced.
    """
    template = resolve_template(ingredient, context)
    if template is None:
        return None, None, 'none'

    estimate = estimates.get(template.id, UnitCostEstimate())
    unit_price, currency = estimate.unit_cost, estimate.currency
    source = 'avco' if estimate.source == 'layers' else estimate.source
    if unit_price is None:
        return None, None, 'none'

    quantity = convert_line_qty_for_template(
        required_qty,
        ingredient_uom,
        uoms_by_id.get(template.uom_id) if template.uom_id else None,
        template,
        uoms_by_id,
        household=household,
        household_uom=ingredient_uom,
        uoms_by_symbol=context.uoms_by_symbol,
    )
    if quantity is None:
        return None, currency, source
    return unit_price * quantity, currency, source
