"""Closing a run: made in one step, or finished after a start.

Closing is one atomic transaction. Neither these functions nor the Core API
commit, so any raise rolls back the whole run:
  1. Resolve the multi-level BOM to a flat list of (child, qty, unit).
  2. Consume it (``production_consumption``).
  3. Cost the run from what the consumed layers gave up (``production_cost``).
  4. Put the output on the shelf (``production_output``).
  5. Stamp the order COMPLETED and journal it.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.module_sdk import PRICE_SCALE
from app.core.money import quantise
from app.core.public_api import core_api

from . import batch_events, output_batch, processing_loss, recipe_service
from ._schemas_batches import IngredientLotChoice
from ._schemas_production import UsedAtClosing
from .models import ProductionOrder, ProductionOrderLine, ProductionPortion
from .production_consumption import take_for_run, take_what_was_used
from .production_cost import (
    SettledCost,
    estimated_cost_of_lines,
    material_cost_of_lines,
    place_the_rest_of_the_cost,
    settle_the_cost,
)
from .production_guards import booking_day, lock_order
from .production_journal import journal_closed, stated_with_unit
from .production_output import receive_output
from .production_reads import list_lines, list_portions

logger = get_logger(__name__)


async def complete_production(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    user: UserContextDTO,
    *,
    actual_qty: Decimal | None = None,
    record_shortfall: bool = False,
    best_before: date | None = None,
    ingredient_lots: list[IngredientLotChoice] | None = None,
    made_on: date | None = None,
    used: UsedAtClosing | None = None,
    lot_name: str | None = None,
) -> ProductionOrder:
    """Execute the full atomic production pipeline (see module docstring).

    Consumption is the full planned one, the output is ``actual_qty``.

    - ``actual_qty`` defaults to ``planned_qty`` and must be > 0; a run that gave
      nothing is cancelled and its ingredients written off. More than planned is
      gated by ``settings.allow_overproduction``.
    - ``total_cost`` includes fixed cost lines and the formula's labour;
      ``unit_cost = total_cost / actual_qty``. The formula's own estimate is kept
      beside it, with each line's standard quantity and rate, so the page can
      tell a price difference from a quantity one.
    - ``record_shortfall``: the run already happened, so an ingredient is taken
      as far as the records go and the rest is recorded on its line.
    - ``made_on``: else the organization's today, never the planned day, which
      may not have come yet.
    - ``best_before``: the output batch's date, else the run's day plus the
      product's shelf life.
    - ``ingredient_lots``: the batches the person chose; the run takes exactly
      those.
    - ``used``: what ingredients really used, where it differs from what the run
      takes. The run takes that instead, under the recipe's rule, and the
      batches chosen must add up to it.
    - ``lot_name``: the output's batch, else the one the run was planned with,
      else a name of the run's day.
    """
    order = await lock_order(db, organization_id, order_id)
    run_day = await booking_day(db, organization_id, made_on)
    actual_qty = await _resolve_actual_qty(db, organization_id, order, actual_qty)
    output_best_before = await output_batch.best_before_for_run(
        db, organization_id, order.output_template_id, run_day, best_before
    )

    taken = await take_for_run(
        db,
        organization_id,
        order,
        user,
        record_shortfall=record_shortfall,
        ingredient_lots=ingredient_lots,
        used=used,
    )
    uncosted = any(
        child_template_id not in taken.consumption.unit_costs
        for child_template_id, qty, _unit in taken.flat
        if qty > 0
    )
    cost = await settle_the_cost(
        db,
        organization_id,
        order,
        actual_qty,
        material_cost=material_cost_of_lines(taken.lines),
        estimated_material_cost=taken.estimated_material_cost,
        uncosted=uncosted,
    )

    _produced_id, output_layer_id = await receive_output(
        db,
        organization_id,
        order,
        actual_qty,
        cost.unit,
        user,
        run_day=run_day,
        best_before=output_best_before,
        lot_name=lot_name,
        a_zero_cost_is_stated=not uncosted,
    )
    # Kept so undoing the run takes its output off at what the run put in, not
    # at the product's oldest layer.
    order.output_layer_id = output_layer_id

    await _stamp_closed(
        db, order, user, taken.lines, made=actual_qty, day=run_day, cost=cost
    )
    logger.info(
        'Production order %s completed (output=%s, planned=%s, actual=%s, cost=%s)',
        order.id,
        order.output_template_id,
        order.planned_qty,
        actual_qty,
        cost.total,
    )
    return order


async def finish_production(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    user: UserContextDTO,
    *,
    actual_qty: Decimal | None = None,
    finished_on: date | None = None,
    lot_name: str | None = None,
    best_before: date | None = None,
    used: UsedAtClosing | None = None,
) -> ProductionOrder:
    """Close an in-progress run: the output and the cost it ended up with.

    *actual_qty* is what the whole run made, portions included; the difference is
    put on the shelf now and carries the part of the cost the portions did not.
    Omitted, it is what the portions add up to or, with no portion, what was
    planned. The run's cost is what the start took plus its fixed costs and
    labour; only the unit cost divides it by everything that came out.

    ``best_before`` dates the closing quantity, else the shelf life does.
    ``used`` brings what the start took to what the ingredients really used
    (:func:`take_what_was_used`).
    """
    order = await lock_order(
        db,
        organization_id,
        order_id,
        expected='IN_PROGRESS',
        refusal='production_run_not_in_progress',
    )
    day = await booking_day(db, organization_id, finished_on)
    portions = await list_portions(db, organization_id, order_id)
    made = sum((portion.qty for portion in portions), Decimal('0'))
    if actual_qty is not None:
        total_actual = actual_qty
    else:
        total_actual = made if portions else order.planned_qty
    if total_actual <= 0:
        raise ServiceRejectionError('production_actual_qty_must_be_positive')
    if total_actual < made:
        raise ServiceRejectionError(
            'production_finish_below_portions',
            made=await stated_with_unit(db, organization_id, order, made),
        )
    await _refuse_overproduction(db, organization_id, order, total_actual)
    if used is not None and used.used:
        await take_what_was_used(db, organization_id, order, user, used)

    lines = await list_lines(db, organization_id, order.id)
    uncosted = any(
        line.unit_cost_snapshot is None for line in lines if line.consumed_qty > 0
    )
    cost = await settle_the_cost(
        db,
        organization_id,
        order,
        total_actual,
        material_cost=material_cost_of_lines(lines),
        # The estimate keeps the size the run was planned at, whatever came out.
        estimated_material_cost=estimated_cost_of_lines(lines),
        uncosted=uncosted,
    )

    closing_qty = total_actual - made
    booked = sum(
        (portion.qty * (portion.unit_cost or Decimal('0')) for portion in portions),
        Decimal('0'),
    )
    rest = cost.total - booked
    if (closing_qty <= 0 and rest >= Decimal('0.01')) or rest <= Decimal('-0.01'):
        # The portions are booked at what the ingredients cost per unit planned.
        # With no closing quantity to carry it, what is left (a yield shortfall,
        # fixed costs, labour, a rounding cent) goes on the layers the portions
        # opened. A run that cost less than the portions hold takes the
        # difference off those layers, and the closing quantity comes out at a
        # stated zero.
        await core_api.stock.lock_async(
            db,
            organization_id,
            keys=[(order.output_template_id, order.output_storage_location_id)],
        )
        order.unshelved_cost = quantise(
            await place_the_rest_of_the_cost(db, organization_id, portions, rest, user),
            2,
        )
    if closing_qty > 0:
        closing_unit_cost = max(Decimal('0'), rest / closing_qty)
        item_id, layer_id = await receive_output(
            db,
            organization_id,
            order,
            closing_qty,
            closing_unit_cost,
            user,
            run_day=day,
            best_before=await output_batch.best_before_for_run(
                db, organization_id, order.output_template_id, day, best_before
            ),
            lot_name=lot_name,
            a_zero_cost_is_stated=cost.total > 0 or booked > 0 or not uncosted,
        )
        db.add(
            ProductionPortion(
                organization_id=organization_id,
                production_order_id=order.id,
                qty=closing_qty,
                made_on=day,
                lot_name=lot_name or order.output_lot_name,
                item_id=item_id,
                unit_cost=quantise(closing_unit_cost, PRICE_SCALE),
                layer_id=layer_id,
                created_by=user.id,
            )
        )

    await _stamp_closed(db, order, user, lines, made=total_actual, day=day, cost=cost)
    return order


async def _stamp_closed(
    db: AsyncSession,
    order: ProductionOrder,
    user: UserContextDTO,
    lines: list[ProductionOrderLine],
    *,
    made: Decimal,
    day: date,
    cost: SettledCost,
) -> None:
    """Mark the run COMPLETED: what it made, when, and what it cost."""
    old_status = order.status
    order.status = 'COMPLETED'
    order.total_cost = cost.total
    order.actual_qty = made
    order.overproduced, order.scrap_qty = _against_the_plan(order, made)
    await processing_loss.record_closing_weights(
        db, order.organization_id, order, cost.recipe
    )
    order.completed_at = datetime.now(tz=UTC)
    order.completed_by = user.id
    # The day the run was made, not the UTC date of ``completed_at``. The
    # planned day stays in ``planned_for`` when it differs.
    if order.production_date != day:
        order.planned_for = order.production_date
    order.production_date = day
    await journal_closed(
        db, order.organization_id, order, user, old_status, made, cost.total
    )
    await db.flush()
    await batch_events.finished(db, order, lines)


def _against_the_plan(order: ProductionOrder, made: Decimal) -> tuple[bool, Decimal]:
    """Whether *made* overshoots the plan, and what fell short of it.

    A run from ingredients has only an estimate for a plan: coming out above it
    is no overproduction, and only a shortfall is scrap.
    """
    short = order.planned_qty - made
    if order.batches_put_in is None:
        return short < 0, short
    return False, max(Decimal('0'), short)


async def _resolve_actual_qty(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    actual_qty: Decimal | None,
) -> Decimal:
    """Default to planned, refuse zero, gate overproduction by setting."""
    if actual_qty is None:
        actual_qty = order.planned_qty

    # Reachable: the request schema allows 0 (`ge=0`).
    if actual_qty <= 0:
        raise ServiceRejectionError('production_actual_qty_must_be_positive')

    await _refuse_overproduction(db, organization_id, order, actual_qty)
    return actual_qty


async def _refuse_overproduction(
    db: AsyncSession, organization_id: UUID, order: ProductionOrder, made: Decimal
) -> None:
    """Refuse more than the plan where the organization does not allow it.

    The plan of a run from ingredients is an estimate, so coming out above it is
    never refused.
    """
    settings = await recipe_service.get_settings(db, organization_id, for_update=True)
    if (
        order.batches_put_in is None
        and made > order.planned_qty
        and not settings.allow_overproduction
    ):
        raise ServiceRejectionError('production_overproduction_disabled')
