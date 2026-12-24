"""Cost breakdown: per-ingredient cost contribution to a production run.

``missing_cost_lines`` names the ingredients with no shared estimate: no priced
layer and no usable supplier offer.
"""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cost_estimates import UnitCostEstimate
from app.core.module_sdk import PRICE_SCALE
from app.core.money import quantise, quantise_or_none
from app.core.public_api import core_api

from . import bom_service, cost_rollup, used_ingredients
from ._schemas_breakdown import (
    CostBreakdownEntry,
    CostBreakdownPlannedDraw,
    CostBreakdownResponse,
)
from ._valuation_batch import fetch_estimates_batch
from .models import MakerRecipe
from .stock_first import StockPool


async def compute_breakdown(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
    qty: Decimal,
    recipe_id: UUID | None = None,
    *,
    output_location_id: UUID | None = None,
    formula: MakerRecipe | None = None,
    overheads_qty: Decimal | None = None,
    whole: bool = False,
    used: Mapping[UUID, Decimal] | None = None,
) -> CostBreakdownResponse:
    """Resolve the multi-level BOM and compute per-ingredient cost & percentage.

    *formula* is what a run from ingredients takes, in the recipe's place, and
    *overheads_qty* the output its fixed costs and labour are scaled to.
    *whole* takes an ingredient counted in pieces whole, as a run does;
    without it a piece is costed by the share used. *used* replaces an
    ingredient's quantity with what it really used, in its stock unit.

    Without ``recipe_id`` the template's default formula answers, which is
    wrong for an order built from a variant. ``recipe_state`` tells a product
    with no formula from a formula with no lines.
    """
    # create_order's resolution without its locks: an explicit unknown id
    # refuses, a product with no formula answers None.
    recipe: MakerRecipe | None
    if recipe_id is not None:
        recipe = await bom_service.resolve_recipe(db, organization_id, recipe_id)
        resolved_recipe_id: UUID | None = recipe.id
    else:
        recipe = await bom_service.find_default_recipe(db, organization_id, template_id)
        resolved_recipe_id = recipe.id if recipe is not None else None

    output_template = await core_api.product_templates.get_async(
        db, organization_id, template_id
    )
    planned_uom = (
        await core_api.uoms.get_async(db, output_template.uom_id, organization_id)
        if output_template and output_template.uom_id
        else None
    )

    if recipe is None:
        return CostBreakdownResponse(
            output_template_id=template_id,
            planned_qty=qty,
            planned_uom_symbol=planned_uom.symbol if planned_uom else None,
            total_cost=quantise_or_none(Decimal('0')) or Decimal('0.00'),
            entries=[],
            missing_cost_lines=[],
            recipe_state='no_recipe',
            recipe_id=None,
        )

    # The rates are per stock unit, so the quantities must be too: then
    # `unit_cost` x `consumed_qty` gives `cost`.
    from .availability_service import resolve_check_location

    flat = await bom_service.explode_in_stock_units(
        db,
        organization_id,
        template_id,
        qty,
        recipe_id=resolved_recipe_id,
        pool=StockPool(
            db,
            organization_id,
            await resolve_check_location(
                db, organization_id, context_location_id=output_location_id
            ),
        ),
        formula=formula,
        whole=whole,
    )
    if used:
        flat = await used_ingredients.applied(db, organization_id, flat, used)
    estimates = await fetch_estimates_batch(db, organization_id, flat)
    rates = {tid: estimate.unit_cost for tid, estimate in estimates.items()}

    child_ids = list(dict.fromkeys(child_id for child_id, _, _ in flat))
    template_map: dict[UUID, object] = {}
    template_names: dict[UUID, str | None] = {}
    if child_ids:
        templates = await core_api.product_templates.list_for_org_async(
            db, organization_id, limit=10_000
        )
        template_map = {t.id: t for t in templates}
        template_names = {t.id: t.name for t in templates}

    draws_by_line = await _plan_draws_by_line(db, organization_id, flat, template_map)

    rows: list[tuple[UUID, Decimal, str, Decimal | None]] = []
    missing: list[str] = []

    for child_id, child_qty, unit in flat:
        rate = rates.get(child_id)
        if rate is None:
            # A line used in no quantity costs nothing, so its price is not missing.
            if child_qty > 0:
                missing.append(str(child_id))
            rows.append(
                (child_id, child_qty, unit, None if child_qty > 0 else Decimal('0'))
            )
        else:
            rows.append((child_id, child_qty, unit, rate * child_qty))

    # A total is the sum of the amounts the lines print, each rounded once;
    # rounding the sum of unrounded products can differ by a cent.
    line_costs = [
        quantise(cost) if cost is not None else None for _, _, _, cost in rows
    ]
    ingredients_cost = sum(
        (cost for cost in line_costs if cost is not None), Decimal('0')
    )
    fixed_cost, labour_cost = await cost_rollup.overheads_for_qty(
        db, organization_id, recipe, overheads_qty or qty
    )
    fixed_cost = quantise(fixed_cost)
    labour_cost = quantise(labour_cost)
    total_cost = ingredients_cost + fixed_cost + labour_cost

    entries: list[CostBreakdownEntry] = []
    for index, ((child_id, child_qty, unit, _raw_cost), cost) in enumerate(
        zip(rows, line_costs, strict=True)
    ):
        pct: Decimal | None = None
        # Of the whole cost, so the shares plus fixed costs and labour make 100.
        if cost is not None and total_cost > 0:
            pct = quantise_or_none(cost / total_cost * Decimal('100'))
        entries.append(
            CostBreakdownEntry(
                child_template_id=child_id,
                consumed_qty=child_qty,
                unit=unit,
                # Four places, as its column holds: a gram price can be below
                # a cent.
                unit_cost=quantise_or_none(rates.get(child_id), 4),
                cost=cost,
                percentage_of_total=pct,
                cost_source={
                    'layers': 'avco',
                    'supplier': 'supplier',
                    'last_purchase': 'last_purchase',
                    'typed': 'typed',
                    'unknown': 'none',
                }[estimates.get(child_id, UnitCostEstimate()).source],
                child_template_name=template_names.get(child_id),
                planned_draws=draws_by_line.get(index, []),
            )
        )

    return CostBreakdownResponse(
        output_template_id=template_id,
        planned_qty=qty,
        planned_uom_symbol=planned_uom.symbol if planned_uom else None,
        total_cost=total_cost,
        ingredients_cost=ingredients_cost,
        fixed_cost=fixed_cost,
        labour_cost=labour_cost,
        unit_cost=(quantise(total_cost / qty, PRICE_SCALE) if total_cost > 0 else None),
        entries=entries,
        missing_cost_lines=missing,
        recipe_state='empty' if not flat else 'has_lines',
        recipe_id=resolved_recipe_id,
    )


async def _plan_draws_by_line(
    db: AsyncSession,
    organization_id: UUID,
    flat: list[tuple[UUID, Decimal, str]],
    template_map: dict[UUID, object],
) -> dict[int, list[CostBreakdownPlannedDraw]]:
    """Where each line's draw would come from, shelf by shelf, before it runs.

    Reads the plan completion draws by (same candidates, same FIFO/FEFO order,
    ``any_owner``) before anything leaves stock.

    An ingredient listed twice gets one plan over its whole need, walked line
    by line, so two lines never promise the same shelf's stock. Takes from
    records that name no shelf are skipped, as on the closed run's lines.
    """
    needs: dict[UUID, Decimal] = {}
    for child_id, child_qty, _unit in flat:
        needs[child_id] = needs.get(child_id, Decimal('0')) + child_qty

    plans: dict[UUID, list[tuple[UUID, Decimal]]] = {}
    shelf_ids: set[UUID] = set()
    for child_id, need in needs.items():
        takes = await core_api.stock.plan_draw_async(
            db,
            organization_id,
            child_id,
            None,
            need,
            # The carrier is usually a DTO without the strategy; a default
            # sent as an override would beat the template's own FEFO.
            removal_strategy=getattr(
                template_map.get(child_id), 'removal_strategy', None
            ),
            any_owner=True,
        )
        per_shelf: dict[UUID, Decimal] = {}
        for take in takes:
            if take.location_id is None:
                continue
            per_shelf[take.location_id] = (
                per_shelf.get(take.location_id, Decimal('0')) + take.consumed
            )
        shelf_ids.update(per_shelf)
        plans[child_id] = list(per_shelf.items())

    names: dict[UUID, str | None] = {}
    for shelf_id in shelf_ids:
        location = await core_api.locations.get_async(db, organization_id, shelf_id)
        names[shelf_id] = location.name if location is not None else None

    draws_by_line: dict[int, list[CostBreakdownPlannedDraw]] = {}
    open_plans: dict[UUID, list[list[Any]]] = {}
    for index, (child_id, child_qty, _unit) in enumerate(flat):
        queue = open_plans.setdefault(
            child_id, [list(item) for item in plans.get(child_id, [])]
        )
        draws: list[CostBreakdownPlannedDraw] = []
        wanted = child_qty
        while wanted > 0 and queue:
            shelf_id, available = queue[0]
            take = min(available, wanted)
            draws.append(
                CostBreakdownPlannedDraw(
                    location_id=shelf_id,
                    location_name=names.get(shelf_id),
                    quantity=take,
                )
            )
            wanted -= take
            if take >= available:
                queue.pop(0)
            else:
                queue[0][1] = available - take
        # Records hold different scales; the moves ledger writes three places.
        draws_by_line[index] = [
            draw.model_copy(update={'quantity': quantise(draw.quantity, 3)})
            for draw in draws
        ]
    return draws_by_line
