"""A production run that starts from the ingredients put in.

A cook buys, cooks and only then sees how much came out. Such a run states the
quantity of every ingredient of its recipe, and its output (``planned_qty``) is
an estimate, worked out one of two ways:

- ``WEIGHT``: the weight put in over the weight one batch takes, times the
  batch's yield, a line nothing weighs left out of both as the recipe leaves it
  out;
- ``LIMITING``: the ingredient with the fewest batches' worth, times the
  batch's yield.

What went in is kept on the order (:class:`StatedIngredient`) and is what the
run consumes. Every reader of a run's needs reads it as a *formula* of its own
(:func:`entered_formula`): lines at the stated quantities and a yield equal to
the estimate, so exploding it at the planned quantity gives exactly what was
stated.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import asdict, dataclass, replace
from decimal import Decimal
from typing import cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AuditAction,
    ProductTemplateDTO,
    UomDTO,
    UserContextDTO,
)
from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.module_sdk import UomResolverAsync
from app.core.money import quantise
from app.core.public_api import core_api

from . import bom_service, labelling, recipe_service, used_ingredients
from ._schemas_ingredient_run import (
    ClassShare,
    EstimateIngredientRead,
    EstimateMethod,
    EstimateRead,
    IngredientInput,
    IngredientRunInput,
    IngredientRunRead,
    RecipeYieldRun,
    RecipeYields,
    RunIngredientRead,
    UnitOption,
)
from .models import BoMLine, MakerRecipe, ProductionOrder
from .stock_first import StockPool

#: The places a stated quantity is kept to in the recipe line's unit.
_LINE_PLACES = 6
#: The largest quantity an order's ``Numeric(12, 3)`` holds.
_QTY_MAX = Decimal('999999999.999')
#: How many closed runs a recipe's yields are read from.
YIELD_RUNS = 10


@dataclass(frozen=True)
class StatedIngredient:
    """One ingredient of a run as stated, kept on the order.

    ``qty`` in ``uom_id`` is what the person wrote; ``line_qty`` is the same in
    the recipe line's unit (``line_uom_id``, ``unit``), which the run consumes.
    ``batch_qty`` is what one batch of the recipe took, yield loss included. On
    a line that stands for a class, ``group`` names the class and ``fills`` the
    line's own product when another (``template_id``) filled it.
    """

    template_id: str
    qty: str
    uom_id: str | None
    line_qty: str
    line_uom_id: str | None
    unit: str
    batch_qty: str
    make_fresh: bool
    fills: str | None = None
    group: str | None = None

    @property
    def template(self) -> UUID:
        return UUID(self.template_id)

    @property
    def line_product(self) -> UUID:
        """The recipe line's own product, which identifies the line."""
        return UUID(self.fills) if self.fills else self.template


@dataclass(frozen=True)
class Estimate:
    """The answer the form shows, and what an order keeps of it."""

    read: EstimateRead
    stated: list[StatedIngredient]


@dataclass(frozen=True)
class StatedPlan:
    """What a run sized by its ingredients is: its output, formula and batches."""

    planned_qty: Decimal
    formula: MakerRecipe
    batches: Decimal
    #: What the run keeps of the stated quantities, as the order stores them.
    inputs: list[dict[str, object]]


@dataclass(frozen=True)
class _Line:
    line: BoMLine
    template: ProductTemplateDTO | None
    name: str
    uom_id: UUID | None
    batch_qty: Decimal


def stated_of(order: ProductionOrder) -> list[StatedIngredient]:
    return [StatedIngredient(**row) for row in order.ingredient_inputs or []]


def formula_of(
    formula_id: UUID,
    output_template_id: UUID,
    yield_qty: Decimal,
    stated: Iterable[StatedIngredient],
) -> MakerRecipe:
    """A recipe that is never saved: the stated quantities as lines.

    *yield_qty* is the output those quantities are for.
    """
    return MakerRecipe(
        id=formula_id,
        output_template_id=output_template_id,
        name='',
        batch_yield_qty=yield_qty,
        lines=[
            BoMLine(
                id=uuid.uuid4(),
                child_template_id=each.template,
                qty_per_batch=Decimal(each.line_qty),
                uom_id=UUID(each.line_uom_id) if each.line_uom_id else None,
                unit=each.unit,
                yield_loss_pct=Decimal('0'),
                make_fresh=each.make_fresh,
            )
            for each in stated
            if Decimal(each.line_qty) > 0
        ],
    )


def entered_formula(order: ProductionOrder) -> MakerRecipe | None:
    """What a run from ingredients takes, as a formula; None for any other run.

    Its yield is the run's planned quantity, so an explosion at that quantity
    takes exactly what was stated. The formula carries the order's id, so a page
    of runs can explode many at once.
    """
    if not order.ingredient_inputs:
        return None
    return formula_of(
        order.id, order.output_template_id, order.planned_qty, stated_of(order)
    )


class _Converter:
    """A quantity of an ingredient from one unit into another."""

    def __init__(self, units: labelling.Units) -> None:
        self.units = units

    def convert(
        self,
        qty: Decimal,
        from_id: UUID | None,
        to_id: UUID | None,
        template: ProductTemplateDTO | None,
    ) -> Decimal | None:
        """*qty* in unit *to_id*, or None when nothing converts it.

        Units of one category convert directly, others through what the
        product's card says one stock unit weighs or holds.
        """
        if from_id == to_id:
            return qty
        source = self.units.by_id.get(from_id) if from_id else None
        target = self.units.by_id.get(to_id) if to_id else None
        if source is None or target is None:
            return None
        converted, ok = core_api.uoms.convert_for_product(
            qty, source, target, template, self.units.by_id
        )
        return converted if ok else None


async def _recipe_lines(
    db: AsyncSession, organization_id: UUID, recipe: MakerRecipe
) -> list[_Line]:
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, [line.child_template_id for line in recipe.lines]
    )
    resolver = UomResolverAsync(db, organization_id)
    lines: list[_Line] = []
    # In the order they were added, the same on every reading.
    for line in sorted(recipe.lines, key=lambda each: (each.created_at, each.id)):
        template = templates.get(line.child_template_id)
        uom_id = await bom_service.line_unit_id(line.uom_id, line.unit, resolver)
        if uom_id is None and not (line.unit or '').strip() and template is not None:
            uom_id = template.uom_id
        lines.append(
            _Line(
                line=line,
                template=template,
                name=template.name if template else str(line.child_template_id),
                uom_id=uom_id,
                batch_qty=line.qty_per_batch
                * (Decimal('1') + line.yield_loss_pct / Decimal('100')),
            )
        )
    return lines


def _on_unit_step(qty: Decimal, uom: UomDTO | None) -> Decimal:
    """*qty* rounded up to *uom*'s step."""
    return quantise(qty, 4) if uom is None else core_api.uoms.round_up(qty, uom)


def _finer_than_stock(
    lines: list[_Line],
    stated: list[StatedIngredient],
    converter: _Converter,
    standing: dict[UUID, ProductTemplateDTO],
) -> list[str]:
    """The ingredients stated in a quantity their stock unit cannot take.

    Half an onion cannot leave a stock counted in whole ones: the run would be
    saved and then refused at completion.
    """
    put_in = {each.line_product: Decimal(each.line_qty) for each in stated}
    finer: list[str] = []
    for each in lines:
        template = standing.get(each.line.child_template_id, each.template)
        stock_id = template.uom_id if template else None
        stock = converter.units.by_id.get(stock_id) if stock_id else None
        if stock is None:
            continue
        in_stock = converter.convert(
            put_in[each.line.child_template_id], each.uom_id, stock_id, template
        )
        if in_stock is not None and not core_api.uoms.is_on_step(
            quantise(in_stock, _LINE_PLACES), stock
        ):
            finer.append(template.name if template else each.name)
    return list(dict.fromkeys(finer))


def _step_of(converter: _Converter, each: _Line) -> Decimal | None:
    """The finest quantity of a line's unit its stock can give."""
    line = converter.units.by_id.get(each.uom_id) if each.uom_id else None
    if line is None:
        return None
    stock_id = each.template.uom_id if each.template else None
    stock = converter.units.by_id.get(stock_id) if stock_id else None
    in_line = (
        converter.convert(stock.rounding, stock.id, line.id, each.template)
        if stock is not None
        else None
    )
    return quantise(max(line.rounding, in_line or Decimal('0')), _LINE_PLACES)


def _unit_options(converter: _Converter, each: _Line) -> list[UnitOption]:
    """The units a line's quantity may be written in, each with its factor."""
    if each.uom_id is None:
        return []
    options: list[UnitOption] = []
    for uom in converter.units.by_id.values():
        factor = converter.convert(Decimal('1'), uom.id, each.uom_id, each.template)
        if factor is not None:
            options.append(
                UnitOption(id=uom.id, symbol=uom.symbol, factor=quantise(factor, 6))
            )
    return options


async def _given_per_line(
    db: AsyncSession,
    organization_id: UUID,
    output_template_id: UUID,
    lines: list[_Line],
    inputs: list[IngredientInput] | None,
) -> tuple[dict[UUID, IngredientInput], dict[UUID, ProductTemplateDTO]]:
    """What each line was given, by the line's own product, and who stood in.

    Inputs name every line exactly once: a product the recipe does not take, or
    a line left out, is refused, not read as zero. A product may stand in only
    for a line that is a class, for several of them, and may be another line's
    own product too.
    """
    given: dict[UUID, IngredientInput] = {}
    standing: dict[UUID, ProductTemplateDTO] = {}
    if inputs is None:
        return given, standing
    by_product = {each.line.child_template_id: each for each in lines}
    for entry in inputs:
        product = entry.line_product
        line = by_product.get(product)
        if line is None:
            template = await core_api.product_templates.get_async(
                db, organization_id, product
            )
            raise ServiceRejectionError(
                'production_estimate_not_in_recipe',
                ingredient=template.name if template else product,
            )
        if product in given:
            raise ServiceRejectionError('production_estimate_ingredient_twice')
        given[product] = entry
        if entry.template_id == product:
            continue
        if not line.line.group_name:
            raise ServiceRejectionError(
                'production_estimate_not_a_group', ingredient=line.name
            )
        substitute = await core_api.product_templates.get_async(
            db, organization_id, entry.template_id
        )
        if substitute is None:
            raise EntityNotFoundError(
                'product_template', f'Template {entry.template_id} not found'
            )
        await bom_service.ensure_no_cycle(
            db, organization_id, output_template_id, entry.template_id
        )
        standing[product] = substitute
    for each in lines:
        if each.line.child_template_id not in given:
            raise ServiceRejectionError(
                'production_estimate_ingredient_missing', ingredient=each.name
            )
    return given, standing


async def _stated_in_line_units(
    db: AsyncSession,
    organization_id: UUID,
    output_template_id: UUID,
    lines: list[_Line],
    inputs: list[IngredientInput] | None,
    converter: _Converter,
) -> tuple[list[StatedIngredient], list[str], dict[UUID, ProductTemplateDTO]]:
    """Each line's stated quantity in its own unit, the lines left unread, and
    the products that stood in for a class.

    Without *inputs* every line takes one batch of its own product. A stand-in
    must convert to the line's unit, or the run could not take it off its shelf.
    """
    given, standing = await _given_per_line(
        db, organization_id, output_template_id, lines, inputs
    )
    stated: list[StatedIngredient] = []
    mismatched: list[str] = []
    for each in lines:
        product = each.line.child_template_id
        entry = given.get(product)
        substitute = standing.get(product)
        template = substitute or each.template
        if entry is None:
            uom_id = each.uom_id
            qty = _on_unit_step(
                each.batch_qty,
                converter.units.by_id.get(uom_id) if uom_id else None,
            )
        else:
            qty, uom_id = entry.qty, entry.uom_id or each.uom_id
        in_line = converter.convert(qty, uom_id, each.uom_id, template)
        if in_line is None or (
            substitute is not None
            and converter.convert(
                Decimal('1'), each.uom_id, substitute.uom_id, substitute
            )
            is None
        ):
            mismatched.append(substitute.name if substitute else each.name)
            continue
        stated.append(
            StatedIngredient(
                template_id=str(substitute.id if substitute else product),
                qty=str(qty),
                uom_id=str(uom_id) if uom_id else None,
                line_qty=str(quantise(in_line, _LINE_PLACES)),
                line_uom_id=str(each.uom_id) if each.uom_id else None,
                unit=each.line.unit,
                batch_qty=str(quantise(each.batch_qty, _LINE_PLACES)),
                make_fresh=each.line.make_fresh,
                fills=str(product) if substitute else None,
                group=each.line.group_name,
            )
        )
    return stated, list(dict.fromkeys(mismatched)), standing


def class_split(
    rows: Iterable[tuple[str, str, Decimal | None, Decimal | None]],
) -> list[ClassShare]:
    """Each class's share of the classes' weight, in the recipe and put in.

    *rows* are (class, product, grams one batch of the recipe takes, grams
    put in). A class the recipe cannot weigh leaves no split: the shares of the
    others would add up to a false whole. When only a weight put in is missing,
    the recipe's shares stand and every ``percent`` is None.
    """
    rows = list(rows)
    if not rows or any(recipe_g is None for _c, _p, recipe_g, _g in rows):
        return []
    recipe_total = sum(
        (recipe_g or Decimal('0') for _c, _p, recipe_g, _g in rows), Decimal('0')
    )
    if recipe_total <= 0:
        return []
    given = [given_g for _c, _p, _r, given_g in rows]
    given_total = (
        sum((g or Decimal('0') for g in given), Decimal('0'))
        if all(g is not None for g in given)
        else None
    )
    return [
        ClassShare(
            group_name=group,
            product_name=product,
            recipe_percent=quantise((recipe_g or Decimal('0')) / recipe_total * 100, 1),
            percent=(
                quantise(given_g / given_total * 100, 1)
                if given_g is not None and given_total
                else None
            ),
        )
        for group, product, recipe_g, given_g in rows
    ]


def _weights_in_output_unit(
    units: labelling.Units,
    output: ProductTemplateDTO | None,
    lines: Iterable[tuple[Decimal, UUID | None, ProductTemplateDTO | None]],
) -> list[Decimal] | None:
    """Each line's quantity in the output's own unit, in order.

    None when the output or any line put in has no weight, as with an output
    counted in pieces. A line put in as 0 weighs nothing.
    """
    per_output = units.grams(Decimal('1'), output.uom_id if output else None, output)
    if per_output is None or per_output <= 0:
        return None
    weights: list[Decimal] = []
    for qty, uom_id, template in lines:
        if qty <= 0:
            weights.append(Decimal('0'))
            continue
        grams = units.grams(qty, uom_id, template)
        if grams is None:
            return None
        weights.append(grams / per_output)
    return weights


def _put_in_in_output_unit(
    units: labelling.Units,
    output: ProductTemplateDTO | None,
    lines: Iterable[tuple[Decimal, UUID | None, ProductTemplateDTO | None]],
) -> Decimal | None:
    """The most a run can give from *lines*, in the output's own unit.

    *lines* are each ingredient's quantity, its unit, and the product it is
    counted in. None when the output or a line put in has no weight.
    """
    weights = _weights_in_output_unit(units, output, lines)
    return quantise(sum(weights, Decimal('0')), 4) if weights is not None else None


@dataclass(frozen=True)
class _PutIn:
    """One recipe line beside what the run puts in for it, in the line's unit."""

    each: _Line
    qty: Decimal
    #: What one batch of the recipe takes, and what is put in, in grams. None
    #: when the product carries no weight.
    batch_g: Decimal | None
    given_g: Decimal | None
    #: The product put in: the line's own, or the one standing in.
    name: str


def _form_row(converter: _Converter, each: _Line) -> EstimateIngredientRead:
    """A recipe line as the form that states ingredients offers it."""
    units = converter.units
    uom = units.by_id.get(each.uom_id) if each.uom_id else None
    return EstimateIngredientRead(
        template_id=each.line.child_template_id,
        name=each.name,
        batch_qty=_on_unit_step(each.batch_qty, uom),
        uom_id=each.uom_id,
        uom_symbol=uom.symbol if uom else each.line.unit or None,
        unit_options=_unit_options(converter, each),
        grams_per_unit=units.grams(Decimal('1'), each.uom_id, each.template),
        qty_step=_step_of(converter, each),
        group_name=each.line.group_name,
    )


def _batches_by_weight(
    read: EstimateRead, put_in: list[_PutIn], *, output_weighs: bool
) -> tuple[EstimateRead, Decimal | None]:
    """The batches the weight put in makes, from the lines that can be weighed.

    *read* comes back with both weights and the names of the lines left out. None
    when no line can be weighed, or one cannot and neither can the output: a
    counted recipe's yield is stated, not read off its batch.
    """
    weighed = [
        line for line in put_in if line.batch_g is not None and line.given_g is not None
    ]
    read.unweighed = [
        line.each.name if line.batch_g is None else line.name
        for line in put_in
        if line not in weighed
    ]
    if not weighed or (read.unweighed and not output_weighs):
        read.problem = 'weight'
        return read, None
    batch_g = sum((line.batch_g or Decimal('0') for line in weighed), Decimal('0'))
    in_g = sum((line.given_g or Decimal('0') for line in weighed), Decimal('0'))
    weights = {'batch_weight_g': quantise(batch_g, 2), 'weight_in_g': quantise(in_g, 2)}
    return read.model_copy(update=weights), in_g / batch_g


def _batches_by_the_scarcest(
    read: EstimateRead, put_in: list[_PutIn]
) -> tuple[EstimateRead, Decimal]:
    """The batches the ingredient that runs out first allows.

    *read* comes back naming it, and the lines put in as 0, which set no limit.
    """
    read.skipped = [line.each.name for line in put_in if line.qty <= 0]
    batches, limiting = min(
        (
            (line.qty / line.each.batch_qty, line.each)
            for line in put_in
            if line.qty > 0
        ),
        key=lambda pair: pair[0],
    )
    named = {
        'limiting_template_id': limiting.line.child_template_id,
        'limiting_name': limiting.name,
    }
    return read.model_copy(update=named), batches


async def estimate(
    db: AsyncSession,
    organization_id: UUID,
    recipe: MakerRecipe,
    method: EstimateMethod,
    inputs: list[IngredientInput] | None,
) -> Estimate:
    """What *inputs* give of *recipe*'s product, and how that was reached."""
    lines = await _recipe_lines(db, organization_id, recipe)
    units = await labelling.units_async(db, organization_id)
    converter = _Converter(units)
    stated, mismatched, standing = await _stated_in_line_units(
        db, organization_id, recipe.output_template_id, lines, inputs, converter
    )
    output = await core_api.product_templates.get_async(
        db, organization_id, recipe.output_template_id
    )
    output_uom = units.by_id.get(output.uom_id) if output and output.uom_id else None
    # The product each line is counted in: its own, or the one standing in.
    used = {
        each.line.child_template_id: standing.get(
            each.line.child_template_id, each.template
        )
        for each in lines
    }
    read = EstimateRead(
        recipe_id=recipe.id,
        method=method,
        batch_yield_qty=recipe.batch_yield_qty,
        output_uom_symbol=output_uom.symbol if output_uom else None,
        put_in_qty=(
            None
            if mismatched
            else _put_in_in_output_unit(
                units,
                output,
                (
                    (
                        Decimal(each.qty),
                        UUID(each.uom_id) if each.uom_id else None,
                        used.get(each.line_product),
                    )
                    for each in stated
                ),
            )
        ),
        ingredients=[_form_row(converter, each) for each in lines],
        mismatched=mismatched,
    )
    if mismatched:
        read.problem = 'unit'
        return Estimate(read, [])
    read.fractional = _finer_than_stock(lines, stated, converter, standing)
    if read.fractional:
        read.problem = 'fraction'
        return Estimate(read, [])

    given = {each.line_product: Decimal(each.line_qty) for each in stated}
    put_in = [
        _PutIn(
            each,
            given[each.line.child_template_id],
            units.grams(each.batch_qty, each.uom_id, each.template),
            units.grams(
                given[each.line.child_template_id],
                each.uom_id,
                used[each.line.child_template_id],
            ),
            (standing.get(each.line.child_template_id) or each).name,
        )
        for each in lines
    ]
    read.class_split = class_split(
        (
            line.each.line.group_name,
            line.name,
            line.batch_g,
            line.given_g,
        )
        for line in put_in
        if line.each.line.group_name
    )
    batches: Decimal | None = None
    if not any(line.qty > 0 for line in put_in):
        read.problem = 'nothing'
    elif method == 'WEIGHT':
        per_output = units.grams(
            Decimal('1'), output.uom_id if output else None, output
        )
        read, batches = _batches_by_weight(read, put_in, output_weighs=bool(per_output))
    else:
        read, batches = _batches_by_the_scarcest(read, put_in)

    if batches is None:
        return Estimate(read, stated)
    # Multiplied before it is rounded: a third of a batch of 3 is 1, not 0.999.
    exact = recipe.batch_yield_qty * batches
    if exact > _QTY_MAX:
        raise ServiceRejectionError('production_estimate_too_large')
    # On the output's step, since that is what can be shelved: the nearest one,
    # and one step rather than nothing for a small batch.
    planned = core_api.uoms.quantize(exact, output_uom) or core_api.uoms.round_up(
        exact, output_uom
    )
    if planned <= 0:
        read.problem = 'nothing'
        return Estimate(read, stated)
    read.planned_qty = planned
    read.batches = quantise(batches, 6)
    return Estimate(read, stated)


def required(result: Estimate) -> tuple[Decimal, Decimal]:
    """The planned quantity and batches of an estimate a run is made from.

    Refuses an estimate that could not be given, naming what stands in the way.
    """
    read = result.read
    if read.planned_qty is not None and read.batches is not None:
        return read.planned_qty, read.batches
    if read.problem == 'weight':
        raise ServiceRejectionError(
            'production_estimate_no_weight', ingredient=', '.join(read.unweighed)
        )
    if read.problem == 'unit':
        raise ServiceRejectionError(
            'production_estimate_unit', ingredient=', '.join(read.mismatched)
        )
    if read.problem == 'fraction':
        raise ServiceRejectionError(
            'production_estimate_fraction', ingredient=', '.join(read.fractional)
        )
    raise ServiceRejectionError('production_estimate_nothing')


async def stated_from_base(
    db: AsyncSession,
    organization_id: UUID,
    recipe: MakerRecipe,
    template_id: UUID,
    qty: Decimal,
    uom_id: UUID | None,
) -> IngredientRunInput:
    """Every ingredient of *recipe*, scaled so *template_id* is *qty* of it.

    The run that follows is sized by its ingredients (``LIMITING``: the base
    sets the size), so it is refused on the same grounds as a run stated by hand.
    """
    lines = await _recipe_lines(db, organization_id, recipe)
    base = next(
        (each for each in lines if each.line.child_template_id == template_id), None
    )
    if base is None:
        product = await core_api.product_templates.get_async(
            db, organization_id, template_id
        )
        raise ServiceRejectionError(
            'production_estimate_not_in_recipe',
            ingredient=product.name if product else str(template_id),
        )
    units = await labelling.units_async(db, organization_id)
    in_line_unit = _Converter(units).convert(
        qty, uom_id or base.uom_id, base.uom_id, base.template
    )
    if in_line_unit is None:
        raise ServiceRejectionError('production_estimate_unit', ingredient=base.name)
    factor = in_line_unit / base.batch_qty
    return IngredientRunInput(
        method='LIMITING',
        ingredients=[
            IngredientInput(
                template_id=each.line.child_template_id,
                qty=quantise(each.batch_qty * factor, 4),
                uom_id=each.uom_id,
            )
            for each in lines
        ],
    )


async def plan_stated(
    db: AsyncSession,
    organization_id: UUID,
    recipe: MakerRecipe,
    stated: IngredientRunInput,
) -> StatedPlan:
    """Estimate a run of *recipe* from *stated*, and the formula it takes."""
    result = await estimate(
        db, organization_id, recipe, stated.method, stated.ingredients
    )
    planned_qty, batches = required(result)
    return StatedPlan(
        planned_qty,
        formula_of(recipe.id, recipe.output_template_id, planned_qty, result.stated),
        batches,
        stored(result.stated),
    )


async def remember_method(
    db: AsyncSession,
    organization_id: UUID,
    recipe: MakerRecipe,
    method: EstimateMethod,
    user: UserContextDTO,
) -> None:
    """Keep the method as the recipe's default for its next run."""
    if recipe.estimate_method == method:
        return
    before = recipe.estimate_method
    recipe.estimate_method = method
    await recipe_service.log_recipe_change(
        db,
        organization_id,
        user,
        recipe,
        AuditAction.UPDATE,
        {
            'before': {'estimate_method': before},
            'after': {'estimate_method': method},
        },
    )


async def consumption(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    output_qty: Decimal,
    pool: StockPool,
) -> tuple[list[tuple[UUID, Decimal, str]], list[Decimal]]:
    """What a run from ingredients takes, and the standard beside each line.

    The first list is what the draw follows: the stated quantities, a made
    ingredient taken from its stock first and the rest made through its recipe.
    The second is, line by line, what the recipe would have taken for
    *output_qty* of output, split as the stated quantity was. An ingredient put
    in as 0 is a line that consumes nothing beside its standard.
    """
    assert order.estimate_yield_qty is not None
    batches = output_qty / order.estimate_yield_qty
    flat: list[tuple[UUID, Decimal, str]] = []
    standards: list[Decimal] = []
    stated = stated_of(order)
    # What went in comes first, so the shelf is not spent on a standard nothing
    # is drawn for.
    for each in sorted(stated, key=lambda row: Decimal(row.line_qty) <= 0):
        put_in = Decimal(each.line_qty)
        standard = Decimal(each.batch_qty) * batches
        asked = put_in if put_in > 0 else standard
        formula = formula_of(
            order.id,
            order.output_template_id,
            Decimal('1'),
            [replace(each, line_qty=str(asked))],
        )
        for child_id, qty, unit in await bom_service.explode_in_stock_units(
            db,
            organization_id,
            order.output_template_id,
            Decimal('1'),
            pool=pool,
            formula=formula,
        ):
            flat.append((child_id, qty if put_in > 0 else Decimal('0'), unit))
            standards.append(qty * standard / asked)
    return flat, standards


def stored(stated: list[StatedIngredient]) -> list[dict[str, object]]:
    return [asdict(each) for each in stated]


def _moved_per_line(
    stated: list[StatedIngredient],
    changed: dict[UUID, tuple[Decimal, Decimal]],
    templates: dict[UUID, ProductTemplateDTO],
    converter: _Converter,
) -> list[Decimal | None]:
    """How far each line of *stated* moves, in its own unit; None for a line
    that stays as the person wrote it.

    A closing states once what a product used, so a product that filled several
    lines shares the difference between them as it was put into them, or, with
    none put in, as the recipe takes it. Each share but the last is on the stock
    unit's step; the last is what is left.
    """
    moved: list[Decimal | None] = [None] * len(stated)
    for product, (taken, used) in changed.items():
        rows = [i for i, each in enumerate(stated) if each.template == product]
        template = templates.get(product)
        stock_id = template.uom_id if template else None
        stock = converter.units.by_id.get(stock_id) if stock_id else None
        line_ids = [stated[i].line_uom_id for i in rows]
        units = [UUID(each) if each else None for each in line_ids]
        quantities = [
            converter.convert(Decimal(stated[i].line_qty), unit, stock_id, template)
            or Decimal('0')
            for i, unit in zip(rows, units, strict=True)
        ]
        weights = quantities
        if not any(weights):
            weights = [
                converter.convert(
                    Decimal(stated[i].batch_qty), unit, stock_id, template
                )
                or Decimal('0')
                for i, unit in zip(rows, units, strict=True)
            ]
        shares = used_ingredients.shared_across(quantities, weights, taken, used, stock)
        for i, unit, quantity, share in zip(
            rows, units, quantities, shares, strict=True
        ):
            moved[i] = converter.convert(share - quantity, stock_id, unit, template)
    return moved


async def restate(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    recipe: MakerRecipe | None,
    changed: dict[UUID, tuple[Decimal, Decimal]],
) -> None:
    """Keep what went into a run from ingredients in step with what it used.

    *changed* maps an ingredient to what the run took of it and what it really
    used, in its stock unit. Its stated lines move by the difference
    (:func:`_moved_per_line`) and the batches put in are estimated again, so the
    closed run's yield and loss are measured against what really went in.
    ``planned_qty`` stays the estimate the run was planned with. A run planned
    by its output, or a statement nothing can estimate any more, is left as is.
    """
    stated = stated_of(order)
    if (
        recipe is None
        or order.estimate_method is None
        or not any(each.template in changed for each in stated)
    ):
        return
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, [each.template for each in stated]
    )
    converter = _Converter(await labelling.units_async(db, organization_id))
    inputs: list[IngredientInput] = []
    for each, moved in zip(
        stated, _moved_per_line(stated, changed, templates, converter), strict=True
    ):
        # A line nothing changed keeps the unit the person wrote it in.
        fills = UUID(each.fills) if each.fills else None
        inputs.append(
            IngredientInput.model_construct(
                template_id=each.template,
                qty=max(Decimal('0'), Decimal(each.line_qty) + moved),
                uom_id=UUID(each.line_uom_id) if each.line_uom_id else None,
                fills=fills,
            )
            if moved is not None
            else IngredientInput.model_construct(
                template_id=each.template,
                qty=Decimal(each.qty),
                uom_id=UUID(each.uom_id) if each.uom_id else None,
                fills=fills,
            )
        )
    result = await estimate(
        db, organization_id, recipe, cast(EstimateMethod, order.estimate_method), inputs
    )
    if result.read.batches is None:
        return
    order.batches_put_in = result.read.batches
    order.ingredient_inputs = stored(result.stated)


async def _ingredient_reads(
    db: AsyncSession,
    organization_id: UUID,
    orders: list[ProductionOrder],
    *,
    only_put_in: bool,
) -> dict[UUID, list[RunIngredientRead]]:
    """What went into each run, with names and units resolved in one read."""
    rows = {order.id: stated_of(order) for order in orders}
    templates = await core_api.product_templates.get_many_async(
        db,
        organization_id,
        list({each.template for stated in rows.values() for each in stated}),
    )
    symbols = {
        str(uom.id): uom.symbol
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    return {
        order_id: [
            RunIngredientRead(
                template_id=each.template,
                name=(
                    templates[each.template].name
                    if each.template in templates
                    else None
                ),
                qty=Decimal(each.qty),
                uom_id=UUID(each.uom_id) if each.uom_id else None,
                uom_symbol=symbols.get(each.uom_id or '') or each.unit or None,
                fills=UUID(each.fills) if each.fills else None,
                group_name=each.group,
            )
            for each in stated
            if not only_put_in or Decimal(each.qty) > 0
        ]
        for order_id, stated in rows.items()
    }


async def _class_split_of(
    db: AsyncSession, organization_id: UUID, order: ProductionOrder
) -> list[ClassShare]:
    """The classes of a run from ingredients as it filled them."""
    rows = [each for each in stated_of(order) if each.group]
    if not rows:
        return []
    units = await labelling.units_async(db, organization_id)
    templates = await core_api.product_templates.get_many_async(
        db,
        organization_id,
        list({each.template for each in rows} | {each.line_product for each in rows}),
    )

    def grams(qty: str, each: StatedIngredient, product: UUID) -> Decimal | None:
        line_uom = UUID(each.line_uom_id) if each.line_uom_id else None
        return units.grams(Decimal(qty), line_uom, templates.get(product))

    return class_split(
        (
            each.group or '',
            templates[each.template].name if each.template in templates else '',
            grams(each.batch_qty, each, each.line_product),
            grams(each.line_qty, each, each.template),
        )
        for each in rows
    )


async def run_read(
    db: AsyncSession, organization_id: UUID, order: ProductionOrder
) -> IngredientRunRead | None:
    """The ingredient side of one run, or None for a run planned by output."""
    if (
        order.batches_put_in is None
        or order.estimate_yield_qty is None
        or order.estimate_method is None
    ):
        return None
    ingredients = (
        await _ingredient_reads(db, organization_id, [order], only_put_in=False)
    )[order.id]
    # What each line gave, in the output's unit, so a closing that states less
    # of an ingredient measures the output against what really went in.
    units = await labelling.units_async(db, organization_id)
    templates = await core_api.product_templates.get_many_async(
        db,
        organization_id,
        [each.template_id for each in ingredients] + [order.output_template_id],
    )
    weights = _weights_in_output_unit(
        units,
        templates.get(order.output_template_id),
        (
            (each.qty, each.uom_id, templates.get(each.template_id))
            for each in ingredients
        ),
    )
    if weights is not None:
        ingredients = [
            each.model_copy(update={'put_in_qty': quantise(weight, 4)})
            for each, weight in zip(ingredients, weights, strict=True)
        ]
    batches = order.batches_put_in
    read = IngredientRunRead(
        method=order.estimate_method,
        batches=batches,
        ingredients=ingredients,
        put_in_qty=(
            quantise(sum(weights, Decimal('0')), 4) if weights is not None else None
        ),
        recipe_yield_qty=order.estimate_yield_qty,
        class_split=await _class_split_of(db, organization_id, order),
    )
    if order.actual_qty is None:
        return read
    # Against what these ingredients give at the recipe's yield. ``planned_qty``
    # is that figure rounded to the output's step, which on a counted output
    # would hide up to a piece of loss.
    given = batches * order.estimate_yield_qty
    lost = (given - order.actual_qty) / given
    return read.model_copy(
        update={
            'batch_yield_qty': quantise(order.actual_qty / batches, 4),
            'loss_percent': quantise(lost * Decimal('100'), 1),
            'loss_cost': (
                quantise(order.total_cost * lost, 2) if order.total_cost else None
            ),
        }
    )


async def recipe_yields(
    db: AsyncSession, organization_id: UUID, recipe_id: UUID
) -> RecipeYields:
    """The yields of the recipe's last closed runs from ingredients.

    Only runs started from what went in are measurements: a run planned by its
    output consumes the formula's own quantities, so its yield would hand the
    recipe its guess back. Reversed and cancelled runs are not counted.
    """
    recipe = await recipe_service.get_recipe(db, organization_id, recipe_id)
    if recipe is None:
        raise EntityNotFoundError('maker_recipe', f'Recipe {recipe_id} not found')
    orders = list(
        (
            await db.scalars(
                select(ProductionOrder)
                .where(
                    ProductionOrder.organization_id == organization_id,
                    ProductionOrder.recipe_id == recipe_id,
                    ProductionOrder.status == 'COMPLETED',
                    ProductionOrder.batches_put_in.is_not(None),
                )
                .order_by(ProductionOrder.completed_at.desc(), ProductionOrder.id)
                .limit(YIELD_RUNS)
            )
        ).all()
    )
    ingredients = await _ingredient_reads(db, organization_id, orders, only_put_in=True)
    runs: list[RecipeYieldRun] = []
    yields: list[Decimal] = []
    for order in orders:
        if not order.batches_put_in or order.actual_qty is None:
            continue
        measured = order.actual_qty / order.batches_put_in
        yields.append(measured)
        runs.append(
            RecipeYieldRun(
                order_id=order.id,
                number=order.number,
                day=order.production_date,
                ingredients=ingredients[order.id],
                batches=order.batches_put_in,
                actual_qty=order.actual_qty,
                yield_qty=quantise(measured, 4),
            )
        )
    output = await core_api.product_templates.get_async(
        db, organization_id, recipe.output_template_id
    )
    uom = (
        await core_api.uoms.get_async(db, output.uom_id, organization_id)
        if output and output.uom_id
        else None
    )
    return RecipeYields(
        recipe_id=recipe.id,
        batch_yield_qty=recipe.batch_yield_qty,
        output_uom_symbol=uom.symbol if uom else None,
        average_yield_qty=(
            quantise(sum(yields, Decimal('0')) / len(yields), 4) if yields else None
        ),
        runs=runs,
    )
