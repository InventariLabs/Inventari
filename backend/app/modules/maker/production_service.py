"""Production order service — consumes ingredients, produces output, audits.

Atomic transaction pattern (canonical receipt, derived from
``warehouse/_stock_executor_receipt.py:159-201``):
  1. Resolve multi-level BOM to a flat list of (child, qty, unit).
  2. Consume, then compute total input cost from what the layers gave up.
  3. Cross-location consume: ingredients may be in different locations.
     ``stock_consumption.consume_across_locations`` honours per-template
     FIFO/FEFO and hard-fails on deficit (no partial consume on rollback).
  4. Create the output Item (1 per order = a single production batch).
  5. Post the output's movement at the output location.
  6. Record the valuation receipt for the output (unit_cost = cost / qty).
  7. Persist a ``ProductionOrderLine`` snapshot per consumed ingredient.
  8. Stamp the order COMPLETED.

Hard-fail contract preserved throughout: the Core API never commits, so
any raise rolls back the entire production.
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

    The line's quantity is the four places the column keeps and its rate the
    six the layers keep; the product is rounded once, where the reader adds
    it. ``None`` is a draw nobody priced, not a zero.
    """
    if unit_cost is None:
        return None
    return quantise(quantise(consumed_qty, 4) * unit_cost)


def material_cost_of_lines(lines: list[ProductionOrderLine]) -> Decimal:
    """What a run's ingredient lines add up to, each line charged in grosze.

    The record lists those lines under their total, so the total is their
    sum: a batch whose parts read 40.23 cannot state 40.22 above them, and a
    line at 0.00699 a gram stays 6.99 rather than a rounded 7.00.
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

    Returns ``(items, total)`` so the router can build a paginated envelope.
    ``sort`` is one of: newest, oldest, cost_desc. Date range applies to
    ``created_at``: whole days on the organization's clock, inclusive on both
    ends. ``planned_from`` / ``planned_to`` bound the planned
    ``production_date`` instead, so a run with no planned day is in no such
    period.
    """
    base_where = [ProductionOrder.organization_id == organization_id]
    if output_template_id is not None:
        base_where.append(ProductionOrder.output_template_id == output_template_id)
    if status is not None:
        base_where.append(ProductionOrder.status == status)
    if date_from is not None or date_to is not None:
        tz = await core_api.organizations.timezone_async(db, organization_id)
        # The calendar's own ends leave nothing out, and an instant beyond them
        # cannot be stated, so they set no bound.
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
    """Aggregate the monthly financial result from order snapshots.

    For every COMPLETED order with a result snapshot, the month outcome is
    ``result_per_unit × actual_qty`` (fallback to ``planned_qty``). Returns
    one entry per calendar month, oldest → newest, including zero months for
    chart continuity:

        [{'month': '2026-08', 'result': Decimal('123.45'), 'orders': 2}, ...]
    """
    # Which month a run belongs to is a question about the organization's
    # calendar, not the server's: a run completed at one in the morning on the
    # local first of the month fell into the previous month for every
    # organization east of the server, and the window itself opened a day off.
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

    # Month bucket labels for the whole window (including empty months).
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
    cost; the month says how many such runs there were and what they lacked,
    instead of reading as a month with nothing made. Returns the names of the
    ingredients concerned.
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
#: The width already printed on production runs, and the only part of the
#: number this module still states. The register's own default is three
#: digits, and "PR/2026/0007" beside "PR/2026/008" is the kind of history a
#: register should not carry. The rest of the shape is the organization's and
#: travels with its profile the way an order's does.
PR_NUMBER_WIDTH = 4


async def _highest_pr_number_async(db: AsyncSession, org_id: UUID, prefix: str) -> int:
    """The largest sequence already printed on a run under *prefix*.

    Runs are not documents, so the numbering engine cannot find its own floor
    for them — it counts the ``documents`` table. Without this, an organization
    a year into its register would be offered number one again and the unique
    index would refuse the order.
    """
    from app.modules.warehouse.warehouse_api import warehouse_api

    numbers = await db.scalars(
        select(ProductionOrder.number).where(
            ProductionOrder.organization_id == org_id,
            ProductionOrder.number.like(f'{prefix}%'),
        )
    )
    # Legacy rows carry NULL, and the type says so even though a NULL never
    # matches the prefix — the sequence counts only what is actually printed.
    printed = [number for number in numbers.all() if number is not None]
    return warehouse_api.highest_sequence(printed, prefix)


async def _next_order_number(db: AsyncSession, organization_id: UUID) -> str:
    """Next run number from the organization's document register.

    Through the document numbering engine: it holds the advisory lock, the
    persistent counter and the year rule — the same one every document gets.
    A run has no document date, so its year is the organization's today, the
    day its period guard and its monthly result read: a run started an hour
    after midnight on the local first of January is numbered into the new
    year.

    The number comes from the warehouse's document numbering, so an organization
    that changes how its documents are numbered sees the change on its runs too.
    The number stays one a person can say out loud.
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


#: The refusal each reason is answered with, named in full so the catalogue
#: of refusal codes can read them.
_HELD_BACK_OUTPUT_REFUSALS = {
    'receiving': 'production_output_receiving',
    'quarantine': 'production_output_quarantine',
}


async def _refuse_a_held_back_output(
    db: AsyncSession, organization_id: UUID, location_id: UUID
) -> None:
    """Refuse an output location goods are not kept in.

    A receiving area is where goods wait and a quarantine location is where
    they are held back; stock a run made there would sit where picking does
    not look. Core names such places (``core_api.locations.held_back_async``)
    and the module that sets them apart says why — the reasons are the home
    shelf's.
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

    Resolves the recipe: uses ``data.recipe_id`` if provided, otherwise
    looks up the default recipe for ``output_template_id``.  If no recipe exists,
    raises ``ServiceRejectionError`` (translated by the 400 handler, with the
    reader's language claimed honestly).

    respects ``create_on_shortage_strategy`` — ALLOW creates
    always; WARN raises ``ShortageWarning`` (caller returns warning info)
    unless ``confirm_shortage`` answers it; BLOCK raises ``ShortageBlocked``
    (422 before DRAFT is created), whatever the request confirms — a
    confirmation answers a warning, and a block is not a question.
    *ask_the_strategy* is ``False`` only for :func:`record_made`: a run that
    already happened is not a plan the strategy has a say over.
    """
    await _refuse_a_held_back_output(db, organization_id, data.output_location_id)
    # Resolve recipe.
    if data.recipe_id is not None:
        # Validate the provided recipe_id belongs to this org + template.
        # Locked: the recipe is checked and then an order is created from it in
        # the same transaction, and nothing serialises order creation any more —
        # the numbering engine holds its own lock on the counter, not on this.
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

    # check shortage strategy at create-time. The shortage is
    # computed once regardless of the strategy — Warn uses it to warn,
    # Block to refuse, and Allow still records the fact on the order, so
    # the refusal dialog later can tell "never satisfiable" from "ran out
    # since the draft was created" instead of guessing history.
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
    """Opening an order is an event of its own — the same record the cancel
    entry points back at. A draft that was never fulfilled should be
    readable in the log as "planned, then dropped", not as silence; a copy
    names the order it was copied from."""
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

    The status guard is a read-modify-write transition, so concurrent
    completes must serialize (TOCTOU guard). *expected* is ``DRAFT`` for the
    transitions that begin a run and ``IN_PROGRESS`` for the ones that
    continue it; *refusal* is the sentence for the other statuses.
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
        # A double-tap on "complete" is an ordinary day, not a programming
        # mistake: the status the order actually carries explains the
        # refusal, and it answers in the reader's language.
        raise RunStatusRejectionError(refusal, status=order.status)
    return order


def _against_the_plan(order: ProductionOrder, made: Decimal) -> tuple[bool, Decimal]:
    """Whether *made* overshoots the plan, and what fell short of it.

    The plan of a run from ingredients is an estimate: coming out above it is
    no overproduction, and only a shortfall is scrap.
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

    # actual_qty must be > 0. The request schema allows 0 (`ge=0`), so this
    # refusal is reachable.
    if actual_qty <= 0:
        raise ServiceRejectionError('production_actual_qty_must_be_positive')

    await _refuse_overproduction(db, organization_id, order, actual_qty)
    return actual_qty


async def _refuse_overproduction(
    db: AsyncSession, organization_id: UUID, order: ProductionOrder, made: Decimal
) -> None:
    """Refuse more than the plan where the organization does not allow it.

    The plan of a run from ingredients is an estimate of what they give, not a
    target: coming out above it is the measurement, never refused.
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

    **A run consumes by a fresh expansion, not by frozen lines.** This is
    called from ``complete_production``, at the moment the order closes, and
    it reads the recipe as it stands then; the ``ProductionOrderLine`` rows
    are written afterwards by ``_write_order_lines``, as a record of what
    happened rather than a plan the run follows. So editing a BOM line while
    an order is open changes what that order will take off the shelf — which
    is why every recipe and BOM-line write leaves a journal entry
    (``recipe_service.log_recipe_change``): without one, the formula could
    move under an open order and nothing would say so.

    Recipe-aware top-level explosion: when the order references an explicit
    recipe, consumption uses THAT recipe's lines, the same recipe the fixed costs
    read from order.recipe_id. Nested sub-assemblies keep the default-recipe lookup
    (documented design), and an intermediate on the shelf is taken from the
    *pool* first: only the part its stock does not cover is exploded through
    its recipe.

    Quantities come back **in each ingredient's stock unit**, converted here so
    that consumption, cost and the order lines cannot disagree about what the
    number means. The ledger knows nothing about units, so a figure in the recipe
    line's unit would be taken as it stands: a line reading 500 g against stock
    kept in kilograms would pass the availability check, which converts, and then
    take 500 kg off the shelf.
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

    # A run that explodes to nothing would still create the output item and
    # put it on the shelf — goods produced out of thin air against zero
    # consumption. Refuse before anything is touched; the recipe has to list
    # what the run consumes first.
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
    """pre-check for shortages BEFORE consuming anything.

    *check_location_id* arrives resolved — the same value the draw below
    consumes under, decided once by the caller so the two doors cannot
    disagree. If any ingredient is short, raise 422 with the actionable
    shortage list instead of letting consume_across_locations fail
    mid-transaction. Legacy orders without a recipe snapshot (recipe_id=None,
    pre-0a) skip the pre-check and keep the historical behaviour.

    *used* holds the ingredients a person said were used in another quantity
    than the run takes, in their stock units: each is judged on that quantity
    instead of on the formula's.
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
        # A run that already happened used the goods, so a shortage is the
        # records being wrong, not a reason to refuse. A line nobody can
        # measure against its stock is still refused: what to take off the
        # shelf for it cannot be told.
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
    """What the batch costs besides its ingredients — fixed lines and labour.

    Fixed cost lines are Σ amount × batches. Labour is the formula's timed
    steps at the organization's hourly rate, the same figure the formula
    page and the preview show, so a run recorded after the fact carries the
    cost the plan promised it would.

    The recipe row travels back with the totals — the result snapshot
    needs it, and so does the estimate kept beside the actual.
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

    The output's record states the run's cost as its purchase price, and the
    order keeps the same figure in its unit-cost snapshot; both columns stop at
    ``PRICE_MAX``. Past it the driver answered with a server error after the
    ingredients had been drawn, so the run is refused here, with its own
    figures, before anything is written. The snapshot keeps four places, so
    the cost is measured as it will be stored there: a figure a hair under the
    record's six-place ceiling can still round past the snapshot's.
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
    """financial result snapshot (reference_price − unit_cost).

    Stored per order so the catalog, order list, dashboard widget and cost
    history stay consistent even when the recipe changes later.

    A run that consumed an ingredient the ledger could not price states no
    result: its cost left that ingredient out, so the margin against it would
    be overstated by exactly what was left out - the recipe card withholds the
    same figure for the same reason. The cost itself is still kept.
    """
    if recipe is None:
        return
    order.unit_cost_snapshot = quantise(unit_cost, PRICE_SCALE)
    order.reference_price_snapshot = recipe.reference_price
    if recipe.reference_price is not None and not uncosted:
        result = recipe.reference_price - unit_cost
        # The per-unit result keeps four places like the cost it subtracts;
        # the batch's total is that shown rate multiplied out, in grosze.
        order.result_per_unit = quantise(result, 4)
        order.result_per_batch = quantise(
            order.result_per_unit * recipe.batch_yield_qty
        )


@dataclass
class Consumption:
    """What a run took: the movements, what it cost, and the cost per unit.

    ``cost`` is what the cost ledger actually gave up — the run's material
    cost. ``unit_costs`` divides it per ingredient for the line snapshots;
    the total is kept whole so lines and order agree even when a cost does
    not divide evenly. An ingredient the ledger cannot price appears in
    neither, exactly as a missing rate did. ``shortfalls`` holds what a run
    recorded after the fact used beyond what the records held.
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
    batch for, whose need goes to the removal order. The plan the taking
    call itself follows (``plan_draw_async``), asked under the locks the run
    already holds, so what it names is what the draw can take: a short plan
    names what there is.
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

    *flat* arrives in stock units — see ``_explode_planned_consumption``.
    *location_id* is the scope the availability check judged the run under:
    the draw takes from that same set — the run's own shelf under
    PER_LOCATION, the whole organisation under GLOBAL.

    *record_shortfall* is a run that already happened: each ingredient takes
    what the records can give, at most its need, and the rest is the line's
    shortfall. The shortfall is valued at the ingredient's estimated cost —
    the goods were used, and a run of goods the records never held would
    otherwise cost nothing.

    *chosen* holds the batches the person chose, checked already
    (``ingredient_batches.resolve_choices``): an ingredient in it is taken
    from those batches and no other; the rest go by the removal order.
    """
    chosen = chosen or {}
    outcome = Consumption()
    consumed_per_child = outcome.records
    cost_sums: dict[UUID, Decimal] = {}
    qty_sums: dict[UUID, Decimal] = {}
    # From the top: every card the run touches — each ingredient and
    # the card its output is posted to — sorted, before the first draw is
    # planned. Locking each card when its own draw got there is the discipline
    # that ended in a few hundred deadlocks under concurrent runs. The output card is in
    # the set on purpose: a run that eats A to make B and one that eats B to
    # make A are exactly the shape that deadlocks without it.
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
            # And off the cost ledger. The draw above does not touch
            # valuation, and the record write it does is a bare quantity
            # change — so a run would raise a layer for what it made and
            # lower none for what it ate, counting the same stock twice. The
            # picking path in recipes has always posted its own; this is the
            # same call.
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
    # Per unit, for the line snapshots. The total above is kept exact: an
    # ingredient whose cost does not divide evenly by its quantity would
    # otherwise make the lines and the order total disagree by the remainder.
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

    *lot_name* names the batch of a portion of a run that is filled in parts;
    without it the run's own batch applies. *run_day* is the day the goods
    came out. Answers the record the goods were put on and the cost layer
    they opened. *cost_comes_at_the_finish* is for a portion: when nothing it
    was made of carried a price, its layer is posted as not yet known instead
    of at the rate of the product's older stock, and the finish states it.
    *a_zero_cost_is_stated* is for goods whose cost is known to be nothing:
    a run every consumed ingredient of which carried a price (one that used
    none of them included), or a share of a run whose portions already carry
    all of its cost. The layer is posted at a stated zero, not as "nobody
    named a price", which Core would answer with the rate of the older stock.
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
    # The card's "purchase price per unit" and the fallback value for an
    # organization without cost layers — the same field the receipt path
    # fills when it opens a record. The layer posted below stays what the
    # stock is worth; this is what the run cost, kept where a person will
    # look for it. A zero leaves the record silent: the run either named no
    # price at all or came to cost nothing, and the layer posted below says
    # which (*a_zero_cost_is_stated*). No currency question here: the cost
    # is what the organization's own cost ledger gave up for the run, so it
    # is already in the organization's money.
    #
    # The output's own anchor, named as a shelf: the run already holds the
    # card from the top with the ingredients (``_consume_ingredients``), and
    # this is the write AC names the lock for — the record is opened under it.
    await core_api.stock.lock_async(
        db,
        organization_id,
        keys=[(order.output_template_id, order.output_storage_location_id)],
    )
    # The output is filed where the product already lives — the category its
    # records carry — the same one answer the receipt follows. The run names
    # no source record, so the product answers; a product with no records
    # yet has nothing to inherit and stays unfiled.
    inherited_category_id = await core_api.items.inherited_category_async(
        db, organization_id, template_id=order.output_template_id
    )
    # The batch the person named for the output, opened on first use: two
    # runs naming the same batch fill one batch, the way two receipts do. A
    # portion nobody named a batch for goes into the run's own, and a run
    # nobody named one for makes one up, under the card's lock the run took
    # from the top — every run's output is a batch a recall can follow. The
    # batch is dated with the day the goods came out and its best-before; a
    # batch that already exists keeps the dates it was opened with.
    #
    # The run's own batch is the first one its output went into, named as that
    # batch is: a run filled in portions under names of its own never carries
    # a made-up one that no batch answers to.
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
            # The record's date is the batch's, as a receipt writes it: FEFO,
            # the expiry views and To do read made goods like received ones.
            expiry_date=best_before,
        ),
        user=user,
        # The record's birth says a run made it: a report of what was bought
        # reads the records created in a window and leaves these out.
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

    # A run whose inputs carry no price still puts goods on the shelf, so it
    # still posts a layer -- `unit_cost=None` is how the core says "nobody
    # named a price", and it answers with this organization's own rate or,
    # failing that, a layer marked `unknown`. Skipping the call left the
    # quantity real and the value absent, which breaks the equality between
    # the shelf and the sum of the layers: the same hole the receipt path
    # closed, still open on the way out of production.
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

    The estimate is asked at closing, not frozen when the order was
    created: the formula may have changed while the order was open, and the
    comparison the page makes is between what this run was expected to cost
    and what it did cost.

    *standards* is, line by line of *flat*, the formula's standard quantity
    for the planned run, so a difference in what was drawn reads as a
    quantity difference against the plan, not as a price difference.

    Returns the material total and, per line of *flat*, the estimated rate
    and the standard quantity, in the same order the order lines are
    written.
    """
    estimates = await fetch_estimates_batch(db, organization_id, flat)
    total = Decimal('0')
    per_line: list[tuple[Decimal | None, Decimal]] = []
    for (child_id, _qty, _unit), standard_qty in zip(flat, standards, strict=True):
        rate = estimates.get(child_id, UnitCostEstimate()).unit_cost
        stored_rate = quantise(rate, PRICE_SCALE) if rate is not None else None
        if stored_rate is not None:
            # The estimate each line's row shows: its rate and standard
            # quantity multiplied and rounded to grosze, then added up.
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

    The snapshot is the real cost of the layers the run consumed, the same figure
    the order total is built from, so the lines add up to the order they belong to.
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

    The one place a run's consumption is decided, for a run completed in one
    step and for one that is started now and finished later. The formula's
    standard beside each line is the plan the run was opened at, whatever
    quantity actually came out.

    One answer for the two doors: the availability check and the draw read
    the same resolved scope, so a run is judged on the stock it may
    actually take — PER_LOCATION checks and eats the run's own output
    shelf, GLOBAL checks and eats the whole organisation. Two sets here
    meant a run passing on its shelf while eating the far corner. The same
    pool answers how much of an intermediate the shelf covers, so the plan
    the check judged is the plan the draw takes.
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
    # The formula's answer is read before anything leaves the shelf: it is
    # the promise this run is measured against, and the rates behind it do
    # not move because the run consumed the layers they described.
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

    # Consume first, then cost. The material cost is what the cost ledger
    # actually gave up for these ingredients, which is only known once the
    # layers have been drained — and it is not the average of the layers
    # standing beforehand, which is not what is charged. A manufacturing
    # order in Odoo and ERPNext values its output at the real cost of the
    # components it consumed, and after the outgoing layer is posted at its
    # FIFO cost the two figures stop agreeing. An ingredient the ledger
    # cannot price contributes nothing, exactly as a missing rate did.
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

    The one named, else the organization's today — where it is, not where the
    server is, as every other stock-writing path reads it. The period guard
    every stock-writing path asks: the run already could not slip through —
    the item bridge under the pipeline trips the same guard mid-flight — but
    a refusal after the explosion and the availability question is the guard
    answering late: asked here, first, the closed month answers before any
    work, like a document.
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

    Semantics: full planned consumption, output = ``actual_qty``.

    - ``actual_qty`` defaults to ``planned_qty`` when omitted (backward compat).
    - ``actual_qty`` must be > 0; zero outputs = cancel + write-off.
    - ``actual > planned`` gated by ``settings.allow_overproduction``.
    - Fixed cost lines and the formula's labour are included in
      ``total_cost``.
    - ``unit_cost = total_cost / actual_qty``.
    - The formula's own estimate is kept beside the actual cost, with each
      line's planned standard quantity and rate, so the page can say whether
      a difference came from a price or from a quantity.
    - ``record_shortfall``: the run already happened, so an ingredient the
      records hold too little of is taken as far as they go and the rest is
      recorded on its line (``record_made``) instead of refusing the run.
    - ``made_on``: the day the goods were made, else the organization's
      today. Never the planned day: the plan says when the run was meant to
      happen, and a run planned for a later day is not made on a day that has
      not come.
    - ``best_before``: the output batch's date, else the run's day plus the
      product's shelf life (``output_batch.best_before_for_run``).
    - ``ingredient_lots``: the batches the person chose for ingredients;
      the run takes exactly those (``ingredient_batches.resolve_choices``).
    - ``used``: what ingredients really used, where it differs from what the
      run takes; the run takes that instead, under the recipe's rule
      (``used_ingredients``), and the batches chosen add up to it.
    - ``lot_name``: the batch the output goes into, else the one the run was
      planned with, else a name of the run's day.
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
    # The output's layer is worth what the batch's lines and overheads add
    # up to; dividing that total keeps the shelf's value and the batch's own
    # total the same figure, so a stock report cannot state a grosz less.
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
    # The layer this run put on the shelf, kept so undoing the run takes its
    # output off at what the run put in rather than at the product's oldest.
    order.output_layer_id = output_layer_id

    order.status = 'COMPLETED'
    order.total_cost = total_cost
    order.actual_qty = actual_qty
    order.overproduced = overproduced
    order.scrap_qty = scrap_qty
    await processing_loss.record_closing_weights(db, organization_id, order, recipe)
    order.completed_at = datetime.now(tz=UTC)
    order.completed_by = user.id
    # The planned day gives way to the day the run was made: the stamp the
    # batch record and the statements read. The day the guard asked about,
    # not the UTC date of ``completed_at``. The plan's day stays on the run
    # when it differs.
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
    """The run is the event; the QUANTITY_CHANGE rows the item bridge writes
    are its consequences. Without this entry the organization log held a
    closed run that never appeared to have happened — and the answer to "why
    did the wax go down" lived only inside the module, on the order screen
    you had to know to open."""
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

    Wine, cheese, beer and ferments are made over days or weeks, so a run is
    not always "planned, then done in one moment". Starting it takes the
    ingredients off the records at once — the same draw, the same lines and
    the same stock-first split as a completion — and leaves the run
    ``IN_PROGRESS`` with what they cost kept as its work in progress. The
    process steps of the formula are copied onto the run to be ticked off with
    the day each was done. The output comes later, in portions or all at once
    (:func:`record_portion`, :func:`finish_production`).

    ``ingredient_lots`` are the batches the person chose for ingredients, as
    when a run is completed in one step: the run takes exactly those.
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

    Bottling part of a vat is output: it is on the shelf from that day, with
    its own batch, while the run stays open. A portion is booked at what the
    ingredients cost per unit planned; the run's overheads and the rest of its
    cost arrive with the closing quantity (:func:`finish_production`). A
    portion of ingredients nobody priced reads as not yet known until then,
    never at the rate of the older stock of the same product: the finish puts
    the run's cost on it, and a borrowed rate would sit under that cost.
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
    # A portion is booked at what the ingredients cost per unit planned, so the
    # portions can never hold more value than the start took. Output above the
    # plan comes out with the closing quantity, which carries the rest of the
    # cost and answers to the overproduction setting.
    # A run from ingredients has no target to stay under, so its portions may
    # pass the estimate; each takes no more of the cost than is left.
    from_ingredients = order.batches_put_in is not None
    if already + qty > order.planned_qty and not from_ingredients:
        raise ServiceRejectionError(
            'production_portion_above_plan',
            planned=await _stated_with_unit(
                db, organization_id, order, order.planned_qty
            ),
        )
    # The rate the portion is stored at is the rate its layer is posted at, so
    # the finish adds up the same figure the shelf holds.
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

    The rest is spread over the portions by quantity, and each share goes on
    the layer its portion opened, for the units of it still on the shelf.
    A negative rest — the run came to cost less than the portions were booked
    at — is spread by what each portion was booked at instead, so no layer
    gives up more than it holds. Shares are whole cents and add up to the
    rest: each portion takes its part of what is left, so the cent a division
    leaves over lands on the last portion, the one most likely to still be on
    the shelf. Answers what could not be placed — only what belongs to units
    sold or used before the run closed, which left at the cost they had then.
    Nothing here refuses the finish, whatever else is in the product's cost
    history.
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

    The start took what the run takes; at the finish the person says what
    went in. An ingredient used beyond that is taken off the records now,
    from the same scope the start drew on; one used less goes back to the
    records the run took it from, the latest draw first, at what it cost the
    run. The ingredient's lines stay as many as the start wrote, at the
    shares of what it really used, its standards kept, and the run's
    material cost follows.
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

    Each line keeps its place, its standard and its shelf; the amount used is
    shared between the changed ingredient's lines as the start took it. Every
    line of one ingredient carries the rate it comes to: the old lines' value
    plus what the correction moved, over what it used. An ingredient any part
    of which nobody priced stays unpriced.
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

    *actual_qty* is what the whole run made, portions included; what is still
    to come out of it is the difference, put on the shelf now. Omitted, it is
    what the portions add up to — nothing more comes out than was bottled —
    and, for a run that put no portion on the shelf, what was planned.
    The run's cost is what the start took plus its fixed costs and labour,
    and its unit cost divides that by everything that came out. The closing
    quantity carries the part of the cost the portions did not.
    ``best_before`` dates that closing quantity (the shelf life answers when
    it is left out), as it dates a portion. ``used`` brings what the start
    took to what the ingredients really used (:func:`_take_what_was_used`).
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
    # The planned values keep the size the run was planned at; what came out
    # is the actual output, not a new plan for the ingredients.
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
        # The portions already hold everything that came out, yet they were
        # booked at what the ingredients cost per unit planned: a yield
        # shortfall, fixed costs, labour or a rounding cent are still to be
        # put on the shelf, on the layers the portions opened. A run that
        # came to cost less than the portions hold — the finish said much
        # less went in — takes the difference off those layers, and the
        # closing quantity comes out at a stated zero.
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

    A run that takes weeks is followed by its steps: racked on this day,
    filtered on that. *done_on* ``None`` clears the tick.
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

    "I made 20 kg" is one step: the order is opened and closed in the same
    transaction, so goods already made are not refused for ingredients the records
    do not hold. The shortage strategy is not asked: it decides
    whether to plan a run over stock, and this one is not a plan. An
    ingredient short in the records is taken as far as they go and the rest
    is recorded on its line, which puts the ingredient up for a count.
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
    """What a run would take, what is short and what it would cost — read-only.

    The shortages are judged where completion judges them: the scope the
    run's own output location resolves to. The breakdown's total adds the
    recipe's fixed costs and its labour the way completion does
    (``_batch_overheads_and_recipe``), so the figure the person saves on is
    the figure the run records.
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
    # The quantity the cost is read against: what came out, where the form
    # says so — as ``planned_qty`` itself says it for a run sized by output.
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
    """What the ingredients a form states would give — read-only.

    The method is the one asked for, else the one the recipe was last run
    with, else by weight.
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

    The recipe page answers "what is missing for a batch" with the same
    availability verdict completion refuses on, and offers the next click:
    a draft purchase order, one line per short ingredient, as much as is
    missing rounded up to the ingredient's own buying step. The price is
    the one typed on the product where somebody typed one; a line without
    a price is still an order line, and the buyer fills it in.

    What an open order already expects is not bought again: the pages
    behind this click do not move stock, so a second click would otherwise
    raise a second identical order for the same shortage. Only the
    remainder is ordered, and when an open order covers everything the
    response says how many ingredients it holds instead of leaving an
    empty draft nobody asked for.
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

    Short by the same verdict completion refuses with, and as much as is
    missing, in each ingredient's stock unit — the unit it is bought and
    received in. An ingredient already on that list is topped up to what the
    run needs (never lowered), and one whose measure cannot be compared with
    its stock has no quantity to buy and is left out. Nothing short, nothing
    touched.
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

    The one door a shortage reaches the shopping list through — a planned run's
    own shortage and an order that found no supplier to buy from both come here.
    An ingredient already on that list is topped up to what is missing (never
    lowered); nothing missing, nothing touched.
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
            # Up, not to the nearest: buying a gram less than the run
            # needs leaves it short. The step is the ingredient's own —
            # the list is shopped in its stock unit, so part of a piece
            # is a piece, as the recipes module rounds a requirement.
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
        # A product the list already carries asks for the sum of its lines,
        # bought ones included, in the stock unit (a line in grams counts
        # converted); a run that now needs more tops the shortfall up
        # instead of leaving the old quantity.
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

    A run in progress has already taken its ingredients: cancelling it puts
    them back, on the records and in the batches they came from, through the
    same way back a completed run is undone by
    (:func:`production_reversal.put_ingredients_back`). A run that has already
    put portions on the shelf is closed instead — what it made would have to
    be taken off first.

    The optional ``reason`` is stored inline (``cancel_reason``) and mirrored
    to the global audit log so the trail survives even if the order row is
    later deleted.
    """
    order = await get_order(db, organization_id, order_id)
    if order is None:
        raise EntityNotFoundError(
            'production_order', f'Production order {order_id} not found'
        )
    # Re-read under the row lock a completion takes, so a cancel that arrives
    # mid-completion waits for it and sees the run past its draft state.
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

    ``planned_qty`` and ``production_date`` move a DRAFT's plan only. The
    ``notes`` stay writable while the run is in progress and after it closed
    — the work is when there is something to note — and moving them moves no
    stock; every change is journalled with both sides. ``good_batch`` marks a
    closed run as one to make again, and is refused before the run closed:
    nobody knows yet how it turned out.
    """
    order = await get_order(db, organization_id, order_id)
    if order is None:
        raise EntityNotFoundError(
            'production_order', f'Production order {order_id} not found'
        )
    # The DRAFT check is a read-modify-write: a completion in flight holds
    # this row, so read it again under the lock before trusting the status.
    # An edit arriving while another is saved waits the same way, and
    # journals what it changes from what that one left.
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
    # The flag answers "was this run ever satisfiable?" — a changed planned
    # quantity changes the answer, so it is recomputed with the new one.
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
    # A planned run that changed size is the question asked of the log when
    # the shelf does not hold what the plan said; a resave writes nothing.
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

    Copies the immutable planning fields (template, recipe, qty, storage,
    date, notes). The duplicate is always DRAFT — no lines, no produced
    item, no cost snapshot (those are completion-time artefacts). ``notes``
    is prefixed with ``[duplicate]`` to make the copy traceable.

    A copy is a new plan, so ``create_on_shortage_strategy`` is asked as at
    creation: BLOCK refuses a copy the stock cannot cover. WARN lets it
    through — the copy opens on its own page, which names the shortage, and
    a copy is a plan nobody typed the quantities of.
    """
    source = await get_order(db, organization_id, order_id)
    if source is None:
        raise EntityNotFoundError(
            'production_order', f'Production order {order_id} not found'
        )

    dup_notes = f'[duplicate] {source.notes}' if source.notes else '[duplicate]'
    # The duplicate is measured on its own against today's stock — the fact
    # travels with the order it belongs to, not with its source.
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
