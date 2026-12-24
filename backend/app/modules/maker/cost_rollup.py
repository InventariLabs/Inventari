"""Cost rollup — total input cost of a multi-level BOM at a given qty."""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cost_estimates import UnitCostEstimate
from app.core.money import quantise
from app.core.public_api import core_api

from . import bom_service
from ._valuation_batch import fetch_estimates_batch
from .models import MakerModuleSettings, MakerRecipe


@dataclass(frozen=True)
class CostRollup:
    """What a bill of materials costs, and what the total is made of.

    A zero ``total`` can mean an empty formula or one nobody has priced; the
    counts tell the two apart.
    """

    total: Decimal
    ingredient_count: int
    unrated_count: int
    #: What priced each leaf of the explosion, so a line shows the price its
    #: total was added up with. An ingredient exploded through its own recipe
    #: is not a leaf and has none.
    estimates: dict[UUID, UnitCostEstimate] = field(default_factory=dict)


async def compute_cost_rollup(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
    qty: Decimal,
    recipe_id: UUID | None = None,
) -> CostRollup:
    """Sum the estimated costs over the exploded BOM.

    Without ``recipe_id`` the template's default formula answers, which is
    wrong for a specific variant.
    """
    # The rates are per stock unit, so the quantities must be too.
    flat = await bom_service.explode_in_stock_units(
        db, organization_id, template_id, qty, recipe_id=recipe_id
    )
    rates = await fetch_estimates_batch(db, organization_id, flat)
    return _rollup_from_flat(flat, rates)


async def compute_cost_rollups_for_recipes(
    db: AsyncSession,
    organization_id: UUID,
    requests: list[tuple[MakerRecipe, Decimal]],
) -> dict[UUID, CostRollup]:
    """:func:`compute_cost_rollup` for a page of recipes, sharing every lookup."""
    exploded = await bom_service.explode_recipes_in_stock_units(
        db, organization_id, requests
    )
    leaf_ids = sorted({cid for flat in exploded.values() for (cid, *_rest) in flat})
    rates = (
        await core_api.valuation.estimate_unit_cost_async(db, organization_id, leaf_ids)
        if leaf_ids
        else {}
    )
    return {
        recipe_id: _rollup_from_flat(flat, rates)
        for recipe_id, flat in exploded.items()
    }


def _rollup_from_flat(
    flat: list[tuple[UUID, Decimal, str]],
    rates: dict[UUID, UnitCostEstimate],
) -> CostRollup:
    total = Decimal('0')
    unrated = 0
    estimates: dict[UUID, UnitCostEstimate] = {}
    for child_id, child_qty, _unit in flat:
        estimate = rates.get(child_id, UnitCostEstimate())
        estimates[child_id] = estimate
        if estimate.unit_cost is None:
            unrated += 1
        else:
            # A total adds the amounts its lines print, each rounded once.
            total += quantise(estimate.unit_cost * child_qty)
    return CostRollup(
        total=total,
        ingredient_count=len(flat),
        unrated_count=unrated,
        estimates=estimates,
    )


def process_minutes(recipe: MakerRecipe) -> Decimal:
    """How long the formula's steps take, in minutes; an untimed step adds none."""
    total = Decimal('0')
    for step in recipe.process_steps or []:
        if not isinstance(step, dict):
            continue
        minutes = step.get('minutes')
        if minutes is not None:
            total += Decimal(str(minutes))
    return total


def labour_cost_per_batch(recipe: MakerRecipe, hourly_rate: Decimal | None) -> Decimal:
    """The batch's own labour: its steps' time at the organization's rate.

    Zero means untimed steps or no rate, not free labour, so the caller shows
    the line only above zero.
    """
    if hourly_rate is None or hourly_rate <= 0:
        return Decimal('0')
    minutes = process_minutes(recipe)
    if minutes <= 0:
        return Decimal('0')
    return quantise(minutes / Decimal('60') * hourly_rate, 2)


def fixed_cost_per_batch(recipe: MakerRecipe) -> Decimal:
    """The fixed cost lines of one batch, summed."""
    return sum((line.amount for line in recipe.cost_lines), Decimal('0'))


async def overheads_for_qty(
    db: AsyncSession,
    organization_id: UUID,
    recipe: MakerRecipe,
    qty: Decimal,
) -> tuple[Decimal, Decimal]:
    """Fixed cost and labour of making ``qty`` units: ``(fixed, labour)``.

    Both scale with the batches the quantity amounts to (amount of one batch
    times batches), the way a run records them. Every figure that says what a quantity costs adds these to the
    ingredients, so they all agree with the recipe page. Unrounded: each
    caller rounds the part it prints into its total.
    """
    if recipe.batch_yield_qty <= 0:
        return Decimal('0.00'), Decimal('0.00')

    batches = qty / recipe.batch_yield_qty
    # A plain read: no settings row means no rate, and reading creates none.
    hourly_rate = await db.scalar(
        select(MakerModuleSettings.labor_hourly_rate).where(
            MakerModuleSettings.organization_id == organization_id
        )
    )
    return (
        fixed_cost_per_batch(recipe) * batches,
        labour_cost_per_batch(recipe, hourly_rate) * batches,
    )
