"""Production orders: opening, editing and copying a run, and the module's one door.

A run's other concerns live beside this file, one module each, and are called
through here:

- ``production_reads``: what the runs are;
- ``production_plan``: how big a run is and what it would take;
- ``production_shortages``: what it lacks, ordered or put on a shopping list;
- ``production_consumption``: its ingredients taken off the shelf;
- ``production_cost``: what it cost;
- ``production_output``: what it made, put on the shelf;
- ``production_progress``: started, filled in portions, ticked off;
- ``production_closing``: completed or finished;
- ``production_reversal``: cancelled, or taken back.

None of those modules imports this one.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, UserContextDTO
from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.public_api import core_api
from app.modules.warehouse.warehouse_api import warehouse_api

from . import batch_events, bom_service, ingredient_run, recipe_service
from ._schemas_ingredient_run import IngredientRunInput
from ._schemas_production import (
    ProductionMadeCreate,
    ProductionOrderCreate,
    ProductionOrderUpdate,
    ProductionStartedCreate,
)
from ._status_labels import RunStatusRejectionError
from .availability_service import ShortageItem
from .exceptions import ShortageBlockedError, ShortageWarningError
from .models import MakerRecipe, ProductionOrder
from .production_closing import complete_production, finish_production
from .production_cost import (
    _refuse_a_unit_cost_a_record_cannot_keep_async,
    line_material_cost,
)
from .production_guards import refuse_a_held_back_output
from .production_journal import journal_opened, quantity_unit, stored_qty
from .production_plan import (
    estimate_run,
    plan_of,
    preview_production,
    recipe_of,
    refuse_a_part_of_a_piece,
)
from .production_progress import record_portion, start_production, tick_step
from .production_reads import (
    get_order,
    list_lines,
    list_orders,
    list_portions,
    monthly_result,
)
from .production_reversal import cancel_order
from .production_shortages import (
    add_shortages_to_shopping_list,
    create_shortage_purchase_order,
    put_missing_on_shopping_list,
    short_for_run,
)

__all__ = [
    '_refuse_a_unit_cost_a_record_cannot_keep_async',
    'add_shortages_to_shopping_list',
    'cancel_order',
    'complete_production',
    'create_order',
    'create_shortage_purchase_order',
    'duplicate_order',
    'estimate_run',
    'finish_production',
    'get_order',
    'line_material_cost',
    'list_lines',
    'list_orders',
    'list_portions',
    'monthly_result',
    'preview_production',
    'put_missing_on_shopping_list',
    'recipe_of',
    'record_made',
    'record_portion',
    'start_new',
    'start_production',
    'tick_step',
    'update_order',
]

PR_DOC_TYPE = 'PR'


#: Digits of the sequence on a run's number. The document register's default is
#: three, and runs already printed have four. The rest of the number's shape is
#: the organization's.
PR_NUMBER_WIDTH = 4


async def _highest_pr_number_async(db: AsyncSession, org_id: UUID, prefix: str) -> int:
    """The largest sequence already printed on a run under *prefix*.

    Runs are not documents, so the numbering engine, which counts ``documents``,
    cannot find the highest one itself and would offer a number already used.
    """

    numbers = await db.scalars(
        select(ProductionOrder.number).where(
            ProductionOrder.organization_id == org_id,
            ProductionOrder.number.like(f'{prefix}%'),
        )
    )
    # Legacy rows carry NULL. It never matches the prefix, but the type allows it.
    printed = [number for number in numbers.all() if number is not None]
    return warehouse_api.highest_sequence(printed, prefix)


async def _next_order_number(db: AsyncSession, organization_id: UUID) -> str:
    """Next run number from the organization's document register.

    The numbering engine holds the advisory lock, the counter and the year rule,
    so runs follow the organization's own document numbering. A run has no
    document date, so its year is that of the organization's today.
    """

    return await warehouse_api.generate_number_async(
        db,
        organization_id,
        PR_DOC_TYPE,
        highest_in_use=lambda prefix: _highest_pr_number_async(
            db, organization_id, prefix
        ),
        sequence_width=PR_NUMBER_WIDTH,
    )


def _refuse_by_the_strategy(
    strategy: str, shortages: list[ShortageItem], *, confirmed: bool
) -> None:
    """What ``create_on_shortage_strategy`` says about a plan that is short.

    BLOCK refuses whatever the request confirms; WARN refuses until the
    request confirms it; ALLOW never refuses.
    """
    if not shortages:
        return

    if strategy == 'BLOCK':
        raise ShortageBlockedError(shortages)
    if strategy == 'WARN' and not confirmed:
        raise ShortageWarningError(shortages)


async def create_order(
    db: AsyncSession,
    organization_id: UUID,
    data: ProductionOrderCreate,
    user: UserContextDTO,
    *,
    ask_the_strategy: bool = True,
) -> ProductionOrder:
    """Persist a new DRAFT order. ``complete_production`` fulfils it later.

    Without ``data.recipe_id`` the product's default recipe is used; a product
    with none is refused.

    ``create_on_shortage_strategy`` applies: ALLOW always creates; WARN raises
    ``ShortageWarningError`` unless ``confirm_shortage`` answers it; BLOCK
    raises ``ShortageBlockedError`` whatever the request confirms.
    *ask_the_strategy* is ``False`` only for :func:`record_made`: a run that
    already happened is not a plan to refuse.
    """
    if (
        await core_api.locations.get_async(db, organization_id, data.output_location_id)
        is None
    ):
        raise EntityNotFoundError('storage')
    await refuse_a_held_back_output(db, organization_id, data.output_location_id)
    if data.recipe_id is not None:
        # Locked: the recipe is checked and an order created from it in one
        # transaction, and nothing else serialises that. The numbering engine
        # locks its counter only.
        result = await db.execute(
            select(MakerRecipe)
            .where(
                MakerRecipe.organization_id == organization_id,
                MakerRecipe.id == data.recipe_id,
            )
            .with_for_update()
        )
        recipe = result.scalar_one_or_none()
        if recipe is None:
            raise ServiceRejectionError('production_recipe_not_found')
        if recipe.output_template_id != data.output_template_id:
            raise ServiceRejectionError('production_recipe_product_mismatch')
        resolved_recipe_id = recipe.id
    else:
        recipe = await bom_service.find_default_recipe(
            db, organization_id, data.output_template_id
        )
        if recipe is None:
            raise ServiceRejectionError('production_no_recipe')
        resolved_recipe_id = recipe.id

    # Computed whatever the strategy: ALLOW records it on the order too, so a
    # refusal at completion can tell "never satisfiable" from "ran out since the
    # draft was created".
    settings = await recipe_service.get_settings(db, organization_id, for_update=True)

    plan = await plan_of(db, organization_id, data, recipe)
    shortages = await short_for_run(
        db,
        organization_id,
        resolved_recipe_id,
        plan.planned_qty,
        output_location_id=data.output_location_id,
        formula=plan.formula,
    )
    if ask_the_strategy:
        _refuse_by_the_strategy(
            settings.create_on_shortage_strategy,
            shortages,
            confirmed=data.confirm_shortage,
        )

    obj = ProductionOrder(
        organization_id=organization_id,
        number=await _next_order_number(db, organization_id),
        output_template_id=data.output_template_id,
        recipe_id=resolved_recipe_id,
        planned_qty=plan.planned_qty,
        estimate_method=plan.method,
        batches_put_in=plan.batches,
        estimate_yield_qty=plan.yield_qty,
        ingredient_inputs=plan.inputs,
        output_storage_location_id=data.output_location_id,
        production_date=data.production_date,
        notes=data.notes,
        output_lot_name=data.output_lot_name,
        created_by=user.id,
        status='DRAFT',
        short_at_create=bool(shortages),
    )
    db.add(obj)
    await db.flush()
    if data.from_ingredients is not None:
        await ingredient_run.remember_method(
            db, organization_id, recipe, data.from_ingredients.method, user
        )
    await journal_opened(db, obj, user)
    return obj


def _plan_shape(order: ProductionOrder) -> dict[str, object]:
    """The fields a draft's edit can move. A quantity stays a ``Decimal`` so
    comparing it is numeric (``4`` and ``4.000`` are one quantity); the
    journal writes it down as exact digits."""
    return {
        'planned_qty': stored_qty(order.planned_qty),
        'production_date': (
            order.production_date.isoformat() if order.production_date else None
        ),
        'notes': order.notes,
        'good_batch': order.good_batch,
    }


async def _size_from_ingredients(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    stated: IngredientRunInput,
    user: UserContextDTO,
) -> None:
    """Size a draft again from what is now put in."""
    recipe = await recipe_of(
        db, organization_id, order.output_template_id, order.recipe_id
    )
    plan = await ingredient_run.plan_stated(db, organization_id, recipe, stated)
    order.planned_qty = plan.planned_qty
    order.estimate_method = stated.method
    order.batches_put_in = plan.batches
    order.estimate_yield_qty = recipe.batch_yield_qty
    order.ingredient_inputs = plan.inputs
    await ingredient_run.remember_method(
        db, organization_id, recipe, stated.method, user
    )


async def update_order(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    data: ProductionOrderUpdate,
    user: UserContextDTO,
) -> ProductionOrder:
    """Update editable fields of an order.

    ``planned_qty``, ``from_ingredients`` and ``production_date`` change a DRAFT
    only. ``notes`` stay
    writable in every status. ``good_batch`` marks a closed run as one to make
    again and is refused before that: nobody knows yet how it turned out. Every
    change is journalled with both sides.
    """
    order = await get_order(db, organization_id, order_id)
    if order is None:
        raise EntityNotFoundError(
            'production_order', f'Production order {order_id} not found'
        )
    # Read again under the row lock a completion takes before trusting the
    # status. A second edit waits too, and journals from what the first left.
    await db.refresh(order, with_for_update=True)
    # A date sent as null clears it, so naming the field is what moves the plan.
    moves_the_plan = (
        data.planned_qty is not None
        or data.from_ingredients is not None
        or 'production_date' in data.model_fields_set
    )
    if order.status != 'DRAFT' and moves_the_plan:
        raise RunStatusRejectionError(
            'production_update_not_draft', status=order.status
        )
    before = _plan_shape(order)
    if data.from_ingredients is not None:
        await _size_from_ingredients(
            db, organization_id, order, data.from_ingredients, user
        )
    planned_qty_changed = (
        data.planned_qty is not None and order.planned_qty != data.planned_qty
    )
    if planned_qty_changed and order.batches_put_in is not None:
        raise ServiceRejectionError('production_planned_from_ingredients')
    if planned_qty_changed:
        assert data.planned_qty is not None  # what a changed quantity means
        await refuse_a_part_of_a_piece(
            db, organization_id, order.output_template_id, data.planned_qty
        )
    if data.planned_qty is not None:
        order.planned_qty = data.planned_qty
    resized = before['planned_qty'] != stored_qty(order.planned_qty)
    # A field left out stays as it is; one sent as null is cleared.
    if 'production_date' in data.model_fields_set:
        order.production_date = data.production_date
    if 'notes' in data.model_fields_set:
        order.notes = data.notes
    if data.good_batch is not None and data.good_batch != order.good_batch:
        if order.status != 'COMPLETED':
            raise ServiceRejectionError('production_good_batch_not_closed')
        order.good_batch = data.good_batch
    # The flag answers "was this run ever satisfiable?", which a changed planned
    # quantity changes.
    if (resized or data.from_ingredients) and order.recipe_id is not None:
        shortages = await short_for_run(
            db,
            organization_id,
            order.recipe_id,
            order.planned_qty,
            output_location_id=order.output_storage_location_id,
            formula=ingredient_run.entered_formula(order),
        )
        order.short_at_create = bool(shortages)
    await db.flush()
    # Journalled only when something moved; a resave writes nothing.
    after = _plan_shape(order)
    moved = [key for key in before if before[key] != after[key]]
    if {'planned_qty', 'production_date'} & set(moved) and order.status == 'DRAFT':
        await batch_events.moved(db, order)
    if moved:
        unit: dict[str, str] = {}
        if 'planned_qty' in moved:
            output = await core_api.product_templates.get_async(
                db, organization_id, order.output_template_id
            )
            unit = await quantity_unit(db, organization_id, output)
        await core_api.audit_log.log_action_async(
            db,
            organization_id=organization_id,
            user_id=user.id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.MAKER_PRODUCTION_ORDER,
            target_id=order.id,
            snapshot={
                'name': order.number,
                'before': {key: before[key] for key in moved},
                'after': {key: after[key] for key in moved},
                **unit,
            },
        )
    return order


async def duplicate_order(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    user: UserContextDTO,
) -> ProductionOrder:
    """Create a fresh DRAFT order seeded from an existing one.

    Copies the plan, not the completion's artefacts: no lines, no produced item,
    no cost snapshot. ``notes`` is prefixed with ``[duplicate]``.

    ``create_on_shortage_strategy`` is asked as at creation: BLOCK refuses a copy
    the stock cannot cover. WARN lets it through, since the copy opens on its own
    page, which names the shortage.
    """
    source = await get_order(db, organization_id, order_id)
    if source is None:
        raise EntityNotFoundError(
            'production_order', f'Production order {order_id} not found'
        )

    dup_notes = f'[duplicate] {source.notes}' if source.notes else '[duplicate]'
    # Measured against today's stock, not copied from the source.
    short_at_create = False
    if source.recipe_id is not None:
        shortages = await short_for_run(
            db,
            organization_id,
            source.recipe_id,
            source.planned_qty,
            output_location_id=source.output_storage_location_id,
            formula=ingredient_run.entered_formula(source),
        )
        settings = await recipe_service.get_settings(db, organization_id)
        _refuse_by_the_strategy(
            settings.create_on_shortage_strategy, shortages, confirmed=True
        )
        short_at_create = bool(shortages)
    dup = ProductionOrder(
        organization_id=organization_id,
        number=await _next_order_number(db, organization_id),
        output_template_id=source.output_template_id,
        recipe_id=source.recipe_id,
        planned_qty=source.planned_qty,
        estimate_method=source.estimate_method,
        batches_put_in=source.batches_put_in,
        estimate_yield_qty=source.estimate_yield_qty,
        ingredient_inputs=source.ingredient_inputs,
        output_storage_location_id=source.output_storage_location_id,
        production_date=source.production_date,
        notes=dup_notes,
        created_by=user.id,
        status='DRAFT',
        short_at_create=short_at_create,
    )
    db.add(dup)
    await db.flush()
    await journal_opened(db, dup, user, copied_from=source.number)
    return dup


async def start_new(
    db: AsyncSession,
    organization_id: UUID,
    data: ProductionStartedCreate,
    user: UserContextDTO,
) -> ProductionOrder:
    """Open a run and take its ingredients in one step.

    As with a run already made, goods are being worked on now: the shortage
    strategy is not asked, and what the records lack is recorded on the line.
    """
    order = await create_order(
        db,
        organization_id,
        data.model_copy(update={'production_date': None}),
        user,
        ask_the_strategy=False,
    )
    return await start_production(
        db,
        organization_id,
        order.id,
        user,
        started_on=data.production_date,
        ingredient_lots=data.ingredient_lots,
        allow_shortfall=True,
        used=data,
    )


async def record_made(
    db: AsyncSession,
    organization_id: UUID,
    data: ProductionMadeCreate,
    user: UserContextDTO,
) -> ProductionOrder:
    """Record a run that has already happened: one step, create and complete.

    The order is opened and closed in one transaction, so goods already made are
    not refused for ingredients the records do not hold: the shortage strategy is
    not asked, and what the records lack is recorded on the ingredient's line,
    which puts it up for a count.
    """
    order = await create_order(db, organization_id, data, user, ask_the_strategy=False)
    return await complete_production(
        db,
        organization_id,
        order.id,
        user,
        actual_qty=data.actual_qty,
        record_shortfall=True,
        best_before=data.best_before,
        ingredient_lots=data.ingredient_lots,
        made_on=data.production_date,
        used=data,
    )
