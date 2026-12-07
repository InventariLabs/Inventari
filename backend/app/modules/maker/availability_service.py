"""Availability check service — computes ingredient availability for production.

before clicking "produce", the user knows whether they can afford
the batch. This service:

1. Explodes a recipe into its flat leaf requirements (reusing
   ``explode_by_recipe_with_uom``)
   for **1 batch** — this gives per-batch needs regardless of the requested
   ``batches`` parameter.
2. Queries available stock (``available_quantity = quantity - reserved_quantity``)
   per leaf template, optionally scoped to a single location.
3. Attempts UoM conversion when the recipe line and the stock use different
   units in the same dimension (e.g. recipe in kg, stock in g).
4. Computes ``max_batches`` — the largest number of complete batches the
   current stock can support (bottleneck ingredient) — and a per-ingredient
   shortage list.

Returned data shapes are consumed by:
- ``GET /maker/recipes/{id}/availability`` endpoint (catalog badge + detail tab)
- ``create_order`` shortage strategy enforcement (ALLOW/WARN/BLOCK)
- ``complete_production`` actionable 422 shortage list
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass
from decimal import ROUND_FLOOR, ROUND_HALF_UP, Decimal
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ProductTemplateDTO, UomDTO
from app.core.exceptions import EntityNotFoundError
from app.core.public_api import core_api

from . import bom_service, ingredient_run, recipe_service
from .models import MakerRecipe
from .stock_first import StockPool

if TYPE_CHECKING:
    from .models import ProductionOrder


@dataclass(frozen=True)
class IngredientAvailability:
    """Per-ingredient availability result.

    ``needed`` is stated in the recipe's unit (``uom_symbol``). ``available``
    is stated in the recipe's unit too — except when the two measures have no
    bridge, and then it is the raw stock in its own unit
    (``available_uom_symbol``) and ``shortage`` is ``None``: with nothing
    saying how litres relate to kilograms, no verdict exists to report.
    """

    child_template_id: UUID
    child_template_name: str | None
    needed: Decimal
    available: Decimal
    shortage: Decimal | None  # max(0, needed - available); None = unknown
    uom_symbol: str | None
    convertible: bool
    available_uom_symbol: str | None = None
    # What buying the shortfall asks for: the shortage put on the
    # ingredient's own stock unit's step, up, and stated in that unit — the
    # quantity a shopping list line will carry. None when nothing is short,
    # or when the measures have no bridge and so have no quantity to buy.
    to_buy: Decimal | None = None
    to_buy_uom_symbol: str | None = None


@dataclass(frozen=True)
class AvailabilityResult:
    """Aggregated availability check for a recipe.

    ``max_batches`` is ``None`` when at least one ingredient cannot be
    compared — a bottleneck that cannot be measured does not produce a
    number of batches.
    """

    max_batches: Decimal | None
    ingredients: list[IngredientAvailability]
    has_shortage: bool
    has_unknown: bool = False


@dataclass(frozen=True)
class StockReading:
    """A shortage's figures in the ingredient's stock unit."""

    uom_symbol: str | None
    needed: Decimal
    available: Decimal
    shortage: Decimal


@dataclass(frozen=True)
class ShortageItem:
    """One ingredient in a shortage list (used by create/complete flows).

    ``shortage`` is ``None`` when the measures cannot meet: the ingredient
    still stops the order, but as "nobody can tell", not as a quantity.
    ``in_stock_unit`` repeats the figures in the stock unit — the one a run
    lists its ingredients in — where the line is written in another.
    """

    child_template_id: UUID
    child_template_name: str | None
    needed: Decimal
    available: Decimal
    shortage: Decimal | None
    uom_symbol: str | None
    convertible: bool = True
    available_uom_symbol: str | None = None
    in_stock_unit: StockReading | None = None


#: One exploded line: ingredient, quantity, unit text, unit id.
Leaf = tuple[UUID, Decimal, str, UUID | None]

#: Last-place noise of a batch count: stock over a rounded per-batch need.
_BATCH_NOISE = Decimal('1e-12')


async def _get_available_stock_batch(
    db: AsyncSession,
    organization_id: UUID,
    template_ids: list[UUID],
    *,
    location_id: UUID | None = None,
) -> dict[UUID, Decimal]:
    """Sum ``available_quantity`` per template in one query.

    Batch twin of the former per-template ``get_available_stock``:
    ``available = quantity - reserved_quantity`` per quant of the records'
    view (``core_api.stock.list_quants_async``).
    When ``location_id`` is None, sums across all locations (GLOBAL scope).
    """
    if not template_ids:
        return {}
    quants = await core_api.stock.list_quants_async(
        db,
        organization_id,
        storage_location_id=location_id,
        product_template_ids=template_ids,
        drawable_only=True,
    )
    totals: dict[UUID, Decimal] = {}
    for q in quants:
        if q.available_quantity > 0:
            totals[q.product_template_id] = (
                totals.get(q.product_template_id, Decimal('0')) + q.available_quantity
            )
    return totals


@dataclass(frozen=True)
class _MeasuredStock:
    """Stock per leaf template, restated in the recipe's measure where possible."""

    converted: dict[UUID, Decimal]
    convertibles: dict[UUID, bool]
    stock_uom_symbols: dict[UUID, str | None]
    max_batches: Decimal | None
    has_unknown: bool


def _used_in_line_unit(
    qty: Decimal,
    stock_uom: UomDTO | None,
    line_uom: UomDTO | None,
    product: ProductTemplateDTO | None,
    units: Mapping[UUID, UomDTO],
) -> Decimal | None:
    """What was used, stated in the unit the line prints; None with no bridge.

    ``used`` arrives in the ingredient's stock unit, the unit the batch plan
    and the run's lines answer in. A line that names no unit is printed in
    the stock unit, so its figure stands as typed.
    """
    if line_uom is None:
        return qty
    if stock_uom is None:
        return None
    if line_uom.id == stock_uom.id:
        return qty
    converted, ok = core_api.uoms.convert_for_product(
        qty, stock_uom, line_uom, product, units
    )
    return converted if ok else None


def _line_unit_symbol(
    recipe_uom: UomDTO | None,
    stock_symbol: str | None,
    legacy_unit: str | None,
) -> str | None:
    """The unit a line's needed quantity is counted in.

    The line's own unit when it names one — its id, or the unit its free text
    resolved to. Text the catalogue could not resolve stays as written, so a
    reader sees "1 cup" and not "1 pcs" beside a number nobody can convert. A
    line that names no unit at all is counted in its ingredient's stock unit,
    the unit its stock move uses.
    """
    if recipe_uom is not None:
        return recipe_uom.symbol
    return (legacy_unit or '').strip() or stock_symbol


async def _units_of(
    product: ProductTemplateDTO | None,
    get_uom: Callable[[UUID | None], Awaitable[UomDTO | None]],
) -> dict[UUID, UomDTO]:
    """The units a conversion through *product* reads: its stock unit and the
    ones its weight and volume are stated in."""
    if product is None:
        return {}
    ids = (product.uom_id, product.weight_uom_id, product.volume_uom_id)
    found = [await get_uom(uom_id) for uom_id in ids]
    return {uom.id: uom for uom in found if uom is not None}


async def _measure_stock_against_recipe(
    db: AsyncSession,
    *,
    per_batch_needs: dict[UUID, Decimal],
    line_uom_ids: dict[UUID, UUID | None],
    legacy_units: dict[UUID, str | None],
    template_cache: dict[UUID, ProductTemplateDTO | None],
    get_uom: Callable[[UUID | None], Awaitable[UomDTO | None]],
    raw_stocks: dict[UUID, Decimal],
) -> _MeasuredStock:
    """Convert each leaf's stock into the recipe's unit and find the bottleneck.

    An ingredient whose measures have no bridge contributes no batch count:
    dividing a litre count by a kilogram requirement is how "0.002 batches"
    was born. It is reported as unknown instead — and so is a line whose free
    text names no unit the catalogue knows, because nothing says what its
    number means.

    ``raw_stocks`` maps each leaf template to its total available stock
    (pre-fetched in one query by the caller).
    """
    converted_stocks: dict[UUID, Decimal] = {}
    convertibles: dict[UUID, bool] = {}
    stock_uom_symbols: dict[UUID, str | None] = {}
    max_batches: Decimal | None = None

    for child_id, per_batch in per_batch_needs.items():
        if per_batch <= 0:
            continue

        raw_stock = raw_stocks.get(child_id, Decimal('0'))
        recipe_uom = await get_uom(line_uom_ids.get(child_id))
        template = template_cache.get(child_id)
        stock_uom = await get_uom(template.uom_id if template else None)
        units = await _units_of(template, get_uom)

        converted = raw_stock
        convertible = bom_service.unit_reads_as_stock(
            line_uom_ids.get(child_id),
            recipe_uom,
            legacy_units.get(child_id),
            stock_uom,
            product=template,
            uoms=units,
        )
        if (
            convertible
            and recipe_uom is not None
            and stock_uom is not None
            and recipe_uom.id != stock_uom.id
        ):
            converted, convertible = core_api.uoms.convert_for_product(
                raw_stock, stock_uom, recipe_uom, template, units
            )

        converted_stocks[child_id] = converted
        convertibles[child_id] = convertible
        stock_uom_symbols[child_id] = stock_uom.symbol if stock_uom else None

        if not convertible:
            continue
        # A batch is a thing you either make or do not, so this is floored
        # rather than quantised, so a tray bake is never counted in fractions of a
        # batch. Never below zero — stock reserved past what is on
        # hand is "none", not a negative number of batches. Quantised, because
        # a division keeps the exponent it landed on and ten batches went out
        # on the wire as "1E+1".
        quotient = converted / per_batch
        # A nested recipe's per-batch need is a rounded third, and stock that
        # holds exactly three batches divides to 2.999…9 — the batch the
        # stock covers must not be dropped for the last place of a quotient.
        nearest = quotient.quantize(Decimal('1'), rounding=ROUND_HALF_UP)
        if abs(quotient - nearest) <= _BATCH_NOISE:
            quotient = nearest
        ingredient_max = max(
            Decimal('0'), quotient.quantize(Decimal('1'), rounding=ROUND_FLOOR)
        )
        if max_batches is None or ingredient_max < max_batches:
            max_batches = ingredient_max

    has_unknown = not all(convertibles.values())
    return _MeasuredStock(
        converted=converted_stocks,
        convertibles=convertibles,
        stock_uom_symbols=stock_uom_symbols,
        max_batches=max_batches
        if max_batches is not None or has_unknown
        else Decimal('0'),
        has_unknown=has_unknown,
    )


#: The most batches the search for "how many can the shelf support" tries.
_MAX_BATCH_SEARCH = 1_000_000

#: Last-place noise of a need set against the stock that holds exactly it.
_STOCK_NOISE = Decimal('1e-9')


async def _max_batches_taking_stock_first(
    db: AsyncSession,
    organization_id: UUID,
    recipe: MakerRecipe,
    pool: StockPool,
    *,
    leaf_batches: Decimal | None,
    template_cache: dict[UUID, ProductTemplateDTO | None],
    raw_stocks: dict[UUID, Decimal],
    location_id: UUID | None,
) -> Decimal | None:
    """The most whole batches the shelf supports once an intermediate is taken first.

    With no intermediate on the shelf the leaves' bottleneck (*leaf_batches*)
    is the answer and nothing is searched. Otherwise the need is not
    proportional to the batches — the shelf's dough covers the first ones and
    the flour the rest — so the largest feasible count is searched for,
    asking the same explosion a run completes with. A need nobody can measure
    against its stock does not bound the count, as in the bottleneck.
    """
    explode = await bom_service.exploder_for(db, organization_id, recipe)
    probe = pool.fork()
    await explode(recipe.batch_yield_qty, probe)
    if not probe.spent:
        return leaf_batches

    uoms = {
        uom.id: uom
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    stocks = dict(raw_stocks)
    templates = dict(template_cache)

    async def feasible(batches: int) -> bool:
        flat = await explode(recipe.batch_yield_qty * batches, pool.fork())
        needs = dict.fromkeys((leaf[0] for leaf in flat), Decimal('0'))
        unread = [child_id for child_id in needs if child_id not in stocks]
        if unread:
            stocks.update({child_id: Decimal('0') for child_id in unread})
            stocks.update(
                await _get_available_stock_batch(
                    db, organization_id, unread, location_id=location_id
                )
            )
        unnamed = [child_id for child_id in needs if child_id not in templates]
        if unnamed:
            templates.update(
                await core_api.product_templates.get_many_async(
                    db, organization_id, unnamed
                )
            )
        unmeasured: set[UUID] = set()
        for child_id, qty, _unit, line_uom_id in flat:
            template = templates.get(child_id)
            stock_uom_id = template.uom_id if template else None
            if (
                line_uom_id is not None
                and stock_uom_id is not None
                and line_uom_id != stock_uom_id
            ):
                qty, ok = core_api.uoms.convert_for_product(
                    qty, uoms.get(line_uom_id), uoms.get(stock_uom_id), template, uoms
                )
                if not ok:
                    unmeasured.add(child_id)
                    continue
            needs[child_id] += qty
        return not any(
            need - stocks.get(child_id, Decimal('0')) > _STOCK_NOISE
            for child_id, need in needs.items()
            if child_id not in unmeasured
        )

    low, high = 0, 1
    while low < _MAX_BATCH_SEARCH and await feasible(high):
        low, high = high, min(high * 2, _MAX_BATCH_SEARCH)
        if low == high:
            return Decimal(low)
    while high - low > 1:
        middle = (low + high) // 2
        if await feasible(middle):
            low = middle
        else:
            high = middle
    return Decimal(low)


def _quantity_to_buy(
    shortage: Decimal | None,
    recipe_uom: UomDTO | None,
    stock_uom: UomDTO | None,
    product: ProductTemplateDTO | None,
    uoms: Mapping[UUID, UomDTO],
) -> Decimal | None:
    """What a shortage comes to when bought, in the ingredient's stock unit.

    The shopping list is shopped in the ingredient's stock unit, and a
    requirement is put on the next step at or above it — needing part of
    a piece is needing the piece. The same rule the list's own write
    takes, so the button that fills the list states what it will hold.
    """
    if shortage is None or shortage <= 0:
        return None
    missing: Decimal | None = shortage
    if (
        recipe_uom is not None
        and stock_uom is not None
        and recipe_uom.id != stock_uom.id
    ):
        missing, ok = core_api.uoms.convert_for_product(
            shortage, recipe_uom, stock_uom, product, uoms
        )
        if not ok:
            missing = None
    return core_api.uoms.round_up(missing, stock_uom) if missing is not None else None


def _stock_reading(
    needed: Decimal,
    in_stock: Decimal,
    recipe_uom: UomDTO | None,
    stock_uom: UomDTO | None,
    product: ProductTemplateDTO | None,
    uoms: Mapping[UUID, UomDTO],
) -> StockReading | None:
    """A short requirement read in the stock unit; None where it already is."""
    if recipe_uom is None or stock_uom is None or recipe_uom.id == stock_uom.id:
        return None
    converted, ok = core_api.uoms.convert_for_product(
        needed, recipe_uom, stock_uom, product, uoms
    )
    if not ok:
        return None
    return StockReading(
        uom_symbol=stock_uom.symbol,
        needed=converted,
        available=in_stock,
        shortage=converted - in_stock,
    )


async def compute_availability(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    *,
    batches: Decimal | None = None,
    planned_qty: Decimal | None = None,
    location_id: UUID | None = None,
    formula: MakerRecipe | None = None,
    used: Mapping[UUID, Decimal] | None = None,
) -> AvailabilityResult:
    """Check ingredient availability for a plan or a batch count of a recipe.

    Parameters
    ----------
    batches
        Number of batches to check, taken as ``batches`` times the batch
        yield and exploded at that quantity. If None, computes ``max_batches``
        only (each ingredient shows stock as ``available``, ``needed=0``).
    planned_qty
        The output quantity to check, instead of ``batches``. The recipe is
        exploded at this quantity, so 5 planned against a yield of 3 is
        exactly 5 pieces of a 3-piece line at any depth, where 5 / 3 batches
        times 3 is a trillionth over.
    location_id
        If set, check stock only at this location. Otherwise check globally.
    formula
        What a run from ingredients takes (``ingredient_run.entered_formula``);
        the plan is exploded from it instead of from the recipe's lines.
    used
        What each ingredient really used, in its stock unit. An ingredient
        named here is measured at that quantity, the way closing the run
        measures it, instead of at what the recipe takes.

    Returns
    -------
    AvailabilityResult with per-ingredient detail and ``max_batches``.
    """
    recipe = await recipe_service.get_recipe(db, organization_id, recipe_id)
    if recipe is None:
        raise EntityNotFoundError('maker_recipe', f'Recipe {recipe_id} not found')

    # Explode for 1 batch to get per-batch needs (works regardless of
    # the requested batch count). The detailed explode keeps each leaf's
    # line ``uom_id`` — including leaves reached through nested
    # sub-assemblies — so UoM conversion works at any depth.
    one_batch_flat = await bom_service.explode_by_recipe_with_uom(
        db, organization_id, recipe_id, recipe.batch_yield_qty
    )

    if not one_batch_flat:
        return AvailabilityResult(
            max_batches=Decimal('0'),
            ingredients=[],
            has_shortage=False,
        )

    # A plan is exploded at its own quantity: a sub-assembly whose yield does
    # not divide the plan has a per-batch need that is already rounded, and
    # scaling it back is a trillionth over exactly what the stock holds. A
    # batch count is the same plan, batches times the yield. The one-batch
    # explosion above stays for ``max_batches`` alone. The plan takes an
    # intermediate from its own stock first, so what it needs is read through
    # the pool — the same split completion makes.
    if planned_qty is None and batches is not None:
        planned_qty = batches * recipe.batch_yield_qty
    pool = StockPool(db, organization_id, location_id)
    planned_flat: list[Leaf] = []
    if planned_qty is not None:
        planned_flat = await bom_service.explode_by_recipe_with_uom(
            db,
            organization_id,
            recipe_id,
            planned_qty,
            pool=pool.fork(),
            formula=formula,
        )
        planned_flat = await bom_service.in_whole_pieces(
            db, organization_id, planned_flat
        )
    # Both explosions are measured against one stock figure per ingredient, so
    # they state each ingredient in one unit, the plan's where it names it.
    planned_flat, one_batch_flat = await _one_unit_per_ingredient(
        db, organization_id, planned_flat, one_batch_flat
    )
    planned_needs: dict[UUID, Decimal] | None = None
    planned_uom_ids: dict[UUID, UUID | None] = {}
    planned_units: dict[UUID, str | None] = {}
    if planned_qty is not None:
        planned_needs, planned_uom_ids, planned_units = _aggregate_needs(planned_flat)

    # Aggregate per-batch needs per template (explode can produce duplicates
    # via different sub-assembly paths). Keep the line UoM + legacy unit
    # string per leaf for conversion and display.
    per_batch_needs, line_uom_ids, legacy_units = _aggregate_needs(one_batch_flat)
    line_uom_ids.update(planned_uom_ids)
    legacy_units.update(planned_units)
    # An intermediate the plan takes from its stock is an ingredient of the
    # plan too, though the leaf-level explosion above never names it.
    measured_needs = dict(per_batch_needs)
    for child_id, needed in (planned_needs or {}).items():
        if child_id not in measured_needs:
            measured_needs[child_id] = needed
            line_uom_ids[child_id] = planned_uom_ids.get(child_id)
            legacy_units[child_id] = planned_units.get(child_id)

    # Batch-load UoM objects and templates for conversion.
    uom_cache: dict[UUID, UomDTO | None] = {}

    async def _get_uom(uom_id: UUID | None) -> UomDTO | None:
        if uom_id is None:
            return None
        if uom_id not in uom_cache:
            uom_cache[uom_id] = await core_api.uoms.get_async(
                db, uom_id, organization_id
            )
        return uom_cache[uom_id]

    # Fetch templates and stock in batch — a query per ingredient made the
    # check cost grow with the size of the recipe.
    template_cache: dict[UUID, ProductTemplateDTO | None] = dict(
        await core_api.product_templates.get_many_async(
            db, organization_id, list(measured_needs)
        )
    )
    raw_stocks = await _get_available_stock_batch(
        db, organization_id, list(measured_needs), location_id=location_id
    )

    stock = await _measure_stock_against_recipe(
        db,
        per_batch_needs=measured_needs,
        line_uom_ids=line_uom_ids,
        legacy_units=legacy_units,
        template_cache=template_cache,
        get_uom=_get_uom,
        raw_stocks=raw_stocks,
    )
    converted_stocks = stock.converted
    convertibles = stock.convertibles
    stock_uom_symbols = stock.stock_uom_symbols
    max_batches = stock.max_batches
    has_unknown = stock.has_unknown
    if max_batches is not None or has_unknown:
        # The bottleneck above reads the leaves of the whole formula. With an
        # intermediate on the shelf the shelf supports more batches than that,
        # and the answer is not a division.
        max_batches = await _max_batches_taking_stock_first(
            db,
            organization_id,
            recipe,
            pool,
            leaf_batches=max_batches,
            template_cache=template_cache,
            raw_stocks=raw_stocks,
            location_id=location_id,
        )

    # Build ingredient list.
    ingredients: list[IngredientAvailability] = []
    for child_id in measured_needs:
        # No plan and no batch count: stock only, nothing is needed.
        needed = (
            planned_needs.get(child_id, Decimal('0'))
            if planned_needs is not None
            else Decimal('0')
        )
        recipe_uom = await _get_uom(line_uom_ids.get(child_id))
        template = template_cache.get(child_id)
        stock_uom = await _get_uom(template.uom_id if template else None)
        units = await _units_of(template, _get_uom)
        if used is not None and child_id in used:
            measured = _used_in_line_unit(
                used[child_id], stock_uom, recipe_uom, template, units
            )
            if measured is not None:
                needed = measured
        available = converted_stocks.get(child_id, Decimal('0'))
        convertible = convertibles.get(child_id, True)
        shortage = max(Decimal('0'), needed - available) if convertible else None

        to_buy = _quantity_to_buy(
            shortage,
            recipe_uom,
            stock_uom,
            template,
            units,
        )

        ingredients.append(
            IngredientAvailability(
                child_template_id=child_id,
                child_template_name=template.name if template else None,
                needed=needed,
                available=available,
                shortage=shortage,
                uom_symbol=_line_unit_symbol(
                    recipe_uom,
                    stock_uom_symbols.get(child_id),
                    legacy_units.get(child_id),
                ),
                convertible=convertible,
                available_uom_symbol=stock_uom_symbols.get(child_id)
                if not convertible
                else None,
                to_buy=to_buy,
                to_buy_uom_symbol=stock_uom.symbol if stock_uom else None,
            )
        )

    has_shortage = any(
        ing.shortage is not None and ing.shortage > 0 for ing in ingredients
    )

    return AvailabilityResult(
        max_batches=max_batches,
        ingredients=ingredients,
        has_shortage=has_shortage,
        has_unknown=has_unknown,
    )


async def compute_shortage_list(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    planned_qty: Decimal,
    *,
    location_id: UUID | None = None,
    formula: MakerRecipe | None = None,
) -> list[ShortageItem]:
    """Return only ingredients that are short for a given planned output qty.

    Used by create_on_shortage_strategy (WARN/BLOCK) and complete_production
    (422 actionable list). *formula* is what a run from ingredients takes, in
    the recipe's place.
    """
    recipe = await recipe_service.get_recipe(db, organization_id, recipe_id)
    if recipe is None:
        raise EntityNotFoundError('maker_recipe', f'Recipe {recipe_id} not found')

    flat = await bom_service.explode_by_recipe_with_uom(
        db,
        organization_id,
        recipe_id,
        planned_qty,
        pool=StockPool(db, organization_id, location_id),
        formula=formula,
    )

    if not flat:
        return []

    flat = await bom_service.in_whole_pieces(db, organization_id, flat)
    (flat,) = await _one_unit_per_ingredient(db, organization_id, flat)
    needs, line_uom_ids, legacy_units = _aggregate_needs(flat)
    stocks = await _get_available_stock_batch(
        db, organization_id, list(needs), location_id=location_id
    )
    return await _shortages_from_needs(
        db,
        organization_id,
        needs=needs,
        line_uom_ids=line_uom_ids,
        legacy_units=legacy_units,
        stocks=stocks,
    )


async def shortages_in_stock_units(
    db: AsyncSession,
    organization_id: UUID,
    needs: dict[UUID, Decimal],
    *,
    location_id: UUID | None = None,
) -> list[ShortageItem]:
    """The shortages of *needs* already stated in each ingredient's stock unit.

    What a person says a run really used is no formula line to explode: it is
    a quantity of the product as its stock counts it, judged by the same
    verdict as completion's own list.
    """
    if not needs:
        return []
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, list(needs)
    )
    stocks = await _get_available_stock_batch(
        db, organization_id, list(needs), location_id=location_id
    )
    return await _shortages_from_needs(
        db,
        organization_id,
        needs=needs,
        line_uom_ids={
            child_id: templates[child_id].uom_id if child_id in templates else None
            for child_id in needs
        },
        legacy_units=dict.fromkeys(needs),
        stocks=stocks,
        templates=templates,
    )


def _reading(leaf: Leaf) -> tuple[UUID | None, str]:
    """The unit a leaf is written in: its id, else its free text."""
    _child_id, _qty, text, uom_id = leaf
    return (uom_id, '' if uom_id is not None else (text or '').strip())


def _written_in_two_units(flats: Sequence[list[Leaf]]) -> set[UUID]:
    """The ingredients whose leaves, across *flats*, name different units."""
    readings: dict[UUID, set[tuple[UUID | None, str]]] = {}
    for flat in flats:
        for leaf in flat:
            readings.setdefault(leaf[0], set()).add(_reading(leaf))
    return {child_id for child_id, read in readings.items() if len(read) > 1}


def _restate_in_one_unit(
    flats: Sequence[list[Leaf]],
    templates: Mapping[UUID, ProductTemplateDTO | None],
    uoms: Mapping[UUID, UomDTO],
) -> list[list[Leaf]]:
    """*flats* with every ingredient's leaves in one unit, so they can be added.

    An ingredient written one way keeps that unit. One written in several — the
    flour a bread takes in kilograms and its starter in grams — is restated in
    its stock unit (a product with no stock unit: in its first line's), read
    from the first of *flats* that names it. Where a line has no bridge to the
    stock unit, the ingredient is stated in that line's unit and only what
    converts to it is kept: the verdict is then "units cannot be compared", and
    no number mixes the two.
    """
    mixed = _written_in_two_units(flats)
    if not mixed:
        return list(flats)

    def unit_of(
        reading: tuple[UUID | None, str], stock: UomDTO | None
    ) -> UomDTO | None:
        uom_id, text = reading
        if uom_id is not None:
            return uoms.get(uom_id)
        return None if text else stock

    def convert(
        qty: Decimal,
        source: UomDTO | None,
        target: UomDTO | None,
        product: ProductTemplateDTO | None,
    ) -> Decimal | None:
        if source is None or target is None:
            return None
        if source.id == target.id:
            return qty
        converted, ok = core_api.uoms.convert_for_product(
            qty, source, target, product, uoms
        )
        return converted if ok else None

    targets: dict[UUID, tuple[tuple[UUID | None, str], UomDTO | None]] = {}
    for child_id in mixed:
        readings = next(
            found
            for flat in flats
            if (found := [_reading(leaf) for leaf in flat if leaf[0] == child_id])
        )
        template = templates.get(child_id)
        stock = uoms.get(template.uom_id) if template and template.uom_id else None
        target = readings[0]
        if stock is not None:
            target = next(
                (
                    reading
                    for reading in readings
                    if convert(Decimal('1'), unit_of(reading, stock), stock, template)
                    is None
                ),
                (stock.id, ''),
            )
        targets[child_id] = (target, stock)

    restated: list[list[Leaf]] = []
    for flat in flats:
        leaves: list[Leaf] = []
        for leaf in flat:
            child_id, qty, text, _uom_id = leaf
            if child_id not in targets:
                leaves.append(leaf)
                continue
            target, stock = targets[child_id]
            unit = unit_of(target, stock)
            if _reading(leaf) != target:
                converted = convert(
                    qty, unit_of(_reading(leaf), stock), unit, templates.get(child_id)
                )
                if converted is not None:
                    qty = converted
                elif stock is not None:
                    continue
            leaves.append(
                (child_id, qty, unit.symbol if unit else target[1], target[0])
            )
        restated.append(leaves)
    return restated


async def _one_unit_per_ingredient(
    db: AsyncSession, organization_id: UUID, *flats: list[Leaf]
) -> list[list[Leaf]]:
    """:func:`_restate_in_one_unit`, reading the catalogue only when it is needed."""
    mixed = _written_in_two_units(flats)
    if not mixed:
        return list(flats)
    return _restate_in_one_unit(
        flats,
        await core_api.product_templates.get_many_async(
            db, organization_id, sorted(mixed)
        ),
        {u.id: u for u in await core_api.uoms.list_for_org_async(db, organization_id)},
    )


def _aggregate_needs(
    flat: list[Leaf],
) -> tuple[dict[UUID, Decimal], dict[UUID, UUID | None], dict[UUID, str | None]]:
    """Aggregate exploded leaves into per-template requirements.

    Kept from :func:`compute_shortage_list` when the listing's batched
    count needed the same aggregation: the needs of one explosion (a
    plan at its own quantity), answering with the same needs maps the
    per-order path builds. The leaves of one ingredient are already in one
    unit (:func:`_restate_in_one_unit`).
    """
    needs: dict[UUID, Decimal] = {}
    line_uom_ids: dict[UUID, UUID | None] = {}
    legacy_units: dict[UUID, str | None] = {}
    for child_id, child_qty, unit, line_uom_id in flat:
        needs[child_id] = needs.get(child_id, Decimal('0')) + child_qty
        if child_id not in line_uom_ids or line_uom_ids[child_id] is None:
            line_uom_ids[child_id] = line_uom_id
        legacy_units.setdefault(child_id, unit or None)
    return needs, line_uom_ids, legacy_units


async def _shortages_from_needs(
    db: AsyncSession,
    organization_id: UUID,
    *,
    needs: dict[UUID, Decimal],
    line_uom_ids: dict[UUID, UUID | None],
    legacy_units: dict[UUID, str | None],
    stocks: dict[UUID, Decimal],
    templates: dict[UUID, ProductTemplateDTO] | None = None,
    uom_cache: dict[UUID, UomDTO | None] | None = None,
) -> list[ShortageItem]:
    """The shortage verdict for aggregated needs against a stock reading.

    The one implementation of "what counts as short" — completion's 422
    list and the order listing's count both read it, so a draft the card
    calls blocked is a draft completion refuses. Callers that process many
    orders share the template map and the unit cache across the batch.
    """
    if templates is None:
        templates = await core_api.product_templates.get_many_async(
            db, organization_id, list(needs)
        )
    if uom_cache is None:
        uom_cache = {}

    async def _get_uom(uom_id: UUID | None) -> UomDTO | None:
        if uom_id is None:
            return None
        if uom_id not in uom_cache:
            uom_cache[uom_id] = await core_api.uoms.get_async(
                db, uom_id, organization_id
            )
        return uom_cache[uom_id]

    shortages: list[ShortageItem] = []
    for child_id, needed in needs.items():
        raw_stock = stocks.get(child_id, Decimal('0'))

        recipe_uom = await _get_uom(line_uom_ids.get(child_id))
        template = templates.get(child_id)
        stock_uom = await _get_uom(template.uom_id if template else None)
        units = await _units_of(template, _get_uom)

        converted = raw_stock
        convertible = bom_service.unit_reads_as_stock(
            line_uom_ids.get(child_id),
            recipe_uom,
            legacy_units.get(child_id),
            stock_uom,
            product=template,
            uoms=units,
        )
        if (
            convertible
            and recipe_uom is not None
            and stock_uom is not None
            and recipe_uom.id != stock_uom.id
        ):
            converted, convertible = core_api.uoms.convert_for_product(
                raw_stock, stock_uom, recipe_uom, template, units
            )

        # An ingredient nobody can measure against the requirement still
        # stops the order — but as "unknown", not as an invented quantity.
        shortage = (needed - converted) if convertible else None
        if shortage is None or shortage > 0:
            shortages.append(
                ShortageItem(
                    child_template_id=child_id,
                    child_template_name=template.name if template else None,
                    needed=needed,
                    available=converted,
                    shortage=shortage,
                    uom_symbol=_line_unit_symbol(
                        recipe_uom,
                        stock_uom.symbol if stock_uom else None,
                        legacy_units.get(child_id),
                    ),
                    convertible=convertible,
                    available_uom_symbol=stock_uom.symbol
                    if not convertible and stock_uom
                    else None,
                    in_stock_unit=_stock_reading(
                        needed, raw_stock, recipe_uom, stock_uom, template, units
                    )
                    if convertible
                    else None,
                )
            )

    return shortages


async def shortage_signals_for_orders(
    db: AsyncSession,
    organization_id: UUID,
    orders: list[ProductionOrder],
) -> dict[UUID, list[ShortageItem]]:
    """Each draft order's shortage list, completion's way, for a page.

    Completion refuses a run on :func:`compute_shortage_list` at the
    order's own output location, and an ingredient nobody can measure
    counts as blocked too. A listing that recomputed that per order paid
    the whole explosion and stock read per row — a page of drafts meant
    hundreds of queries. This batches it without changing the verdict:
    one recipe round for the whole page (``explode_by_recipes_with_uom``),
    one stock read per distinct location scope, one template read and one
    unit cache for the page, and the same ``_shortages_from_needs``
    deciding what a shortage is. The listing reads the count of each list,
    the order page reads the list itself — both the refusal's own answer.

    Orders past the draft get no entry — their consumption already
    happened, and a forecast about it is noise. A draft without a recipe
    has nothing to explode and gets no entry either; its ``shortage_count``
    reads as null, not as a clean zero.
    """
    drafts = [o for o in orders if o.status == 'DRAFT' and o.recipe_id is not None]
    if not drafts:
        return {}

    recipe_rows = await db.execute(
        select(MakerRecipe.id, MakerRecipe.batch_yield_qty).where(
            MakerRecipe.id.in_({o.recipe_id for o in drafts}),
            MakerRecipe.organization_id == organization_id,
        )
    )
    yields: dict[UUID, Decimal] = {row[0]: row[1] for row in recipe_rows.all()}
    # A run from ingredients takes what it states: it is exploded from its own
    # formula, named by the order's id.
    formulas = {
        o.id: formula
        for o in drafts
        if (formula := ingredient_run.entered_formula(o)) is not None
    }
    yields.update({key: formula.batch_yield_qty for key, formula in formulas.items()})

    def _exploded_by(order: ProductionOrder) -> UUID:
        assert order.recipe_id is not None  # drafts is filtered on recipe_id
        return order.id if order.id in formulas else order.recipe_id

    # The scope rule completion applies, decided through the same function
    # the single-order check reads — the setting is organisation-level, the
    # context location is each order's own.
    settings = await recipe_service.get_settings(db, organization_id, for_update=False)

    def _scope(order: ProductionOrder) -> UUID | None:
        return _resolve_scope(
            settings.availability_check_scope, None, order.output_storage_location_id
        )

    # One recipe round for the page, each order exploded at its own plan:
    # a need scaled from a one-batch explosion carries the rounded per-batch
    # figure of any sub-assembly the yield does not divide, and a run with
    # exactly enough stock would read as a trillionth short. A recipe whose
    # yield cannot scale a plan has no explosion to give (as before).
    plans = {
        (_exploded_by(o), o.planned_qty, _scope(o))
        for o in drafts
        if (yields.get(_exploded_by(o)) or Decimal('0')) > 0
    }
    pools = {
        scope: StockPool(db, organization_id, scope)
        for scope in {scope for _recipe_id, _qty, scope in plans}
    }
    flats = await bom_service.explode_by_recipes_with_uom(
        db, organization_id, plans, pools=pools, formulas=formulas
    )
    # One template read and one unit read for the page, whatever it holds.
    templates: dict[UUID, ProductTemplateDTO] = {}
    if all_children := sorted({leaf[0] for flat in flats.values() for leaf in flat}):
        templates = await core_api.product_templates.get_many_async(
            db, organization_id, all_children
        )
    uoms: dict[UUID, UomDTO] = {}
    if templates:
        uoms = {
            u.id: u for u in await core_api.uoms.list_for_org_async(db, organization_id)
        }
    needs_by_plan: dict[
        tuple[UUID, Decimal, UUID | None],
        tuple[dict[UUID, Decimal], dict[UUID, UUID | None], dict[UUID, str | None]],
    ] = {}
    for plan, flat in flats.items():
        if flat:
            flat = bom_service.whole_pieces(flat, uoms, templates)
            (flat,) = _restate_in_one_unit([flat], templates, uoms)
            needs_by_plan[plan] = _aggregate_needs(flat)

    stocks_by_scope: dict[UUID | None, dict[UUID, Decimal]] = {}
    children_by_scope: dict[UUID | None, set[UUID]] = {}
    for o in drafts:
        maps = needs_by_plan.get((_exploded_by(o), o.planned_qty, _scope(o)))
        if maps is None:
            continue
        children_by_scope.setdefault(_scope(o), set()).update(maps[0])
    for scope, children in children_by_scope.items():
        stocks_by_scope[scope] = await _get_available_stock_batch(
            db, organization_id, sorted(children), location_id=scope
        )

    uom_cache: dict[UUID, UomDTO | None] = {}
    signals: dict[UUID, list[ShortageItem]] = {}
    for o in drafts:
        maps = needs_by_plan.get((_exploded_by(o), o.planned_qty, _scope(o)))
        if maps is None:
            continue
        needs, line_uom_ids, legacy_units = maps
        signals[o.id] = await _shortages_from_needs(
            db,
            organization_id,
            needs=needs,
            line_uom_ids=line_uom_ids,
            legacy_units=legacy_units,
            stocks=stocks_by_scope[_scope(o)],
            templates=templates,
            uom_cache=uom_cache,
        )
    return signals


def _resolve_scope(
    scope: str,
    requested_location_id: UUID | None,
    context_location_id: UUID | None,
) -> UUID | None:
    """The check-scope rule, decided on an already-read setting.

    - an explicit ``requested_location_id`` (query param) always wins;
    - ``PER_LOCATION`` narrows the check to the context location (e.g. the
      production order's output location); without a context location the
      check falls back to GLOBAL;
    - ``GLOBAL`` (default) always sums stock across locations.

    Every reader of the availability scope goes through this one function —
    the single-order check and the page batch decide alike, so PER_LOCATION
    cannot come to mean two things.
    """
    if requested_location_id is not None:
        return requested_location_id
    if scope == 'PER_LOCATION':
        return context_location_id
    return None


async def resolve_check_location(
    db: AsyncSession,
    organization_id: UUID,
    *,
    requested_location_id: UUID | None = None,
    context_location_id: UUID | None = None,
) -> UUID | None:
    """Resolve the effective location scope for an availability check.

    Reads the organisation's ``availability_check_scope`` without
    the write lock and hands the decision to ``_resolve_scope`` — the same
    rule the page batch applies.
    """
    settings = await recipe_service.get_settings(db, organization_id, for_update=False)
    return _resolve_scope(
        settings.availability_check_scope, requested_location_id, context_location_id
    )
