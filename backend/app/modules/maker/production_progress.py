"""A run between its start and its end: started, filled in portions, ticked off."""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, UserContextDTO
from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import PRICE_SCALE
from app.core.money import quantise
from app.core.public_api import core_api

from . import batch_events, output_batch
from ._schemas_batches import IngredientLotChoice
from ._schemas_production import ProductionStepTick, UsedAtClosing
from .models import ProductionOrder, ProductionPortion
from .production_consumption import take_for_run
from .production_cost import material_cost_of_lines, recipe_for_order
from .production_guards import booking_day, lock_order
from .production_journal import stated_with_unit
from .production_output import receive_output
from .production_reads import list_portions


async def start_production(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    user: UserContextDTO,
    *,
    started_on: date | None = None,
    ingredient_lots: list[IngredientLotChoice] | None = None,
    allow_shortfall: bool = False,
    used: UsedAtClosing | None = None,
) -> ProductionOrder:
    """Begin a run that will be finished later: take the ingredients now.

    The ingredients leave the records at once, by the same draw, lines and
    stock-first split as a completion, and what they cost is kept as work in
    progress. The formula's process steps are copied onto the run, to be ticked
    off. The output comes later, in portions or all at once
    (:func:`record_portion`, :func:`finish_production`).

    ``used`` is what really goes in where that differs from what the run takes,
    under the recipe's rule. ``ingredient_lots`` are the batches the person
    chose; the run takes exactly
    those. ``allow_shortfall`` starts a run the records cannot cover: each
    ingredient is taken as far as they go and the rest is its line's shortfall.
    """
    order = await lock_order(
        db,
        organization_id,
        order_id,
        refusal='production_start_not_draft',
    )
    day = await booking_day(db, organization_id, started_on)
    taken = await take_for_run(
        db,
        organization_id,
        order,
        user,
        record_shortfall=allow_shortfall,
        ingredient_lots=ingredient_lots,
        used=used,
    )
    recipe = await recipe_for_order(db, organization_id, order)
    order.status = 'IN_PROGRESS'
    order.started_on = day
    order.started_at = datetime.now(tz=UTC)
    order.material_cost = material_cost_of_lines(taken.lines)
    order.steps = [
        {
            'text': step.get('text'),
            'minutes': step.get('minutes'),
            'wait_minutes': step.get('wait_minutes'),
            'done_on': None,
        }
        for step in (recipe.process_steps or [] if recipe is not None else [])
    ]
    output = await core_api.product_templates.get_async(
        db, organization_id, order.output_template_id
    )
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.MAKER_PRODUCTION_ORDER,
        target_id=order.id,
        snapshot={
            'name': order.number,
            'old_status': 'DRAFT',
            'new_status': 'IN_PROGRESS',
            'output': output.name if output else None,
            'started_on': day.isoformat(),
            'material_cost': material_cost_of_lines(taken.lines),
        },
    )
    await db.flush()
    await batch_events.started(db, order, taken.lines)
    return order


async def record_portion(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    user: UserContextDTO,
    *,
    qty: Decimal,
    made_on: date | None = None,
    lot_name: str | None = None,
    best_before: date | None = None,
) -> ProductionPortion:
    """Put one portion of an in-progress run's output on the shelf.

    The portion is on the shelf from its day, in its own batch, while the run
    stays open. It is booked at what the ingredients cost per unit planned;
    overheads and the rest of the cost arrive with :func:`finish_production`. A
    portion of ingredients nobody priced reads as not yet known until then,
    never at the rate of older stock: the finish puts the run's cost on it, and a
    borrowed rate would sit under that cost.
    """
    order = await lock_order(
        db,
        organization_id,
        order_id,
        expected='IN_PROGRESS',
        refusal='production_run_not_in_progress',
    )
    day = await booking_day(db, organization_id, made_on)
    if qty <= 0:
        raise ServiceRejectionError('production_actual_qty_must_be_positive')
    portions = await list_portions(db, organization_id, order_id)
    already = sum((portion.qty for portion in portions), Decimal('0'))
    # Booked per unit planned, so within the plan the portions never hold more
    # value than the start took. Output above the plan comes out at the finish,
    # which carries the rest of the cost and asks the overproduction setting.
    # A run from ingredients has no target, so its portions may pass the
    # estimate; each takes no more of the cost than is left.
    from_ingredients = order.batches_put_in is not None
    if already + qty > order.planned_qty and not from_ingredients:
        raise ServiceRejectionError(
            'production_portion_above_plan',
            planned=await stated_with_unit(
                db, organization_id, order, order.planned_qty
            ),
        )
    # The portion is stored at the rate its layer is posted at, so the finish
    # adds up what the shelf holds.
    material_cost = order.material_cost or Decimal('0')
    rate = material_cost / order.planned_qty if order.planned_qty > 0 else Decimal('0')
    if from_ingredients:
        booked = sum(
            (each.qty * (each.unit_cost or Decimal('0')) for each in portions),
            Decimal('0'),
        )
        rate = min(rate, max(Decimal('0'), material_cost - booked) / qty)
    unit_cost = quantise(rate, PRICE_SCALE)
    item_id, layer_id = await receive_output(
        db,
        organization_id,
        order,
        qty,
        unit_cost,
        user,
        run_day=day,
        best_before=await output_batch.best_before_for_run(
            db, organization_id, order.output_template_id, day, best_before
        ),
        lot_name=lot_name,
        cost_comes_at_the_finish=True,
        # A share the earlier portions already carry is nothing, not unknown.
        a_zero_cost_is_stated=from_ingredients and rate == 0 and material_cost > 0,
    )
    portion = ProductionPortion(
        organization_id=organization_id,
        production_order_id=order.id,
        qty=qty,
        made_on=day,
        lot_name=lot_name or order.output_lot_name,
        item_id=item_id,
        unit_cost=unit_cost,
        layer_id=layer_id,
        created_by=user.id,
    )
    db.add(portion)
    await db.flush()
    await batch_events.portion_added(db, order, portion)
    return portion


async def tick_step(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    index: int,
    tick: ProductionStepTick,
    user: UserContextDTO,
) -> ProductionOrder:
    """Mark one process step of an in-progress run done on a day, or undone.

    ``done_on`` ``None`` clears the tick, its time and its weight.
    """
    order = await lock_order(
        db,
        organization_id,
        order_id,
        expected='IN_PROGRESS',
        refusal='production_run_not_in_progress',
    )
    steps = [dict(step) for step in (order.steps or [])]
    if not 0 <= index < len(steps):
        raise ServiceRejectionError('production_step_not_found')
    step = steps[index]
    kept = tick.model_dump(mode='json', include={'done_time', 'weight_g'})
    if tick.done_on is None:
        step.update(done_on=None, done_time=None, weight_g=None)
    else:
        step['done_on'] = tick.done_on.isoformat()
        step.update({key: kept[key] for key in kept if key in tick.model_fields_set})
    # A new list: the column is JSONB, and an in-place edit of the loaded
    # value is not a change the session sees.
    order.steps = steps
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.MAKER_PRODUCTION_ORDER,
        target_id=order.id,
        snapshot={
            'name': order.number,
            'step': step.get('text'),
            'done_on': step['done_on'],
            # Written here by name: the journal's field list is read from these.
            **({'done_time': step['done_time']} if step.get('done_time') else {}),
            **({'weight_g': step['weight_g']} if step.get('weight_g') else {}),
        },
    )
    await db.flush()
    return order
