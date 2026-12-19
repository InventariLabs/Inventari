"""Pricing service — compute suggested sale price from cost + target margin.

Pricing model: **gross margin**, food-industry standard.

    sale_price_per_unit = cost_per_unit / (1 - margin/100)
    margin              = (sale - cost) / sale

Stored persistently as ``meta_data['maker']['target_margin_pct']`` on
``ProductTemplate`` (no schema column — per AGENTS.md §4 domain-neutrality).

Per compute is stateless (no DB writes besides the optional margin set).
Caller persists transaction.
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

    A suggested price of zero is a fact when the ingredients are free
    and a void when there are no ingredients; the counts let the caller
    say which one it is looking at.
    """

    total_cost: Decimal
    ingredients_cost: Decimal
    fixed_cost: Decimal
    labour_cost: Decimal
    unit_cost: Decimal
    unit_sale_price: Decimal
    ingredient_count: int
    unrated_ingredient_count: int
    # Which formula the price is about — the same two zero truths the cost
    # breakdown names: no formula at all, or a formula nobody filled.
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

    A cost finer than the currency's smallest place makes a price finer
    too: two places would read 0.0026 as 0.00, free to sell.
    """
    if target_margin_pct < 0:
        raise ServiceRejectionError('margin_negative')
    if target_margin_pct >= 100:
        raise ServiceRejectionError('margin_too_high')

    margin = target_margin_pct / Decimal('100')
    gross = unit_cost if margin == 0 else unit_cost / (Decimal('1') - margin)
    # A cost below a grosz is a rate, and so is the price built on it: a
    # product kept in grams can cost 0.0018 a gram, whose 30% price 0.0026
    # the currency's two places read as 0.00. A cost already charged in
    # whole grosze keeps the two places a price is charged in, so a batch
    # costing 26.4962 a unit answers 37.85, not 37.8517.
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

    *from_ingredients* is a run sized by what goes into it: the price rests
    on those quantities, the way the form's preview does, not on the formula
    scaled to *produced_qty*. *recipe_id* names the formula the run takes;
    without it the product's default answers.

    Will raise ``LookupError`` if the template cannot be found in the org, or
    ``ValueError`` if the margin is invalid (>= 100%). Unit cost computation
    may return zero when no rated ingredients exist (per ``cost_rollup``
    contract) — ``ingredient_count`` says whether that zero came from an
    empty formula or from one nobody has priced.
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

    # The price is computed on the default formula; a product without one
    # and a formula with no lines both answer zero ingredients, and the
    # reader is sent to create the first and to fill the second — so the
    # outcome says which one it is (same vocabulary as the breakdown).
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

    # What the quantity costs to make is its ingredients, the formula's
    # fixed lines and its labour — the cost the recipe page and the run
    # quote, so a price built on it never sits below what the run costs.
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
        # The shown cost adds its rounded parts, and the unit cost divides
        # that same total: the price calculator, the preview and the recipe
        # tab quote one figure. The shown rate keeps four places, as a
        # stored rate has: a product kept in grams can cost 0.0007 a gram,
        # which two places read as free.
        exact_unit_cost = total_cost / produced_qty
        unit_cost = quantise(exact_unit_cost, 4)

    recipe_state = (
        'no_recipe'
        if recipe is None
        else ('empty' if rollup.ingredient_count == 0 else 'has_lines')
    )

    return PricingOutcome(
        # The parts and the total are amounts of money in grosze; the unit
        # cost and the suggested price are derived from that total.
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

    The run's output is the estimate those quantities give; its formula is
    the stated lines. The overheads follow the batches put in, exactly as
    ``preview_production`` reads them, so the two figures agree.
    """
    recipe = await production_service.recipe_of(
        db, organization_id, template_id, recipe_id
    )
    plan = await ingredient_run.plan_stated(
        db, organization_id, recipe, from_ingredients
    )
    breakdown = await cost_breakdown.compute_breakdown(
        db,
        organization_id,
        template_id,
        plan.planned_qty,
        recipe_id=recipe.id,
        output_location_id=output_location_id,
        formula=plan.formula,
        overheads_qty=plan.batches * recipe.batch_yield_qty,
        whole=True,
    )
    # The breakdown divides its unrounded total over the run's own quantity;
    # dividing its grosze-rounded total here again is how the calculator and
    # the preview came to quote different unit costs. Rescale that rate when
    # the form prices a different output.
    exact_unit_cost = (
        breakdown.unit_cost * breakdown.planned_qty / produced_qty
        if breakdown.unit_cost is not None
        else Decimal('0')
    )
    unit_cost = quantise(exact_unit_cost)
    return PricingOutcome(
        total_cost=breakdown.total_cost,
        ingredients_cost=breakdown.ingredients_cost,
        fixed_cost=breakdown.fixed_cost,
        labour_cost=breakdown.labour_cost,
        unit_cost=unit_cost,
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

    Returns the persisted value (clamped to [0, 100) when invalid).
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
