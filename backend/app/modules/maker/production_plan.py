"""The size of a run and what it would take and cost, before anything is taken."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import cast
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import PRICE_SCALE
from app.core.money import quantise
from app.core.public_api import core_api

from . import (
    bom_service,
    cost_breakdown,
    ingredient_batches,
    ingredient_run,
    used_ingredients,
)
from ._schemas_ingredient_run import EstimateMethod, EstimateRead, EstimateRequest
from ._schemas_production import (
    ProductionOrderCreate,
    ProductionPreviewRequest,
    ProductionPreviewResponse,
)
from ._schemas_recipes import ConsumptionRule, IngredientAvailabilityItem
from .availability_service import compute_availability, resolve_check_location
from .models import MakerRecipe


@dataclass(frozen=True)
class _Plan:
    """How big a new run is: as asked for, or as its ingredients give."""

    planned_qty: Decimal
    #: What a run from ingredients takes; None: the recipe's own lines.
    formula: MakerRecipe | None = None
    method: str | None = None
    batches: Decimal | None = None
    #: What one batch of the recipe gave when the run was estimated.
    yield_qty: Decimal | None = None
    inputs: list[dict[str, object]] | None = None


async def plan_of(
    db: AsyncSession,
    organization_id: UUID,
    data: ProductionOrderCreate,
    recipe: MakerRecipe,
) -> _Plan:
    """The size of the run *data* asks for, of *recipe*.

    A run from ingredients is estimated here, from what the request states, and
    refused when no estimate can be given.
    """
    stated = data.from_ingredients
    if stated is None:
        assert data.planned_qty is not None  # the schema asks for one of the two
        await refuse_a_part_of_a_piece(
            db, organization_id, data.output_template_id, data.planned_qty
        )
        return _Plan(data.planned_qty)
    plan = await ingredient_run.plan_stated(db, organization_id, recipe, stated)
    return _Plan(
        plan.planned_qty,
        plan.formula,
        stated.method,
        plan.batches,
        recipe.batch_yield_qty,
        plan.inputs,
    )


async def refuse_a_part_of_a_piece(
    db: AsyncSession, organization_id: UUID, output_template_id: UUID, qty: Decimal
) -> None:
    """A product counted in whole pieces is not planned as a fraction."""
    output = await core_api.product_templates.get_async(
        db, organization_id, output_template_id
    )
    if output is None or output.uom_id is None:
        return
    uom = await core_api.uoms.get_async(db, output.uom_id, organization_id)
    if uom is not None and core_api.uoms.quantity_step(uom) >= 1:
        await core_api.uoms.validate_quantity_precision_async(
            db, uom.id, qty, organization_id
        )


async def recipe_of(
    db: AsyncSession,
    organization_id: UUID,
    output_template_id: UUID,
    recipe_id: UUID | None,
) -> MakerRecipe:
    """The recipe a request names, else the product's default one."""
    recipe = (
        await bom_service.resolve_recipe(db, organization_id, recipe_id)
        if recipe_id is not None
        else await bom_service.find_default_recipe(
            db, organization_id, output_template_id
        )
    )
    if recipe is None:
        raise ServiceRejectionError('production_no_recipe')
    if recipe.output_template_id != output_template_id:
        raise ServiceRejectionError('production_recipe_product_mismatch')
    return recipe


async def estimate_run(
    db: AsyncSession, organization_id: UUID, data: EstimateRequest
) -> EstimateRead:
    """What the ingredients a form states would give; read-only.

    By the method asked for, else the one the recipe was last run with, else by
    weight. A recipe whose weights cannot give the output is estimated by its
    limiting ingredient, unless the weight was asked for.
    """
    recipe = await recipe_of(
        db, organization_id, data.output_template_id, data.recipe_id
    )
    method = data.method or cast(EstimateMethod, recipe.estimate_method or 'WEIGHT')
    result = await ingredient_run.estimate(
        db, organization_id, recipe, method, data.ingredients
    )
    if data.method is None and result.read.problem == 'weight':
        result = await ingredient_run.estimate(
            db, organization_id, recipe, 'LIMITING', data.ingredients
        )
    return result.read


async def preview_production(
    db: AsyncSession,
    organization_id: UUID,
    data: ProductionPreviewRequest,
) -> ProductionPreviewResponse:
    """What a run would take, what is short and what it would cost; read-only.

    Shortages and overheads are read as completion reads them, so the figure the
    person saves on is the figure the run records.
    """

    planned_qty, formula, batched_qty = data.planned_qty, None, None
    used = used_ingredients.stated(data.used) if data.used else None
    if planned_qty is not None:
        await refuse_a_part_of_a_piece(
            db, organization_id, data.output_template_id, planned_qty
        )
    if data.from_ingredients is not None:
        recipe = await recipe_of(
            db, organization_id, data.output_template_id, data.recipe_id
        )
        plan = await plan_of(db, organization_id, data, recipe)
        planned_qty, formula = plan.planned_qty, plan.formula
        assert plan.batches is not None
        # The overheads follow the batches put in, not the rounded estimate.
        batched_qty = plan.batches * recipe.batch_yield_qty
    assert planned_qty is not None  # the schema asks for one of the two
    breakdown = await cost_breakdown.compute_breakdown(
        db,
        organization_id,
        data.output_template_id,
        planned_qty,
        recipe_id=data.recipe_id,
        output_location_id=data.output_location_id,
        formula=formula,
        overheads_qty=batched_qty,
        whole=True,
        used=used,
    )
    preview = ProductionPreviewResponse(**breakdown.model_dump())
    if breakdown.recipe_id is None:
        return preview
    recipe = await bom_service.resolve_recipe(db, organization_id, breakdown.recipe_id)
    preview.batch_yield_qty = recipe.batch_yield_qty
    preview.reference_price = recipe.reference_price
    preview.consumption_rule = cast(ConsumptionRule, recipe.consumption_rule)
    if not recipe.batch_yield_qty:
        return preview
    check_location_id = await resolve_check_location(
        db, organization_id, context_location_id=data.output_location_id
    )
    availability = await compute_availability(
        db,
        organization_id,
        recipe.id,
        planned_qty=planned_qty,
        location_id=check_location_id,
        formula=formula,
        used=used,
    )
    preview.ingredients = [
        IngredientAvailabilityItem.model_validate(ingredient, from_attributes=True)
        for ingredient in availability.ingredients
    ]
    preview.has_shortage = availability.has_shortage or availability.has_unknown
    if formula is not None:
        preview.ingredient_batches = await ingredient_batches.plan_ingredient_batches(
            db,
            organization_id,
            data.output_template_id,
            planned_qty,
            recipe_id=recipe.id,
            location_id=check_location_id,
            formula=formula,
        )
    # The cost is read against what came out, where the form says so.
    costed_qty = planned_qty
    if data.actual_qty is not None:
        costed_qty = preview.planned_qty = data.actual_qty
        if breakdown.total_cost > 0:
            preview.unit_cost = quantise(breakdown.total_cost / costed_qty, PRICE_SCALE)
    if breakdown.total_cost > 0 and recipe.reference_price is not None:
        preview.result_per_unit = quantise(
            recipe.reference_price - breakdown.total_cost / costed_qty, 4
        )
    return preview
