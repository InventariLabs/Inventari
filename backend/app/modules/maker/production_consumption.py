"""Taking a run's ingredients off the shelf, and correcting what was taken.

By each product's FIFO/FEFO and possibly from several locations; a deficit is
refused, never consumed in part. A ``ProductionOrderLine`` is kept per
ingredient.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemAction, UserContextDTO
from app.core.cost_estimates import UnitCostEstimate
from app.core.module_sdk import PRICE_SCALE
from app.core.money import quantise
from app.core.public_api import core_api

from . import (
    bom_service,
    ingredient_batches,
    ingredient_run,
    production_reversal,
    stock_consumption,
    used_ingredients,
)
from ._schemas_batches import IngredientLotChoice
from ._schemas_production import UsedAtClosing
from ._valuation_batch import fetch_estimates_batch
from .availability_service import (
    compute_shortage_list,
    resolve_check_location,
    shortages_in_stock_units,
)
from .exceptions import EmptyBillOfMaterialsError, InsufficientStockError
from .models import ProductionOrder, ProductionOrderLine
from .production_cost import estimated_material_at_completion, recipe_for_order
from .production_reads import list_lines, recipe_name
from .stock_first import StockPool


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


@dataclass
class _Taken:
    """What beginning a run took: the flat plan, its consumption and estimate."""

    flat: list[tuple[UUID, Decimal, str]]
    consumption: Consumption
    estimated_material_cost: Decimal
    lines: list[ProductionOrderLine]


async def take_for_run(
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
    flat = stock_consumption.as_stock_keeps_it(flat)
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
                await recipe_for_order(db, organization_id, order)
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
    estimated_material_cost, line_estimates = await estimated_material_at_completion(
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
    consumption = await consume_ingredients(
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
        await recipe_for_order(db, organization_id, order),
        {each.template_id: (each.taken, each.used) for each in found},
    )
    return _Taken(flat, consumption, estimated_material_cost, lines)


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
        raise EmptyBillOfMaterialsError(
            order.recipe_id,
            await recipe_name(db, organization_id, order.recipe_id),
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


async def consume_ingredients(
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

    *record_shortfall* is a run that goes ahead whatever the records say: one
    that already happened, or one started short. Each ingredient takes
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


@dataclass(frozen=True)
class _Change:
    """What a correction moved: the value it added (negative: gave back) and
    whether that value is known."""

    value: Decimal
    priced: bool


async def take_what_was_used(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    user: UserContextDTO,
    used: UsedAtClosing,
) -> None:
    """Bring what a started run took to what its ingredients really used.

    An ingredient used beyond what the start took is taken off the records now,
    from the scope the start drew on. One used less comes off the start's
    shortfall first, which the records never gave up, and only the rest goes
    back to the records it came from, the latest draw first, at what it cost the
    run. The ingredient keeps its lines and their standards, at the shares of
    what it really used, and the run's material cost follows.
    """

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
        used_ingredients.rule_of(await recipe_for_order(db, organization_id, order)),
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
            db, organization_id, order, user, each, child_lines, scope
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
        await recipe_for_order(db, organization_id, order),
        {each.template_id: (each.taken, each.used) for each in found},
    )
    await db.flush()


async def _draw_or_give_back(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    user: UserContextDTO,
    difference: used_ingredients.Difference,
    lines: list[ProductionOrderLine],
    scope: UUID | None,
) -> _Change:
    """Take the extra an ingredient used off the records, or return what it did not.

    *lines* are the ingredient's own.
    """
    if difference.used > difference.taken:
        drawn = await consume_ingredients(
            db,
            organization_id,
            order,
            [
                (
                    difference.template_id,
                    difference.used - difference.taken,
                    lines[0].unit,
                )
            ],
            user,
            location_id=scope,
        )
        return _Change(drawn.cost, difference.template_id in drawn.unit_costs)
    unused = difference.taken - difference.used
    short = sum((line.shortfall_qty or Decimal('0') for line in lines), Decimal('0'))
    cleared = min(unused, short)
    # What really left goes back first: its rate is read off the lines as the
    # start wrote them, shortfall and all.
    returned = await production_reversal.give_back(
        db,
        organization_id,
        order,
        user,
        difference.template_id,
        unused - cleared,
    )
    return _Change(-(returned + _off_the_shortfall(lines, cleared)), True)


def _off_the_shortfall(lines: list[ProductionOrderLine], qty: Decimal) -> Decimal:
    """Take *qty* off what the records lacked, and answer the value it carried.

    A shortfall is valued at the line's estimated rate, and at nothing when it
    had none.
    """
    left, value = qty, Decimal('0')
    for line in lines:
        part = min(line.shortfall_qty or Decimal('0'), left)
        if not part:
            continue
        line.shortfall_qty = (line.shortfall_qty or Decimal('0')) - part or None
        left -= part
        value += part * (line.estimated_unit_cost_snapshot or Decimal('0'))
    return value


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
