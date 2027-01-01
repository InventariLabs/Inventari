"""Pricing: a suggested sale price from cost and a target gross margin.

    sale_price_per_unit = cost_per_unit / (1 - margin/100)
    margin              = (sale - cost) / sale

The margin is kept in ``ProductTemplate.meta_data['maker']['target_margin_pct']``,
not in a column, because Core stays domain-neutral. The caller owns the
transaction.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundException, ServiceRejectionError
from app.core.logging import get_logger
from app.core.money import quantise
from app.core.public_api import core_api
from app.i18n.service import get_current_lang

from . import (
    bom_service,
    cost_breakdown,
    cost_rollup,
    ingredient_run,
    production_service,
)
from ._schemas_ingredient_run import IngredientRunInput

logger = get_logger(__name__)

META_NAMESPACE = 'maker'
DEFAULT_MARGIN_PCT = Decimal('30')


@dataclass(frozen=True)
class PricingOutcome:
    """A price, and enough context to know whether it means anything.

    A price of zero is a fact when the ingredients are free and a void when
    there are none; the counts tell which.
    """

    total_cost: Decimal
    ingredients_cost: Decimal
    fixed_cost: Decimal
    labour_cost: Decimal
    unit_cost: Decimal
    unit_sale_price: Decimal
    ingredient_count: int
    unrated_ingredient_count: int
    # Tells a product with no formula from a formula with no lines.
    recipe_state: str
    recipe_id: UUID | None


def compute_sale_price(
    unit_cost: Decimal,
    target_margin_pct: Decimal,
) -> Decimal:
    """Gross-margin pricing.

    >>> compute_sale_price(Decimal('10'), Decimal('50'))
    Decimal('20.00')
    >>> compute_sale_price(Decimal('0.0018'), Decimal('30'))
    Decimal('0.0026')

    A cost finer than the currency's smallest place makes a price finer too:
    at two places 0.0026 would read as 0.00, free to sell.
    """
    if target_margin_pct < 0:
        raise ServiceRejectionError('margin_negative')
    if target_margin_pct >= 100:
        raise ServiceRejectionError('margin_too_high')

    margin = target_margin_pct / Decimal('100')
    gross = unit_cost if margin == 0 else unit_cost / (Decimal('1') - margin)
    # A cost below 0.01 is a rate (a product kept in grams), and so is its
    # price. A larger one gets the two places a price is charged in.
    places = 4 if Decimal('0') < unit_cost < Decimal('0.01') else 2
    return quantise(gross, places)


def _read_maker_meta(template_meta: dict[str, Any] | None) -> dict[str, Any]:
    if not template_meta:
        return {}
    nested = template_meta.get(META_NAMESPACE)
    return nested if isinstance(nested, dict) else {}


def _coerce_margin(raw: Any, default: Decimal) -> Decimal:
    """Coerce a stored ``target_margin_pct`` to a safe Decimal in [0, 100)."""
    if raw is None:
        return default
    try:
        value = Decimal(str(raw))
    except InvalidOperation as exc:
        logger.warning(
            'Invalid stored margin value %r, using default %s: %s',
            raw,
            default,
            exc,
        )
        return default
    if not value.is_finite() or value < 0 or value >= 100:
        return default
    return value


async def compute_pricing(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
    produced_qty: Decimal,
    target_margin_pct: Decimal,
    *,
    recipe_id: UUID | None = None,
    from_ingredients: IngredientRunInput | None = None,
    output_location_id: UUID | None = None,
) -> PricingOutcome:
    """Compute unit cost and sale price for a planned production.

    *from_ingredients* is a run sized by what goes into it: the price rests on
    those quantities, as the form's preview does, not on the formula. Another
    *produced_qty* than they give scales them. Without *recipe_id* the
    product's default formula answers.

    A product the organization does not have, and a margin of 100% or more, are
    refused. A unit cost of zero may mean an empty formula or one nobody has
    priced; ``ingredient_count`` tells which.
    """
    template = await core_api.product_templates.get_async(
        db, organization_id, template_id
    )
    if template is None:
        raise NotFoundException('template', get_current_lang())

    if from_ingredients is not None:
        return await _price_the_stated_run(
            db,
            organization_id,
            template_id,
            produced_qty,
            target_margin_pct,
            recipe_id=recipe_id,
            from_ingredients=from_ingredients,
            output_location_id=output_location_id,
        )

    recipe = (
        await production_service.recipe_of(db, organization_id, template_id, recipe_id)
        if recipe_id is not None
        else await bom_service.find_default_recipe(db, organization_id, template_id)
    )

    rollup = await cost_rollup.compute_cost_rollup(
        db,
        organization_id,
        template_id,
        produced_qty,
        recipe_id=recipe.id if recipe is not None else None,
    )

    # As on the recipe page and the run, so a price built on this cost never
    # sits below what the run costs.
    fixed_cost, labour_cost = (
        await cost_rollup.overheads_for_qty(db, organization_id, recipe, produced_qty)
        if recipe is not None
        else (Decimal('0.00'), Decimal('0.00'))
    )
    fixed_cost = quantise(fixed_cost)
    labour_cost = quantise(labour_cost)
    total_cost = rollup.total + fixed_cost + labour_cost

    if produced_qty <= 0:
        unit_cost = Decimal('0')
        exact_unit_cost = Decimal('0')
    else:
        # The unit cost divides the total of rounded parts, so the calculator,
        # the preview and the recipe tab quote one figure. Four places, as a
        # stored rate has: a gram can cost 0.0007.
        exact_unit_cost = total_cost / produced_qty
        unit_cost = quantise(exact_unit_cost, 4)

    recipe_state = (
        'no_recipe'
        if recipe is None
        else ('empty' if rollup.ingredient_count == 0 else 'has_lines')
    )

    return PricingOutcome(
        total_cost=total_cost,
        ingredients_cost=rollup.total,
        fixed_cost=fixed_cost,
        labour_cost=labour_cost,
        unit_cost=unit_cost,
        unit_sale_price=compute_sale_price(exact_unit_cost, target_margin_pct),
        ingredient_count=rollup.ingredient_count,
        unrated_ingredient_count=rollup.unrated_count,
        recipe_state=recipe_state,
        recipe_id=recipe.id if recipe is not None else None,
    )


async def _price_the_stated_run(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
    produced_qty: Decimal,
    target_margin_pct: Decimal,
    *,
    recipe_id: UUID | None,
    from_ingredients: IngredientRunInput,
    output_location_id: UUID | None,
) -> PricingOutcome:
    """Price the quantities put into a run, as the form's preview costs them.

    Another *produced_qty* than those quantities give takes as much more or less
    of each. Overheads follow the batches put in, as in ``preview_production``,
    so the two figures agree.
    """
    recipe = await production_service.recipe_of(
        db, organization_id, template_id, recipe_id
    )
    plan = await ingredient_run.plan_stated(
        db, organization_id, recipe, from_ingredients
    )
    # The form sends the estimate at three places, and it can hold more: that
    # is the same run, not another quantity.
    qty = (
        plan.planned_qty
        if quantise(plan.planned_qty, 3) == produced_qty
        else produced_qty
    )
    breakdown = await cost_breakdown.compute_breakdown(
        db,
        organization_id,
        template_id,
        qty,
        recipe_id=recipe.id,
        output_location_id=output_location_id,
        formula=plan.formula,
        overheads_qty=plan.batches * recipe.batch_yield_qty * qty / plan.planned_qty,
        whole=True,
    )
    # None when the whole run costs nothing.
    exact_unit_cost = breakdown.unit_cost or Decimal('0')
    return PricingOutcome(
        total_cost=breakdown.total_cost,
        ingredients_cost=breakdown.ingredients_cost,
        fixed_cost=breakdown.fixed_cost,
        labour_cost=breakdown.labour_cost,
        unit_cost=quantise(exact_unit_cost, 4),
        unit_sale_price=compute_sale_price(exact_unit_cost, target_margin_pct),
        ingredient_count=len(breakdown.entries),
        unrated_ingredient_count=len(breakdown.missing_cost_lines),
        recipe_state=breakdown.recipe_state,
        recipe_id=breakdown.recipe_id,
    )


async def set_default_margin_pct(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
    margin_pct: Decimal,
    user_id: UUID | None = None,
) -> Decimal:
    """Persist ``target_margin_pct`` on the template's ``meta_data['maker']``.

    A negative margin is stored as 0; 100 or more is refused.
    """
    template = await core_api.product_templates.get_async(
        db, organization_id, template_id
    )
    if template is None:
        raise NotFoundException('template', get_current_lang())

    if margin_pct < 0:
        margin_pct = Decimal('0')
    if margin_pct >= 100:
        raise ServiceRejectionError('margin_too_high')

    new_meta = dict(template.meta_data) if template.meta_data else {}  # shallow copy
    maker_meta = dict(_read_maker_meta(new_meta))
    maker_meta['target_margin_pct'] = str(margin_pct)
    new_meta[META_NAMESPACE] = maker_meta

    await core_api.product_templates.update_async(
        db,
        template_id,
        organization_id,
        meta_data=new_meta,
        user_id=user_id,
    )
    return margin_pct
