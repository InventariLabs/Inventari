"""Production orders: planning, taking ingredients, putting output on the shelf.

Closing a run is one atomic transaction. Neither this service nor the Core API
commits, so any raise rolls back the whole run:
  1. Resolve the multi-level BOM to a flat list of (child, qty, unit).
  2. Consume, by each product's FIFO/FEFO and possibly from several locations;
     a deficit is refused, never consumed in part.
  3. Cost the run from what the consumed layers gave up, not before.
  4. Create the output record, post its movement and its valuation receipt.
  5. Keep a ``ProductionOrderLine`` per ingredient and stamp the order COMPLETED.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta, tzinfo
from decimal import Decimal
from typing import TYPE_CHECKING, cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    ItemAction,
    ItemCreateDTO,
    ProductTemplateDTO,
    ShoppingListItemCreateDTO,
    ShoppingListItemDTO,
    UserContextDTO,
)
from app.core.cost_estimates import UnitCostEstimate
from app.core.db_utils import paginate_async
from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.logging import get_logger
from app.core.module_sdk import PRICE_MAX, PRICE_SCALE
from app.core.money import quantise
from app.core.public_api import core_api
from app.i18n import Language
from app.i18n.service import get_unit_label, stated_quantity

from . import (
    batch_events,
    bom_service,
    cost_rollup,
    ingredient_batches,
    ingredient_run,
    output_batch,
    processing_loss,
    production_reversal,
    recipe_service,
    stock_consumption,
    used_ingredients,
)
from ._schemas_batches import IngredientLotChoice
from ._schemas_ingredient_run import (
    EstimateMethod,
    EstimateRead,
    EstimateRequest,
)
from ._schemas_production import (
    ProductionMadeCreate,
    ProductionOrderCreate,
    ProductionOrderUpdate,
    ProductionPreviewRequest,
    ProductionPreviewResponse,
    ShortageShoppingListResponse,
    UsedAtClosing,
)
from ._schemas_recipes import (
    ConsumptionRule,
    IngredientAvailabilityItem,
    ShortagePurchaseOrderResponse,
)
from ._status_labels import RunStatusRejectionError
from ._valuation_batch import fetch_estimates_batch
from .models import (
    MakerRecipe,
    ProductionOrder,
    ProductionOrderLine,
    ProductionPortion,
)
from .stock_first import StockPool

if TYPE_CHECKING:
    from .availability_service import ShortageItem

logger = get_logger(__name__)


async def get_order(
    db: AsyncSession, organization_id: UUID, order_id: UUID
) -> ProductionOrder | None:
    """Fetch a production order by id, scoped to the organization."""
    result = await db.execute(
        select(ProductionOrder).where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrder.id == order_id,
        )
    )
    return result.scalar_one_or_none()


async def list_lines(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
) -> list[ProductionOrderLine]:
    """Return all ProductionOrderLine rows for a given order, scoped to org."""
    result = await db.execute(
        select(ProductionOrderLine)
        .join(
            ProductionOrder,
            ProductionOrderLine.production_order_id == ProductionOrder.id,
        )
        .where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrderLine.production_order_id == order_id,
        )
    )
    return list(result.scalars().all())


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


async def list_orders(
    db: AsyncSession,
    organization_id: UUID,
    output_template_id: UUID | None = None,
    status: str | None = None,
    *,
    sort: str = 'newest',
    date_from: date | None = None,
    date_to: date | None = None,
    planned_from: date | None = None,
    planned_to: date | None = None,
    offset: int = 0,
    limit: int = 50,
) -> tuple[list[ProductionOrder], int]:
    """List production orders with optional filters, sorting, and pagination.

    ``sort`` is one of: newest, oldest, cost_desc. ``date_from`` / ``date_to``
    apply to ``created_at``: whole days on the organization's clock, inclusive.
    ``planned_from`` / ``planned_to`` bound ``production_date``, so a run with no
    planned day is in no such period.
    """
    base_where = [ProductionOrder.organization_id == organization_id]
    if output_template_id is not None:
        base_where.append(ProductionOrder.output_template_id == output_template_id)
    if status is not None:
        base_where.append(ProductionOrder.status == status)
    if date_from is not None or date_to is not None:
        tz = await core_api.organizations.timezone_async(db, organization_id)
        # The calendar's own ends set no bound: an instant beyond them cannot be
        # stated.
        if date_from is not None and date_from > date.min:
            start = datetime.combine(date_from, time.min, tzinfo=tz)
            base_where.append(ProductionOrder.created_at >= start)
        if date_to is not None and date_to < date.max:
            end = datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=tz)
            base_where.append(ProductionOrder.created_at < end)
    if planned_from is not None:
        base_where.append(ProductionOrder.production_date >= planned_from)
    if planned_to is not None:
        base_where.append(ProductionOrder.production_date <= planned_to)

    stmt = select(ProductionOrder).where(*base_where)
    if sort == 'oldest':
        stmt = stmt.order_by(ProductionOrder.created_at.asc())
    elif sort == 'cost_desc':
        stmt = stmt.order_by(ProductionOrder.total_cost.desc().nullslast())
    else:
        stmt = stmt.order_by(ProductionOrder.created_at.desc())

    return await paginate_async(db, stmt, limit=limit, offset=offset)


@dataclass
class _MonthBucket:
    result: Decimal = Decimal('0')
    orders: int = 0
    overproduced_orders: int = 0
    #: Runs that state no result because an ingredient they took had no cost,
    #: and the ingredients that lacked one.
    unpriced_runs: set[UUID] = field(default_factory=set)
    unpriced_templates: set[UUID] = field(default_factory=set)


async def monthly_result(
    db: AsyncSession,
    organization_id: UUID,
    months: int = 6,
) -> list[dict[str, str | Decimal | int | list[str]]]:
    """The financial result per calendar month, oldest to newest.

    A month sums ``result_per_unit × actual_qty`` (else ``planned_qty``) of the
    COMPLETED orders with a result snapshot. Months without any are included.
    """
    # Months follow the organization's calendar, not the server's.
    tz = await core_api.organizations.timezone_async(db, organization_id)
    today = await core_api.organizations.today_async(db, organization_id)
    first_day = today.replace(day=1)
    year, month = first_day.year, first_day.month
    for _ in range(months - 1):
        month -= 1
        if month == 0:
            month = 12
            year -= 1
    start = datetime.combine(date(year, month, 1), datetime.min.time(), tzinfo=tz)

    result = await db.execute(
        select(
            ProductionOrder.completed_at,
            ProductionOrder.result_per_unit,
            ProductionOrder.actual_qty,
            ProductionOrder.planned_qty,
            ProductionOrder.overproduced,
        ).where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrder.status == 'COMPLETED',
            ProductionOrder.completed_at.is_not(None),
            ProductionOrder.completed_at >= start,
            ProductionOrder.result_per_unit.is_not(None),
        )
    )
    rows = result.all()

    buckets: dict[str, _MonthBucket] = {}
    cur_year, cur_month = year, month
    for _ in range(months):
        key = f'{cur_year:04d}-{cur_month:02d}'
        buckets[key] = _MonthBucket()
        cur_month += 1
        if cur_month == 13:
            cur_month = 1
            cur_year += 1

    for row in rows:
        completed_at = row.completed_at.astimezone(tz)
        key = f'{completed_at.year:04d}-{completed_at.month:02d}'
        bucket = buckets.setdefault(key, _MonthBucket())
        effective_qty = row.actual_qty or row.planned_qty
        if effective_qty and effective_qty > 0:
            bucket.result += row.result_per_unit * effective_qty
        bucket.orders += 1
        if row.overproduced:
            bucket.overproduced_orders += 1

    names = await _bucket_unpriced_runs(db, organization_id, start, tz, buckets)

    return [
        {
            'month': key,
            'result': quantise(value.result),
            'orders': value.orders,
            'overproduced_orders': value.overproduced_orders,
            'unpriced_orders': len(value.unpriced_runs),
            'unpriced_ingredients': sorted(
                names[template_id]
                for template_id in value.unpriced_templates
                if template_id in names
            ),
        }
        for key, value in sorted(buckets.items())
    ]


async def _bucket_unpriced_runs(
    db: AsyncSession,
    organization_id: UUID,
    start: datetime,
    tz: tzinfo,
    buckets: dict[str, _MonthBucket],
) -> dict[UUID, str]:
    """File into *buckets* the runs a missing price keeps out of the result.

    A run priced for sale states no result when an ingredient it took had no
    cost. The month says how many such runs there were and what they lacked,
    or it would read as a month with nothing made. Returns the ingredients'
    names.
    """
    rows = await db.execute(
        select(
            ProductionOrder.completed_at,
            ProductionOrder.id,
            ProductionOrderLine.child_template_id,
        )
        .join(
            ProductionOrderLine,
            ProductionOrderLine.production_order_id == ProductionOrder.id,
        )
        .where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrder.status == 'COMPLETED',
            ProductionOrder.completed_at.is_not(None),
            ProductionOrder.completed_at >= start,
            ProductionOrder.result_per_unit.is_(None),
            ProductionOrder.reference_price_snapshot.is_not(None),
            ProductionOrderLine.unit_cost_snapshot.is_(None),
            ProductionOrderLine.consumed_qty > 0,
        )
    )
    templates: set[UUID] = set()
    for completed_at, order_id, template_id in rows.all():
        local = completed_at.astimezone(tz)
        bucket = buckets.setdefault(
            f'{local.year:04d}-{local.month:02d}', _MonthBucket()
        )
        bucket.unpriced_runs.add(order_id)
        if template_id is not None:
            bucket.unpriced_templates.add(template_id)
            templates.add(template_id)
    if not templates:
        return {}
    found = await core_api.product_templates.get_many_async(
        db, organization_id, list(templates)
    )
    return {template_id: template.name for template_id, template in found.items()}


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
    from app.modules.warehouse.warehouse_api import warehouse_api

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
    from app.modules.warehouse.warehouse_api import warehouse_api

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
    from .exceptions import ShortageBlockedError, ShortageWarningError

    if strategy == 'BLOCK':
        raise ShortageBlockedError(shortages)
    if strategy == 'WARN' and not confirmed:
        raise ShortageWarningError(shortages)


#: Named in full so the catalogue of refusal codes can read them.
_HELD_BACK_OUTPUT_REFUSALS = {
    'receiving': 'production_output_receiving',
    'quarantine': 'production_output_quarantine',
}


async def _refuse_a_held_back_output(
    db: AsyncSession, organization_id: UUID, location_id: UUID
) -> None:
    """Refuse an output location goods are not kept in.

    Stock made in a receiving area or a quarantine would sit where picking does
    not look. Core names such places, the module that sets them apart says why.
    """
    reason = (await core_api.locations.held_back_async(db, organization_id)).get(
        location_id
    )
    if reason in _HELD_BACK_OUTPUT_REFUSALS:
        raise ServiceRejectionError(_HELD_BACK_OUTPUT_REFUSALS[reason])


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
    await _refuse_a_held_back_output(db, organization_id, data.output_location_id)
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
    from .availability_service import compute_shortage_list, resolve_check_location

    check_location_id = await resolve_check_location(
        db,
        organization_id,
        context_location_id=data.output_location_id,
    )
    plan = await _plan_of(db, organization_id, data, recipe)
    shortages = await compute_shortage_list(
        db,
        organization_id,
        resolved_recipe_id,
        plan.planned_qty,
        location_id=check_location_id,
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
    await _journal_opened(db, obj, user)
    return obj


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


async def _refuse_a_part_of_a_piece(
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


async def _plan_of(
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
        await _refuse_a_part_of_a_piece(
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


async def _journal_opened(
    db: AsyncSession,
    order: ProductionOrder,
    user: UserContextDTO,
    copied_from: str | None = None,
) -> None:
    """Journal the opening, so a draft never fulfilled reads as "planned, then
    dropped". A copy names the order it was copied from."""
    output = await core_api.product_templates.get_async(
        db, order.organization_id, order.output_template_id
    )
    snapshot: dict[str, object] = {
        'name': order.number,
        'status': 'DRAFT',
        'output': output.name if output else None,
        'planned_qty': str(_stored_qty(order.planned_qty)),
        **await _quantity_unit(db, order.organization_id, output),
    }
    if copied_from is not None:
        snapshot['copied_from'] = copied_from
    await core_api.audit_log.log_action_async(
        db,
        organization_id=order.organization_id,
        user_id=user.id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.MAKER_PRODUCTION_ORDER,
        target_id=order.id,
        snapshot=snapshot,
    )


async def _stated_with_unit(
    db: AsyncSession, organization_id: UUID, order: ProductionOrder, qty: Decimal
) -> str:
    """*qty* as a refusal says it: in the reader's number format, with the
    output product's unit, so "7" is never a bare number."""
    template = await core_api.product_templates.get_async(
        db, organization_id, order.output_template_id
    )
    symbol = await _unit_symbol(db, organization_id, template)
    stated = stated_quantity(_stored_qty(qty))
    return f'{stated} {get_unit_label(symbol)}' if symbol else stated


async def _unit_symbol(
    db: AsyncSession, organization_id: UUID, template: ProductTemplateDTO | None
) -> str | None:
    """The symbol of the unit *template* is kept in, when it names one."""
    if template is None or template.uom_id is None:
        return None
    uom = await core_api.uoms.get_async(db, template.uom_id, organization_id)
    return uom.symbol if uom else None


async def _quantity_unit(
    db: AsyncSession, organization_id: UUID, output: ProductTemplateDTO | None
) -> dict[str, str]:
    """``quantity_unit`` for an entry that journals a run's quantity."""
    symbol = await _unit_symbol(db, organization_id, output)
    return {'quantity_unit': symbol} if symbol else {}


def _stored_qty(qty: Decimal) -> Decimal:
    """A quantity as the column keeps it (``Numeric(12, 3)``), so the journal
    records the digits the database holds, not the ones a form posted."""
    return quantise(qty, 3)


def _plan_shape(order: ProductionOrder) -> dict[str, object]:
    """The fields a draft's edit can move. A quantity stays a ``Decimal`` so
    comparing it is numeric (``4`` and ``4.000`` are one quantity); the
    journal writes it down as exact digits."""
    return {
        'planned_qty': _stored_qty(order.planned_qty),
        'production_date': (
            order.production_date.isoformat() if order.production_date else None
        ),
        'notes': order.notes,
        'good_batch': order.good_batch,
    }


async def _recipe_name(
    db: AsyncSession, organization_id: UUID, recipe_id: UUID | None
) -> str | None:
    """Name of a recipe, for error messages. ``None`` when there is no recipe."""
    if recipe_id is None:
        return None
    result = await db.execute(
        select(MakerRecipe.name).where(
            MakerRecipe.id == recipe_id,
            MakerRecipe.organization_id == organization_id,
        )
    )
    return result.scalar_one_or_none()


async def _lock_order(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    *,
    expected: str = 'DRAFT',
    refusal: str = 'production_complete_not_draft',
) -> ProductionOrder:
    """Load the order FOR UPDATE and refuse anything that is not *expected*.

    The status guard is a read-modify-write, so concurrent completes must
    serialize. *refusal* is the sentence for the other statuses.
    """
    result = await db.execute(
        select(ProductionOrder)
        .where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrder.id == order_id,
        )
        .with_for_update()
    )
    order = result.scalar_one_or_none()
    if order is None:
        raise EntityNotFoundError(
            'production_order', f'Production order {order_id} not found'
        )
    if order.status != expected:
        # A double-tap on "complete" gets here, so the refusal names the status
        # in the reader's language.
        raise RunStatusRejectionError(refusal, status=order.status)
    return order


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


async def _explode_planned_consumption(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    pool: StockPool,
) -> list[tuple[UUID, Decimal, str]]:
    """Explode what the run consumes: full planned consumption.

    **A run consumes by a fresh expansion, not by frozen lines.** The recipe is
    read as it stands when the ingredients are taken; the
    ``ProductionOrderLine`` rows record what happened, they are not a plan the
    run follows. Editing a BOM line while an order is a draft therefore changes
    what that order will take, which is why every such write is journalled
    (``recipe_service.log_recipe_change``).

    The order's own recipe is exploded, and nested sub-assemblies use their
    default recipe. An intermediate on the shelf is taken from the *pool* first,
    and only the part its stock does not cover is exploded through its recipe.

    Quantities come back **in each ingredient's stock unit**, converted here so
    that consumption, cost and order lines agree. The ledger knows nothing about
    units: a 500 g line against stock kept in kilograms would pass the
    availability check, which converts, and then take 500 kg.
    """
    flat = await bom_service.explode_in_stock_units(
        db,
        organization_id,
        order.output_template_id,
        order.planned_qty,
        recipe_id=order.recipe_id,
        pool=pool,
        whole=True,
    )

    # A run that explodes to nothing would put goods on the shelf against zero
    # consumption, so it is refused before anything is touched.
    if not flat:
        from .exceptions import EmptyBillOfMaterialsError

        raise EmptyBillOfMaterialsError(
            order.recipe_id,
            await _recipe_name(db, organization_id, order.recipe_id),
        )
    return flat


async def _assert_stock_is_available(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    check_location_id: UUID | None,
    *,
    record_shortfall: bool = False,
    used: dict[UUID, Decimal] | None = None,
) -> None:
    """Refuse a short run before consuming anything, naming every shortage.

    *check_location_id* must be the scope the draw consumes under, resolved once
    by the caller so the two cannot disagree. Legacy orders with no recipe skip
    the check.

    *used* holds the ingredients a person said were used in another quantity
    than the run takes, in their stock units: each is judged on that quantity.
    """
    if order.recipe_id is None:
        return

    from .availability_service import compute_shortage_list, shortages_in_stock_units
    from .exceptions import InsufficientStockError

    shortages = await compute_shortage_list(
        db,
        organization_id,
        order.recipe_id,
        order.planned_qty,
        location_id=check_location_id,
        formula=ingredient_run.entered_formula(order),
    )
    if used:
        shortages = [
            item
            for item in shortages
            if item.child_template_id not in used or item.shortage is None
        ] + await shortages_in_stock_units(
            db, organization_id, used, location_id=check_location_id
        )
    if record_shortfall:
        # The run already happened, so a shortage means the records are wrong.
        # A line nobody can measure against its stock is still refused: what to
        # take off the shelf for it cannot be told.
        shortages = [item for item in shortages if item.shortage is None]
    if shortages:
        raise InsufficientStockError(shortages, short_at_create=order.short_at_create)


async def _recipe_for_order(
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
    recipe = await _recipe_for_order(db, organization_id, order)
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


@dataclass
class Consumption:
    """What a run took: the movements, what it cost, and the cost per unit.

    ``cost`` is what the cost ledger gave up, kept whole so lines and order
    agree even when a cost does not divide evenly; ``unit_costs`` divides it per
    ingredient. An ingredient the ledger cannot price appears in neither.
    ``shortfalls`` holds what a run recorded after the fact used beyond what the
    records held.
    """

    records: dict[UUID, list[stock_consumption.ConsumptionRecord]] = field(
        default_factory=dict
    )
    cost: Decimal = Decimal('0')
    unit_costs: dict[UUID, Decimal] = field(default_factory=dict)
    #: Per line of the flat list (by position), what the records lacked.
    shortfalls: dict[int, Decimal] = field(default_factory=dict)


async def _takeable(
    db: AsyncSession,
    organization_id: UUID,
    flat: list[tuple[UUID, Decimal, str]],
    location_id: UUID | None,
    chosen: ingredient_batches.ChosenParts,
) -> dict[tuple[UUID, UUID | None], Decimal]:
    """How much the draw could take of each ingredient and batch, at most its need.

    Keyed by (ingredient, batch): ``None`` for an ingredient nobody chose a
    batch for, whose need goes to the removal order. Asked under the locks the
    run already holds, by the plan the draw itself follows
    (``plan_draw_async``), so what it names can be taken.
    """
    needs: dict[tuple[UUID, UUID | None], Decimal] = {}
    for child_id, child_qty, _unit in flat:
        if child_id in chosen or child_qty <= 0:
            continue
        unchosen: tuple[UUID, UUID | None] = (child_id, None)
        needs[unchosen] = needs.get(unchosen, Decimal('0')) + child_qty
    for child_id, queue in chosen.items():
        for chosen_lot, qty in queue:
            key: tuple[UUID, UUID | None] = (child_id, chosen_lot)
            needs[key] = needs.get(key, Decimal('0')) + qty
    takeable: dict[tuple[UUID, UUID | None], Decimal] = {}
    for (child_id, lot_id), need in needs.items():
        free: Decimal
        if lot_id is not None:
            free = await ingredient_batches.free_in_batch(
                db, organization_id, child_id, lot_id, location_id
            )
        else:
            takes = await core_api.stock.plan_draw_async(
                db, organization_id, child_id, location_id, need, any_owner=True
            )
            free = sum((take.consumed for take in takes), Decimal('0'))
        takeable[(child_id, lot_id)] = min(need, free)
    return takeable


async def _consume_ingredients(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    flat: list[tuple[UUID, Decimal, str]],
    user: UserContextDTO,
    *,
    location_id: UUID | None = None,
    record_shortfall: bool = False,
    chosen: ingredient_batches.ChosenParts | None = None,
) -> Consumption:
    """Take every exploded ingredient out of stock and off the books.

    *flat* arrives in stock units. *location_id* is the scope the availability
    check judged the run under, and the draw takes from that same set.

    *record_shortfall* is a run that already happened: each ingredient takes
    what the records can give and the rest is the line's shortfall, valued at
    the ingredient's estimated cost, or a run of goods the records never held
    would cost nothing.

    *chosen* holds batches already checked by
    ``ingredient_batches.resolve_choices``: an ingredient in it is taken from
    those and no other, the rest go by the removal order.
    """
    chosen = chosen or {}
    outcome = Consumption()
    consumed_per_child = outcome.records
    cost_sums: dict[UUID, Decimal] = {}
    qty_sums: dict[UUID, Decimal] = {}
    # Every card the run touches is locked here, sorted, before the first draw
    # is planned: locking each at its own draw deadlocks concurrent runs. The
    # output card is in the set for a run that eats A to make B beside one that
    # eats B to make A.
    history_changes = {
        'reason': 'production_run',
        'production_order_id': str(order.id),
        'production_order_number': order.number or str(order.id),
    }
    await core_api.stock.lock_async(
        db,
        organization_id,
        keys=sorted(
            {(child_template_id, None) for child_template_id, _qty, _unit in flat}
            | {(order.output_template_id, None)}
        ),
    )
    takeable = (
        await _takeable(db, organization_id, flat, location_id, chosen)
        if record_shortfall
        else None
    )
    estimates = (
        await fetch_estimates_batch(db, organization_id, flat)
        if record_shortfall
        else {}
    )
    for index, (child_template_id, child_qty, _unit) in enumerate(flat):
        consumed_per_child.setdefault(child_template_id, [])
        child_template = None
        for lot_id, part_qty in ingredient_batches.parts_for_line(
            chosen, child_template_id, child_qty
        ):
            draw = part_qty
            if takeable is not None:
                key = (child_template_id, lot_id)
                draw = min(part_qty, takeable.get(key, Decimal('0')))
                takeable[key] = takeable.get(key, Decimal('0')) - draw
                if draw < part_qty:
                    shortfall = part_qty - draw
                    outcome.shortfalls[index] = (
                        outcome.shortfalls.get(index, Decimal('0')) + shortfall
                    )
                    rate = estimates.get(
                        child_template_id, UnitCostEstimate()
                    ).unit_cost
                    if rate is not None:
                        outcome.cost += rate * shortfall
                        cost_sums[child_template_id] = (
                            cost_sums.get(child_template_id, Decimal('0'))
                            + rate * shortfall
                        )
                        qty_sums[child_template_id] = (
                            qty_sums.get(child_template_id, Decimal('0')) + shortfall
                        )
            if draw <= 0:
                continue
            if child_template is None:
                child_template = await core_api.product_templates.get_async(
                    db, organization_id, child_template_id
                )
            records = await stock_consumption.consume_across_locations(
                db,
                organization_id,
                child_template_id,
                draw,
                child_template=child_template,
                history_changes=history_changes,
                user_id=user.id,
                reference_id=order.id,
                location_id=location_id,
                lot_id=lot_id,
            )
            consumed_per_child[child_template_id].extend(records)
            # And off the cost ledger: the draw above does not touch valuation,
            # and without this the run would raise a layer for what it made and
            # lower none for what it ate, counting the same stock twice.
            consumed_qty = sum((rec.consumed_qty for rec in records), Decimal('0'))
            cost = await core_api.valuation.record_delivery_async(
                db,
                organization_id,
                child_template_id,
                consumed_qty,
                reason=ItemAction.USED.value,
            )
            outcome.cost += cost or Decimal('0')
            if cost is not None:
                cost_sums[child_template_id] = (
                    cost_sums.get(child_template_id, Decimal('0')) + cost
                )
                qty_sums[child_template_id] = (
                    qty_sums.get(child_template_id, Decimal('0')) + consumed_qty
                )
    # Rounded per unit, for the line snapshots only; the total stays exact.
    outcome.unit_costs = {
        child_id: quantise(cost_sums[child_id] / qty_sums[child_id], PRICE_SCALE)
        for child_id in cost_sums
        if qty_sums.get(child_id)
    }
    return outcome


async def _receive_output(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    actual_qty: Decimal,
    unit_cost: Decimal,
    user: UserContextDTO,
    *,
    run_day: date,
    best_before: date | None,
    lot_name: str | None = None,
    cost_comes_at_the_finish: bool = False,
    a_zero_cost_is_stated: bool = False,
) -> tuple[UUID, UUID | None]:
    """Put the produced goods on the shelf (output = actual), in their batch.

    *lot_name* names a portion's batch; without it the run's own applies.
    *run_day* is the day the goods came out. Returns the record the goods were
    put on and the cost layer they opened.

    *cost_comes_at_the_finish* is for a portion: when nothing it was made of
    carried a price, its layer is posted as not yet known instead of at the rate
    of the product's older stock, and the finish states it.
    *a_zero_cost_is_stated* is for goods known to cost nothing: every consumed
    ingredient carried a price, or the run's portions already carry all of its
    cost. The layer is then posted at a stated zero; "nobody named a price" would
    make Core answer with the rate of the older stock.
    """
    await _refuse_a_held_back_output(
        db, organization_id, order.output_storage_location_id
    )
    template = await core_api.product_templates.get_async(
        db, organization_id, order.output_template_id
    )
    await _refuse_a_unit_cost_a_record_cannot_keep_async(
        db, organization_id, order, unit_cost
    )
    # The record's purchase price is what the run cost, in the organization's
    # own money, kept where a person looks for it; the layer posted below is
    # what the stock is worth. A zero leaves the record silent, and the layer
    # says whether it means free or unknown (*a_zero_cost_is_stated*).
    #
    # The output's shelf is locked before its record is opened. The run already
    # holds the card (``_consume_ingredients``).
    await core_api.stock.lock_async(
        db,
        organization_id,
        keys=[(order.output_template_id, order.output_storage_location_id)],
    )
    # Filed in the category the product's records carry, as a receipt does. A
    # product with no records yet stays unfiled.
    inherited_category_id = await core_api.items.inherited_category_async(
        db, organization_id, template_id=order.output_template_id
    )
    # Two runs naming the same batch fill one batch, as two receipts do, and a
    # batch that already exists keeps the dates it was opened with. A name nobody
    # gave is made up under the card's lock, so every run's output is a batch a
    # recall can follow.
    #
    # The run's own batch is the first one its output went into: a run filled in
    # portions under names of their own never carries a made-up one that no batch
    # answers to.
    batch_name = lot_name or order.output_lot_name
    if not batch_name:
        batch_name = await output_batch.next_batch_name(
            db, organization_id, order.output_template_id, run_day
        )
    output_lot_id = await core_api.stock.get_or_create_lot_async(
        db,
        organization_id,
        order.output_template_id,
        batch_name,
        production_date=run_day,
        expiry_date=best_before,
    )
    if order.output_lot_id is None:
        order.output_lot_id = output_lot_id
        order.output_lot_name = batch_name
    produced_item = await core_api.items.create_async(
        db,
        organization_id,
        ItemCreateDTO(
            name=template.name if template else 'Production output',
            template_id=order.output_template_id,
            category_id=inherited_category_id,
            location_id=order.output_storage_location_id,
            quantity=actual_qty,
            uom_id=template.uom_id if template else None,
            description=template.description if template else None,
            purchase_price=unit_cost if unit_cost > 0 else None,
            lot_id=output_lot_id,
            # As a receipt writes it: FEFO, the expiry views and To do read it.
            expiry_date=best_before,
        ),
        user=user,
        # Says a run made the record: a report of what was bought leaves it out.
        history_changes={
            'reason': 'production_run',
            'production_order_id': str(order.id),
            'production_order_number': order.number or str(order.id),
        },
        post_the_change=False,
    )
    if order.produced_item_id is None:
        order.produced_item_id = produced_item.id
    await core_api.stock.post_movement_async(
        db,
        organization_id,
        order.output_template_id,
        actual_qty,
        to_location_id=order.output_storage_location_id,
        lot_id=output_lot_id,
        reference_type='maker_production',
        reference_id=order.id,
        created_by=user.id,
    )

    # Posted even when the inputs carry no price: goods on the shelf without a
    # layer would break the equality between the shelf and the sum of the layers.
    # ``unit_cost=None`` tells Core that nobody named a price, and it answers
    # with the organization's own rate or a layer marked ``unknown``.
    layer_id = await core_api.valuation.record_receipt_async(
        db,
        organization_id=organization_id,
        product_template_id=order.output_template_id,
        quantity=actual_qty,
        unit_cost=unit_cost if unit_cost > 0 or a_zero_cost_is_stated else None,
        unpriced_stays_unknown=cost_comes_at_the_finish,
        internal=True,
        item_id=produced_item.id,
    )
    return produced_item.id, layer_id


async def _estimated_material_at_completion(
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


def _write_order_lines(
    db: AsyncSession,
    order: ProductionOrder,
    flat: list[tuple[UUID, Decimal, str]],
    consumption: Consumption,
    estimates: list[tuple[Decimal | None, Decimal]] | None = None,
) -> list[ProductionOrderLine]:
    """One line per ingredient, at what that ingredient actually cost.

    The snapshot is the real cost of the layers the run consumed, the figure the
    order total is built from, so the lines add up to it.
    """
    lines: list[ProductionOrderLine] = []
    for index, (child_template_id, child_qty, unit) in enumerate(flat):
        rate = consumption.unit_costs.get(child_template_id)
        records = consumption.records.get(child_template_id, [])
        dominant_loc = (
            max(records, key=lambda r: r.consumed_qty).storage_location_id
            if records
            else None
        )
        estimated_rate, estimated_qty = (
            estimates[index] if estimates is not None else (None, None)
        )
        line = ProductionOrderLine(
            production_order_id=order.id,
            child_template_id=child_template_id,
            consumed_qty=child_qty,
            unit=unit,
            source_storage_location_id=dominant_loc,
            unit_cost_snapshot=rate,
            cost_source='fifo' if rate is not None else 'none',
            shortfall_qty=consumption.shortfalls.get(index),
            estimated_qty=estimated_qty,
            estimated_unit_cost_snapshot=estimated_rate,
        )
        db.add(line)
        lines.append(line)
    return lines


@dataclass
class _Taken:
    """What beginning a run took: the flat plan, its consumption and estimate."""

    flat: list[tuple[UUID, Decimal, str]]
    consumption: Consumption
    estimated_material_cost: Decimal
    lines: list[ProductionOrderLine]


async def _take_for_run(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    user: UserContextDTO,
    *,
    record_shortfall: bool,
    ingredient_lots: list[IngredientLotChoice] | None = None,
    used: UsedAtClosing | None = None,
) -> _Taken:
    """Take a run's ingredients off the records and write its lines.

    The one place a run's consumption is decided, whether it is completed in one
    step or started now and finished later. The standard beside each line is the
    plan the run was opened at, whatever quantity came out.

    The availability check, the draw and the stock-first split all read one
    resolved scope, so a run is judged on the stock it may actually take:
    PER_LOCATION its own output shelf, GLOBAL the whole organization. The same
    pool answers how much of an intermediate the shelf covers, so the plan the
    check judged is the plan the draw takes.
    """
    from .availability_service import resolve_check_location

    check_location_id = await resolve_check_location(
        db,
        organization_id,
        context_location_id=order.output_storage_location_id,
    )
    pool = StockPool(db, organization_id, check_location_id)
    if order.ingredient_inputs:
        flat, standards = await ingredient_run.consumption(
            db, organization_id, order, order.planned_qty, pool
        )
    else:
        flat = await _explode_planned_consumption(db, organization_id, order, pool)
        # The formula's standard for the run as it was planned.
        standards = [qty for _child, qty, _unit in flat]
    found: list[used_ingredients.Difference] = []
    if used is not None and used.used:
        found = await used_ingredients.differences(
            db,
            organization_id,
            ingredient_batches.needs_per_ingredient(flat),
            used_ingredients.stated(used.used),
        )
        await used_ingredients.ask_the_rule(
            db,
            organization_id,
            used_ingredients.rule_of(
                await _recipe_for_order(db, organization_id, order)
            ),
            found,
            confirmed=used.confirm_difference,
        )
        flat, standards = await used_ingredients.apply(
            db, organization_id, flat, standards, found
        )
    standards = [quantise(qty, 4) for qty in standards]
    # The estimate is read before anything leaves the shelf, or the draw would
    # change the layers its rates come from.
    estimated_material_cost, line_estimates = await _estimated_material_at_completion(
        db, organization_id, flat, standards
    )
    await _assert_stock_is_available(
        db,
        organization_id,
        order,
        check_location_id,
        record_shortfall=record_shortfall,
        used={each.template_id: each.used for each in found},
    )
    chosen = await ingredient_batches.resolve_choices(
        db,
        organization_id,
        flat,
        ingredient_lots or [],
        check_location_id,
        record_shortfall=record_shortfall,
    )

    # Consume first, then cost: what the ledger gives up is known only once the
    # layers are drained, and it is not the average of the layers standing
    # beforehand. An ingredient the ledger cannot price contributes nothing.
    consumption = await _consume_ingredients(
        db,
        organization_id,
        order,
        flat,
        user,
        location_id=check_location_id,
        record_shortfall=record_shortfall,
        chosen=chosen,
    )
    lines = _write_order_lines(db, order, flat, consumption, line_estimates)
    await ingredient_run.restate(
        db,
        organization_id,
        order,
        await _recipe_for_order(db, organization_id, order),
        {each.template_id: (each.taken, each.used) for each in found},
    )
    return _Taken(flat, consumption, estimated_material_cost, lines)


async def _run_day(db: AsyncSession, organization_id: UUID, day: date | None) -> date:
    """The day a step of a run is booked on, and the period guard's verdict.

    The day named, else the organization's today, not the server's. Asked first,
    so a closed month refuses before any work is done.
    """
    run_day = day or await core_api.organizations.today_async(db, organization_id)
    await core_api.periods.check_not_closed_async(db, organization_id, run_day)
    return run_day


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
    order = await _lock_order(db, organization_id, order_id)
    run_day = await _run_day(db, organization_id, made_on)
    actual_qty = await _resolve_actual_qty(db, organization_id, order, actual_qty)
    output_best_before = await output_batch.best_before_for_run(
        db, organization_id, order.output_template_id, run_day, best_before
    )
    overproduced, scrap_qty = _against_the_plan(order, actual_qty)

    taken = await _take_for_run(
        db,
        organization_id,
        order,
        user,
        record_shortfall=record_shortfall,
        ingredient_lots=ingredient_lots,
        used=used,
    )
    total_material_cost = material_cost_of_lines(taken.lines)
    total_fixed_cost, total_labour_cost, recipe = await _batch_overheads_and_recipe(
        db, organization_id, order
    )
    total_fixed_cost = quantise(total_fixed_cost)
    total_labour_cost = quantise(total_labour_cost)

    total_cost = total_material_cost + total_fixed_cost + total_labour_cost
    order.estimated_total_cost = quantise(
        taken.estimated_material_cost + total_fixed_cost + total_labour_cost, 2
    )
    # Dividing the rounded total keeps the output layer's value equal to the
    # batch's own total, so a stock report cannot state a grosz less.
    unit_cost = (
        total_cost / actual_qty if actual_qty > 0 and total_cost > 0 else Decimal('0')
    )
    await _refuse_a_unit_cost_a_record_cannot_keep_async(
        db, organization_id, order, unit_cost
    )
    uncosted = any(
        child_template_id not in taken.consumption.unit_costs
        for child_template_id, qty, _unit in taken.flat
        if qty > 0
    )
    _snapshot_financial_result(order, recipe, unit_cost, uncosted=uncosted)

    _produced_id, output_layer_id = await _receive_output(
        db,
        organization_id,
        order,
        actual_qty,
        unit_cost,
        user,
        run_day=run_day,
        best_before=output_best_before,
        lot_name=lot_name,
        a_zero_cost_is_stated=not uncosted,
    )
    # Kept so undoing the run takes its output off at what the run put in, not
    # at the product's oldest layer.
    order.output_layer_id = output_layer_id

    order.status = 'COMPLETED'
    order.total_cost = total_cost
    order.actual_qty = actual_qty
    order.overproduced = overproduced
    order.scrap_qty = scrap_qty
    await processing_loss.record_closing_weights(db, organization_id, order, recipe)
    order.completed_at = datetime.now(tz=UTC)
    order.completed_by = user.id
    # The day the run was made, not the UTC date of ``completed_at``. The
    # planned day stays in ``planned_for`` when it differs.
    if order.production_date != run_day:
        order.planned_for = order.production_date
    order.production_date = run_day
    await _journal_closed(
        db, organization_id, order, user, 'DRAFT', actual_qty, total_cost
    )
    await db.flush()
    await batch_events.finished(db, order, taken.lines)
    logger.info(
        'Production order %s completed (output=%s, planned=%s, actual=%s, cost=%s)',
        order.id,
        order.output_template_id,
        order.planned_qty,
        actual_qty,
        total_cost,
    )
    return order


async def _journal_closed(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    user: UserContextDTO,
    old_status: str,
    actual_qty: Decimal,
    total_cost: Decimal,
) -> None:
    """Journal the run itself; the QUANTITY_CHANGE rows the item bridge writes
    are its consequences and do not say why the stock moved."""
    output = await core_api.product_templates.get_async(
        db, organization_id, order.output_template_id
    )
    org = await core_api.organizations.get_async(db, organization_id)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.MAKER_PRODUCTION_ORDER,
        target_id=order.id,
        snapshot={
            'name': order.number,
            'old_status': old_status,
            'new_status': 'COMPLETED',
            'output': output.name if output else None,
            'quantity': _stored_qty(actual_qty),
            **await _quantity_unit(db, organization_id, output),
            'total_cost': quantise(total_cost, 2),
            'currency': org.currency if org else None,
        },
    )


async def start_production(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    user: UserContextDTO,
    *,
    started_on: date | None = None,
    ingredient_lots: list[IngredientLotChoice] | None = None,
) -> ProductionOrder:
    """Begin a run that will be finished later: take the ingredients now.

    The ingredients leave the records at once, by the same draw, lines and
    stock-first split as a completion, and what they cost is kept as work in
    progress. The formula's process steps are copied onto the run, to be ticked
    off. The output comes later, in portions or all at once
    (:func:`record_portion`, :func:`finish_production`).

    ``ingredient_lots`` are the batches the person chose; the run takes exactly
    those.
    """
    order = await _lock_order(
        db,
        organization_id,
        order_id,
        refusal='production_start_not_draft',
    )
    day = await _run_day(db, organization_id, started_on)
    taken = await _take_for_run(
        db,
        organization_id,
        order,
        user,
        record_shortfall=False,
        ingredient_lots=ingredient_lots,
    )
    recipe = await _recipe_for_order(db, organization_id, order)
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


async def list_portions(
    db: AsyncSession, organization_id: UUID, order_id: UUID
) -> list[ProductionPortion]:
    """The portions of a run, in the order they came out."""
    return list(
        (
            await db.scalars(
                select(ProductionPortion)
                .where(
                    ProductionPortion.organization_id == organization_id,
                    ProductionPortion.production_order_id == order_id,
                )
                .order_by(ProductionPortion.made_on, ProductionPortion.created_at)
            )
        ).all()
    )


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
    order = await _lock_order(
        db,
        organization_id,
        order_id,
        expected='IN_PROGRESS',
        refusal='production_run_not_in_progress',
    )
    day = await _run_day(db, organization_id, made_on)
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
            planned=await _stated_with_unit(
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
    item_id, layer_id = await _receive_output(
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


async def _place_the_rest_of_the_cost(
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


async def _take_what_was_used(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    user: UserContextDTO,
    used: UsedAtClosing,
) -> None:
    """Bring what a started run took to what its ingredients really used.

    An ingredient used beyond what the start took is taken off the records now,
    from the scope the start drew on; one used less goes back to the records it
    came from, the latest draw first, at what it cost the run. The ingredient
    keeps its lines and their standards, at the shares of what it really used,
    and the run's material cost follows.
    """
    from .availability_service import resolve_check_location, shortages_in_stock_units
    from .exceptions import InsufficientStockError

    lines = await list_lines(db, organization_id, order.id)
    taken = ingredient_batches.needs_per_ingredient(
        [(line.child_template_id, line.consumed_qty, line.unit) for line in lines]
    )
    found = await used_ingredients.differences(
        db, organization_id, taken, used_ingredients.stated(used.used)
    )
    await used_ingredients.ask_the_rule(
        db,
        organization_id,
        used_ingredients.rule_of(await _recipe_for_order(db, organization_id, order)),
        found,
        confirmed=used.confirm_difference,
    )
    if not found:
        return
    scope = await resolve_check_location(
        db, organization_id, context_location_id=order.output_storage_location_id
    )
    shortages = await shortages_in_stock_units(
        db,
        organization_id,
        {
            each.template_id: each.used - each.taken
            for each in found
            if each.used > each.taken
        },
        location_id=scope,
    )
    if shortages:
        raise InsufficientStockError(shortages)
    await core_api.stock.lock_async(
        db,
        organization_id,
        keys=sorted(
            {(each.template_id, None) for each in found}
            | {(order.output_template_id, None)}
        ),
    )
    changes: dict[UUID, _Change] = {}
    for each in found:
        child_lines = [
            line for line in lines if line.child_template_id == each.template_id
        ]
        change = await _draw_or_give_back(
            db, organization_id, order, user, each, child_lines[0].unit, scope
        )
        changes[each.template_id] = change
        order.material_cost = quantise(
            (order.material_cost or Decimal('0')) + change.value, 2
        )
    await _lines_at_what_was_used(db, organization_id, lines, found, changes)
    await ingredient_run.restate(
        db,
        organization_id,
        order,
        await _recipe_for_order(db, organization_id, order),
        {each.template_id: (each.taken, each.used) for each in found},
    )
    await db.flush()


@dataclass(frozen=True)
class _Change:
    """What a correction moved: the value it added (negative: gave back) and
    whether that value is known."""

    value: Decimal
    priced: bool


async def _draw_or_give_back(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    user: UserContextDTO,
    difference: used_ingredients.Difference,
    unit: str,
    scope: UUID | None,
) -> _Change:
    """Take the extra an ingredient used off the records, or return what it did not."""
    if difference.used > difference.taken:
        drawn = await _consume_ingredients(
            db,
            organization_id,
            order,
            [(difference.template_id, difference.used - difference.taken, unit)],
            user,
            location_id=scope,
        )
        return _Change(drawn.cost, difference.template_id in drawn.unit_costs)
    returned = await production_reversal.give_back(
        db,
        organization_id,
        order,
        user,
        difference.template_id,
        difference.taken - difference.used,
    )
    return _Change(-returned, True)


async def _lines_at_what_was_used(
    db: AsyncSession,
    organization_id: UUID,
    lines: list[ProductionOrderLine],
    found: list[used_ingredients.Difference],
    changes: dict[UUID, _Change],
) -> None:
    """The ingredient's lines at what it used, split as they were taken.

    Each line keeps its place, its standard and its shelf. Every line of one
    ingredient carries the same rate: the old lines' value plus what the
    correction moved, over what it used. An ingredient any part of which nobody
    priced stays unpriced.
    """
    flat = [(line.child_template_id, line.consumed_qty, line.unit) for line in lines]
    standards = [
        line.estimated_qty if line.estimated_qty is not None else Decimal('0')
        for line in lines
    ]
    adjusted, _ = await used_ingredients.apply(
        db, organization_id, flat, standards, found
    )
    rates: dict[UUID, Decimal | None] = {}
    for each in found:
        child_lines = [
            line for line in lines if line.child_template_id == each.template_id
        ]
        change = changes[each.template_id]
        value = (
            sum(
                (
                    (line.unit_cost_snapshot or Decimal('0')) * line.consumed_qty
                    for line in child_lines
                ),
                Decimal('0'),
            )
            + change.value
        )
        rate: Decimal | None = None
        if change.priced and all(
            line.unit_cost_snapshot is not None
            for line in child_lines
            if line.consumed_qty > 0
        ):
            rate = (
                quantise(value / each.used, PRICE_SCALE)
                if each.used > 0
                else child_lines[0].unit_cost_snapshot
            )
        rates[each.template_id] = rate
    for line, (_child, qty, _unit) in zip(lines, adjusted, strict=True):
        if line.child_template_id not in rates:
            continue
        rate = rates[line.child_template_id]
        line.consumed_qty = qty
        line.unit_cost_snapshot = rate
        line.cost_source = 'fifo' if rate is not None else 'none'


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
    (:func:`_take_what_was_used`).
    """
    order = await _lock_order(
        db,
        organization_id,
        order_id,
        expected='IN_PROGRESS',
        refusal='production_run_not_in_progress',
    )
    day = await _run_day(db, organization_id, finished_on)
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
            made=await _stated_with_unit(db, organization_id, order, made),
        )
    await _refuse_overproduction(db, organization_id, order, total_actual)
    if used is not None and used.used:
        await _take_what_was_used(db, organization_id, order, user, used)

    lines = await list_lines(db, organization_id, order.id)
    material_cost = material_cost_of_lines(lines)
    fixed_cost, labour_cost, recipe = await _batch_overheads_and_recipe(
        db, organization_id, order
    )
    fixed_cost = quantise(fixed_cost)
    labour_cost = quantise(labour_cost)
    total_cost = material_cost + fixed_cost + labour_cost
    # The estimate keeps the size the run was planned at, whatever came out.
    estimated_material = Decimal('0')
    for line in lines:
        if (
            line.estimated_qty is not None
            and line.estimated_unit_cost_snapshot is not None
        ):
            estimated_material += quantise(
                line.estimated_unit_cost_snapshot * line.estimated_qty
            )
    order.estimated_total_cost = quantise(
        estimated_material + fixed_cost + labour_cost, 2
    )
    unit_cost = total_cost / total_actual if total_actual > 0 else Decimal('0')
    await _refuse_a_unit_cost_a_record_cannot_keep_async(
        db, organization_id, order, unit_cost
    )
    uncosted = any(
        line.unit_cost_snapshot is None for line in lines if line.consumed_qty > 0
    )
    _snapshot_financial_result(order, recipe, unit_cost, uncosted=uncosted)

    closing_qty = total_actual - made
    booked = sum(
        (portion.qty * (portion.unit_cost or Decimal('0')) for portion in portions),
        Decimal('0'),
    )
    rest = total_cost - booked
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
            await _place_the_rest_of_the_cost(
                db, organization_id, portions, rest, user
            ),
            2,
        )
    if closing_qty > 0:
        closing_unit_cost = max(Decimal('0'), rest / closing_qty)
        item_id, layer_id = await _receive_output(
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
            a_zero_cost_is_stated=total_cost > 0 or booked > 0 or not uncosted,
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

    order.status = 'COMPLETED'
    order.total_cost = total_cost
    order.actual_qty = total_actual
    order.overproduced, order.scrap_qty = _against_the_plan(order, total_actual)
    await processing_loss.record_closing_weights(db, organization_id, order, recipe)
    order.completed_at = datetime.now(tz=UTC)
    order.completed_by = user.id
    # The plan's day stays on the run when it was finished on another.
    if order.production_date != day:
        order.planned_for = order.production_date
    order.production_date = day
    await _journal_closed(
        db, organization_id, order, user, 'IN_PROGRESS', total_actual, total_cost
    )
    await db.flush()
    await batch_events.finished(db, order, lines)
    return order


async def tick_step(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    index: int,
    done_on: date | None,
    user: UserContextDTO,
) -> ProductionOrder:
    """Mark one process step of an in-progress run done on a day, or undone.

    *done_on* ``None`` clears the tick.
    """
    order = await _lock_order(
        db,
        organization_id,
        order_id,
        expected='IN_PROGRESS',
        refusal='production_run_not_in_progress',
    )
    steps = [dict(step) for step in (order.steps or [])]
    if not 0 <= index < len(steps):
        raise ServiceRejectionError('production_step_not_found')
    steps[index]['done_on'] = done_on.isoformat() if done_on else None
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
            'step': steps[index].get('text'),
            'done_on': steps[index]['done_on'],
        },
    )
    await db.flush()
    return order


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


async def preview_production(
    db: AsyncSession,
    organization_id: UUID,
    data: ProductionPreviewRequest,
) -> ProductionPreviewResponse:
    """What a run would take, what is short and what it would cost; read-only.

    Shortages and overheads are read as completion reads them, so the figure the
    person saves on is the figure the run records.
    """
    from . import cost_breakdown
    from .availability_service import compute_availability, resolve_check_location

    planned_qty, formula, batched_qty = data.planned_qty, None, None
    used = used_ingredients.stated(data.used) if data.used else None
    if planned_qty is not None:
        await _refuse_a_part_of_a_piece(
            db, organization_id, data.output_template_id, planned_qty
        )
    if data.from_ingredients is not None:
        recipe = await recipe_of(
            db, organization_id, data.output_template_id, data.recipe_id
        )
        plan = await _plan_of(db, organization_id, data, recipe)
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
    weight.
    """
    recipe = await recipe_of(
        db, organization_id, data.output_template_id, data.recipe_id
    )
    result = await ingredient_run.estimate(
        db,
        organization_id,
        recipe,
        data.method or cast(EstimateMethod, recipe.estimate_method or 'WEIGHT'),
        data.ingredients,
    )
    return result.read


async def create_shortage_purchase_order(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    user: UserContextDTO,
) -> ShortagePurchaseOrderResponse:
    """Order what one batch of a formula's ingredients the records lack.

    A draft purchase order with one line per ingredient short by completion's own
    verdict, for what is missing rounded up to the ingredient's stock unit step.
    The price is the one typed on the product, or left for the buyer to fill in.

    What an open order already expects is not bought again, or a second click
    would raise an identical order: ordering moves no stock. When open orders
    cover everything, no draft is created and the response counts those
    ingredients.
    """
    from app.core.contracts import PurchaseOrderCreateInput, PurchaseOrderLineInput
    from app.modules.purchase_orders.purchase_orders_api import purchase_orders_api

    from .availability_service import (
        _get_available_stock_batch,
        compute_shortage_list,
        resolve_check_location,
    )
    from .ingredient_prices import order_line_price, typed_rates_async

    recipe = await bom_service.resolve_recipe(db, organization_id, recipe_id)
    check_location_id = await resolve_check_location(
        db, organization_id, context_location_id=None
    )
    shortages = await compute_shortage_list(
        db,
        organization_id,
        recipe.id,
        recipe.batch_yield_qty,
        location_id=check_location_id,
    )
    short_ids = [
        item.child_template_id
        for item in shortages
        if item.shortage is not None and item.shortage > 0
    ]
    if not short_ids:
        return ShortagePurchaseOrderResponse()

    needs: dict[UUID, Decimal] = {}
    for child_id, child_qty, _unit in await bom_service.explode_in_stock_units(
        db,
        organization_id,
        recipe.output_template_id,
        recipe.batch_yield_qty,
        recipe_id=recipe.id,
        pool=StockPool(db, organization_id, check_location_id),
        whole=True,
    ):
        needs[child_id] = needs.get(child_id, Decimal('0')) + child_qty
    stocks = await _get_available_stock_batch(
        db, organization_id, short_ids, location_id=check_location_id
    )
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, short_ids
    )
    uoms = {
        uom.id: uom
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    typed_prices = await typed_rates_async(db, organization_id, short_ids)
    on_order = await purchase_orders_api.outstanding_ordered_quantities_async(
        db, organization_id, short_ids
    )

    lines: list[PurchaseOrderLineInput] = []
    already_ordered = 0
    for child_id in short_ids:
        missing = needs.get(child_id, Decimal('0')) - stocks.get(child_id, Decimal('0'))
        template = templates.get(child_id)
        if missing <= 0 or template is None:
            continue
        remaining = missing - on_order.get(child_id, Decimal('0'))
        if remaining <= 0:
            already_ordered += 1
            continue
        lines.append(
            PurchaseOrderLineInput(
                product_template_id=child_id,
                name=template.name,
                quantity_ordered=core_api.uoms.round_up(
                    remaining,
                    uoms.get(template.uom_id) if template.uom_id is not None else None,
                ),
                uom_id=template.uom_id,
                unit_price=order_line_price(typed_prices.get(child_id)),
            )
        )
    if not lines:
        return ShortagePurchaseOrderResponse(already_ordered_count=already_ordered)

    order = await purchase_orders_api.create_purchase_order_async(
        db,
        organization_id,
        PurchaseOrderCreateInput(lines=lines),
        user.id,
    )
    return ShortagePurchaseOrderResponse(
        purchase_order_id=order.id,
        number=order.number,
        added_count=len(lines),
        already_ordered_count=already_ordered,
    )


async def add_shortages_to_shopping_list(
    db: AsyncSession,
    organization_id: UUID,
    data: ProductionOrderCreate,
    user: UserContextDTO,
    lang: Language,
) -> ShortageShoppingListResponse:
    """Put what a planned run lacks on the shopping list being filled.

    Short by the verdict completion refuses with, for as much as is missing in
    each ingredient's stock unit. An ingredient already on the list is topped up
    to what the run needs, never lowered. One whose measure cannot be compared
    with its stock has no quantity to buy and is left out.
    """
    from .availability_service import (
        _get_available_stock_batch,
        compute_shortage_list,
        resolve_check_location,
    )

    recipe = await recipe_of(
        db, organization_id, data.output_template_id, data.recipe_id
    )
    check_location_id = await resolve_check_location(
        db, organization_id, context_location_id=data.output_location_id
    )
    plan = await _plan_of(db, organization_id, data, recipe)
    shortages = await compute_shortage_list(
        db,
        organization_id,
        recipe.id,
        plan.planned_qty,
        location_id=check_location_id,
        formula=plan.formula,
    )
    short_ids = [
        item.child_template_id
        for item in shortages
        if item.shortage is not None and item.shortage > 0
    ]
    if not short_ids:
        return ShortageShoppingListResponse()

    needs: dict[UUID, Decimal] = {}
    for child_id, child_qty, _unit in await bom_service.explode_in_stock_units(
        db,
        organization_id,
        data.output_template_id,
        plan.planned_qty,
        recipe_id=recipe.id,
        pool=StockPool(db, organization_id, check_location_id),
        formula=plan.formula,
        whole=True,
    ):
        needs[child_id] = needs.get(child_id, Decimal('0')) + child_qty
    stocks = await _get_available_stock_batch(
        db, organization_id, short_ids, location_id=check_location_id
    )
    return await put_missing_on_shopping_list(
        db,
        organization_id,
        user,
        lang,
        [
            (
                child_id,
                needs.get(child_id, Decimal('0')) - stocks.get(child_id, Decimal('0')),
            )
            for child_id in short_ids
        ],
    )


async def put_missing_on_shopping_list(
    db: AsyncSession,
    organization_id: UUID,
    user: UserContextDTO,
    lang: Language,
    missing_by_template: list[tuple[UUID, Decimal]],
) -> ShortageShoppingListResponse:
    """Write what is missing, per ingredient in its stock unit, on the list being filled.

    Every shortage reaches the shopping list through here. An ingredient already
    on that list is topped up to what is missing, never lowered.
    """
    from app.modules.shopping_lists.shopping_lists_api import shopping_lists_api

    wanted = [(tid, qty) for tid, qty in missing_by_template if qty > 0]
    if not wanted:
        return ShortageShoppingListResponse()
    short_ids = [tid for tid, _qty in wanted]
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, short_ids
    )
    uoms = {
        uom.id: uom
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    shopping_list = await shopping_lists_api.active_list_async(
        db, organization_id, user.id, lang
    )
    lines_by_template: dict[UUID, list[ShoppingListItemDTO]] = {}
    for line in await shopping_lists_api.get_list_items_async(
        db, shopping_list.id, organization_id
    ):
        if line.template_id is not None:
            lines_by_template.setdefault(line.template_id, []).append(line)
    to_buy: list[ShoppingListItemCreateDTO] = []
    topped_up = 0
    for child_id, missing in wanted:
        template = templates.get(child_id)
        if template is None:
            continue
        need = ShoppingListItemCreateDTO(
            name=template.name,
            # Up, not to the nearest: a gram less than the run needs leaves it
            # short, and part of a piece is a piece.
            quantity=core_api.uoms.round_up(
                missing,
                uoms.get(template.uom_id) if template.uom_id is not None else None,
            ),
            uom_id=template.uom_id,
            template_id=child_id,
            source='production',
        )
        lines = lines_by_template.get(child_id)
        if not lines:
            to_buy.append(need)
        # What the list already asks for is the sum of the product's lines,
        # bought ones included, in the stock unit. Only the shortfall is added.
        elif (
            await shopping_lists_api.top_up_async(
                db, shopping_list.id, need, lines, organization_id
            )
            is not None
        ):
            topped_up += 1
    added = (
        await shopping_lists_api.add_items_async(
            db, shopping_list.id, to_buy, organization_id
        )
        if to_buy
        else []
    )
    return ShortageShoppingListResponse(
        shopping_list_id=shopping_list.id,
        list_name=shopping_list.name,
        added_count=len(added),
        raised_count=topped_up,
    )


async def cancel_order(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    user: UserContextDTO,
    *,
    reason: str | None = None,
) -> ProductionOrder:
    """Cancel a DRAFT order or one that is in progress. COMPLETED orders are immutable.

    Cancelling a run in progress puts its ingredients back on the records and in
    the batches they came from
    (:func:`production_reversal.put_ingredients_back`). A run that has already put
    portions on the shelf is refused: what it made would have to be taken off
    first.

    ``reason`` is mirrored to the audit log, so it survives the order row.
    """
    order = await get_order(db, organization_id, order_id)
    if order is None:
        raise EntityNotFoundError(
            'production_order', f'Production order {order_id} not found'
        )
    # The row lock a completion takes, so a cancel arriving mid-completion waits
    # and sees the run past its draft.
    await db.refresh(order, with_for_update=True)
    if order.status not in ('DRAFT', 'IN_PROGRESS'):
        raise RunStatusRejectionError(
            'production_cancel_not_draft', status=order.status
        )
    old_status = order.status
    if old_status == 'IN_PROGRESS':
        from . import production_reversal

        if await list_portions(db, organization_id, order.id):
            raise ServiceRejectionError('production_cancel_has_portions')
        await production_reversal.put_ingredients_back(db, organization_id, order, user)
    order.status = 'CANCELLED'
    order.completed_at = datetime.now(tz=UTC)
    order.completed_by = user.id
    order.cancel_reason = reason
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.MAKER_PRODUCTION_ORDER,
        target_id=order.id,
        snapshot={
            'name': order.number,
            'old_status': old_status,
            'new_status': 'CANCELLED',
        },
        reason=reason,
    )
    await db.flush()
    await batch_events.cancelled(db, order)
    return order


async def update_order(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    data: ProductionOrderUpdate,
    user: UserContextDTO,
) -> ProductionOrder:
    """Update editable fields of an order.

    ``planned_qty`` and ``production_date`` change a DRAFT only. ``notes`` stay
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
        data.planned_qty is not None or 'production_date' in data.model_fields_set
    )
    if order.status != 'DRAFT' and moves_the_plan:
        raise RunStatusRejectionError(
            'production_update_not_draft', status=order.status
        )
    before = _plan_shape(order)
    planned_qty_changed = (
        data.planned_qty is not None and order.planned_qty != data.planned_qty
    )
    if planned_qty_changed and order.batches_put_in is not None:
        raise ServiceRejectionError('production_planned_from_ingredients')
    if planned_qty_changed:
        assert data.planned_qty is not None  # what a changed quantity means
        await _refuse_a_part_of_a_piece(
            db, organization_id, order.output_template_id, data.planned_qty
        )
    if data.planned_qty is not None:
        order.planned_qty = data.planned_qty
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
    if planned_qty_changed and order.recipe_id is not None:
        from .availability_service import compute_shortage_list, resolve_check_location

        check_location_id = await resolve_check_location(
            db,
            organization_id,
            context_location_id=order.output_storage_location_id,
        )
        shortages = await compute_shortage_list(
            db,
            organization_id,
            order.recipe_id,
            order.planned_qty,
            location_id=check_location_id,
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
            unit = await _quantity_unit(db, organization_id, output)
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
        from .availability_service import compute_shortage_list, resolve_check_location

        check_location_id = await resolve_check_location(
            db,
            organization_id,
            context_location_id=source.output_storage_location_id,
        )
        shortages = await compute_shortage_list(
            db,
            organization_id,
            source.recipe_id,
            source.planned_qty,
            location_id=check_location_id,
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
    await _journal_opened(db, dup, user, copied_from=source.number)
    return dup
