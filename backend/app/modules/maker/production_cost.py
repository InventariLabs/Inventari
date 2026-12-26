"""What a run cost: ingredients, overheads, the unit cost and the kept result.

Costed from what the consumed layers gave up, not before the draw. The recipe's
own estimate is kept beside it.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.cost_estimates import UnitCostEstimate
from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import PRICE_MAX, PRICE_SCALE
from app.core.money import quantise
from app.core.public_api import core_api
from app.i18n.service import stated_quantity

from . import cost_rollup, recipe_service
from ._valuation_batch import fetch_estimates_batch
from .models import MakerRecipe, ProductionOrder, ProductionOrderLine, ProductionPortion


def line_material_cost(
    consumed_qty: Decimal, unit_cost: Decimal | None
) -> Decimal | None:
    """One ingredient line's money, charged in whole grosze.

    The quantity has the four places the column keeps, the rate the layers' six;
    the product is rounded once. ``None`` is a draw nobody priced, not a zero.
    """
    if unit_cost is None:
        return None
    return quantise(quantise(consumed_qty, 4) * unit_cost)


def material_cost_of_lines(lines: list[ProductionOrderLine]) -> Decimal:
    """What a run's ingredient lines add up to, each line charged in grosze.

    The record lists those lines under their total, so the total must be the sum
    of the rounded lines, not a rounded sum.
    """
    return sum(
        (
            line_material_cost(line.consumed_qty, line.unit_cost_snapshot)
            or Decimal('0')
            for line in lines
        ),
        Decimal('0'),
    )


def estimated_cost_of_lines(lines: list[ProductionOrderLine]) -> Decimal:
    """What the recipe said the ingredients of *lines* should cost."""
    estimated = Decimal('0')
    for line in lines:
        if (
            line.estimated_qty is not None
            and line.estimated_unit_cost_snapshot is not None
        ):
            estimated += quantise(
                line.estimated_unit_cost_snapshot * line.estimated_qty
            )
    return estimated


@dataclass(frozen=True)
class SettledCost:
    """What a closing run cost, and the recipe its overheads were read from."""

    total: Decimal
    unit: Decimal
    recipe: MakerRecipe | None


async def settle_the_cost(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    made: Decimal,
    *,
    material_cost: Decimal,
    estimated_material_cost: Decimal,
    uncosted: bool,
) -> SettledCost:
    """Add the overheads, divide by what came out and keep the result on the order.

    Refuses a unit cost no record can keep, so it runs before the output is
    written.
    """
    fixed_cost, labour_cost, recipe = await _batch_overheads_and_recipe(
        db, organization_id, order
    )
    fixed_cost = quantise(fixed_cost)
    labour_cost = quantise(labour_cost)
    total = material_cost + fixed_cost + labour_cost
    order.estimated_total_cost = quantise(
        estimated_material_cost + fixed_cost + labour_cost, 2
    )
    # Dividing the rounded total keeps the output layer's value equal to the
    # batch's own total, so a stock report cannot state a grosz less.
    unit = total / made if made > 0 and total > 0 else Decimal('0')
    await _refuse_a_unit_cost_a_record_cannot_keep_async(
        db, organization_id, order, unit
    )
    _snapshot_financial_result(order, recipe, unit, uncosted=uncosted)
    return SettledCost(total, unit, recipe)


async def recipe_for_order(
    db: AsyncSession, organization_id: UUID, order: ProductionOrder
) -> MakerRecipe | None:
    """The run's formula, read once for both its costs and its snapshot."""
    if order.recipe_id is None:
        return None
    recipe_result = await db.execute(
        select(MakerRecipe).where(
            MakerRecipe.id == order.recipe_id,
            MakerRecipe.organization_id == organization_id,
        )
    )
    return recipe_result.scalar_one_or_none()


async def _batch_overheads_and_recipe(
    db: AsyncSession, organization_id: UUID, order: ProductionOrder
) -> tuple[Decimal, Decimal, MakerRecipe | None]:
    """What the batch costs besides its ingredients: fixed lines and labour.

    Labour is the formula's timed steps at the organization's hourly rate, the
    figure the formula page and the preview show. The recipe row is returned
    for the caller's result snapshot.
    """
    recipe = await recipe_for_order(db, organization_id, order)
    if recipe is None:
        return Decimal('0'), Decimal('0'), None

    total_fixed_cost = Decimal('0')
    total_labour_cost = Decimal('0')
    if recipe.batch_yield_qty > 0:
        batches = (
            order.batches_put_in
            if order.batches_put_in is not None
            else order.planned_qty / recipe.batch_yield_qty
        )
        for cl in recipe.cost_lines:
            total_fixed_cost += cl.amount * batches
        settings = await recipe_service.get_settings(db, organization_id)
        total_labour_cost = (
            cost_rollup.labour_cost_per_batch(recipe, settings.labor_hourly_rate)
            * batches
        )
    return total_fixed_cost, total_labour_cost, recipe


async def _refuse_a_unit_cost_a_record_cannot_keep_async(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    unit_cost: Decimal,
) -> None:
    """Refuse a run whose cost per output unit no record or snapshot can keep.

    The output's record and the order's snapshot both stop at ``PRICE_MAX``, and
    past it the driver answers with a server error, so the run is refused before
    its output is written. The cost is measured as stored: a figure a hair under
    the ceiling can still round past it.
    """
    if quantise(unit_cost, PRICE_SCALE) <= PRICE_MAX:
        return
    template = await core_api.product_templates.get_async(
        db, organization_id, order.output_template_id
    )
    raise ServiceRejectionError(
        'production_unit_cost_above_ceiling',
        product=template.name if template is not None else order.output_template_id,
        cost=stated_quantity(quantise(unit_cost, 2)),
        ceiling=stated_quantity(PRICE_MAX),
    )


def _snapshot_financial_result(
    order: ProductionOrder,
    recipe: MakerRecipe | None,
    unit_cost: Decimal,
    *,
    uncosted: bool = False,
) -> None:
    """Keep the run's result (reference_price − unit_cost) on the order.

    A snapshot, so every screen agrees even when the recipe changes later.

    *uncosted*: the run consumed an ingredient the ledger could not price. It
    then states no result, since the margin would be overstated by exactly what
    was left out; the cost itself is still kept.
    """
    if recipe is None:
        return
    order.unit_cost_snapshot = quantise(unit_cost, PRICE_SCALE)
    order.reference_price_snapshot = recipe.reference_price
    if recipe.reference_price is not None and not uncosted:
        result = recipe.reference_price - unit_cost
        # The batch's total is the shown per-unit rate multiplied out.
        order.result_per_unit = quantise(result, 4)
        order.result_per_batch = quantise(
            order.result_per_unit * recipe.batch_yield_qty
        )


async def estimated_material_at_completion(
    db: AsyncSession,
    organization_id: UUID,
    flat: list[tuple[UUID, Decimal, str]],
    standards: list[Decimal],
) -> tuple[Decimal, list[tuple[Decimal | None, Decimal]]]:
    """What the formula said the run's ingredients should cost.

    Asked when the ingredients are taken, not frozen when the order was created,
    since the formula may change while the order is open.

    *standards* is, line by line of *flat*, the formula's quantity for the
    planned run, so a difference in what was drawn reads as a quantity
    difference, not a price difference.

    Returns the material total and, per line of *flat*, the estimated rate and
    the standard quantity.
    """
    estimates = await fetch_estimates_batch(db, organization_id, flat)
    total = Decimal('0')
    per_line: list[tuple[Decimal | None, Decimal]] = []
    for (child_id, _qty, _unit), standard_qty in zip(flat, standards, strict=True):
        rate = estimates.get(child_id, UnitCostEstimate()).unit_cost
        stored_rate = quantise(rate, PRICE_SCALE) if rate is not None else None
        if stored_rate is not None:
            # Rounded per line, as each line's row shows it, then added up.
            total += quantise(stored_rate * standard_qty)
        per_line.append((stored_rate, standard_qty))
    return total, per_line


async def place_the_rest_of_the_cost(
    db: AsyncSession,
    organization_id: UUID,
    portions: list[ProductionPortion],
    rest: Decimal,
    user: UserContextDTO,
) -> Decimal:
    """Put the part of the run's cost the portions did not carry on their layers.

    Spread by quantity, each share going on the layer its portion opened, for the
    units still on the shelf. A negative rest (the run cost less than the
    portions were booked at) is spread by what each was booked at instead, so no
    layer gives up more than it holds. Shares are whole cents and add up to the
    rest: the cent a division leaves over lands on the last portion, the one most
    likely to still be on the shelf.

    Returns the money that could not be placed: only what belongs to units sold
    or used before the run closed, which left at the cost they had then. Nothing
    here refuses the finish, whatever else is in the product's cost history.
    """
    rest = quantise(rest)
    weights = [
        portion.qty if rest > 0 else portion.qty * (portion.unit_cost or Decimal('0'))
        for portion in portions
    ]
    left = rest
    weight_left = sum(weights, Decimal('0'))
    placed = Decimal('0')
    for portion, weight in zip(portions, weights, strict=True):
        share = quantise(left * weight / weight_left) if weight else Decimal('0')
        left -= share
        weight_left -= weight
        if portion.layer_id is None or not share:
            continue
        placed += await core_api.valuation.add_value_to_layer_async(
            db, organization_id, portion.layer_id, share, user=user
        )
    return rest - placed
