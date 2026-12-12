"""The processing loss: the weight a batch loses between going in and coming out.

Smoking takes a fifth of a ham's weight, a loaf loses water in the oven, a
sausage dries for weeks. The trade measures it against what went in: five
kilograms of meat that come out of the smokehouse as four lost 20%.

A recipe may state the loss it expects (``MakerRecipe.expected_loss_pct``).
While it does, its yield follows from it — what one batch weighs going in,
less that share, in the output's unit — so every reader of the yield (the
batch count, the estimate per unit, the label's nutrition) counts the loss
without knowing of it. A recipe that states none states its yield, and the
loss it implies is read off the two weights; one whose yield nobody gave
either (``MakerRecipe.yield_stated``) makes what its batch weighs, and
follows its ingredients as they change.

A closed run keeps what its ingredients weighed and what its output weighed
(``ProductionOrder.weight_in_g`` / ``weight_out_g``) beside the loss its recipe
expected, so the run reports the loss it had against the one it was planned
with, whatever the recipe says later.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ProductTemplateDTO
from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import UomResolverAsync
from app.core.money import quantise
from app.core.public_api import core_api

from . import bom_service, labelling
from ._schemas_production import ProcessingLossRead
from .models import MakerRecipe, ProductionOrder, ProductionOrderLine

_HUNDRED = Decimal('100')
#: How far above the expected loss a run's own still reads as expected, in
#: percentage points: no two batches lose exactly the same.
TOLERANCE_POINTS = Decimal('5')


@dataclass(frozen=True)
class BatchWeight:
    """What one batch of a recipe weighs going in, and what its output weighs.

    A line nothing weighs — a casing by the metre, a jar by the piece — is no
    mass the batch loses: it is left out of ``in_g`` and named in
    ``unweighed``. ``in_g`` is None when no line can be weighed;
    ``per_output_unit_g`` is None when the output cannot be weighed.
    """

    in_g: Decimal | None
    unweighed: list[str]
    per_output_unit_g: Decimal | None

    def loss_of(self, yield_qty: Decimal) -> Decimal | None:
        """The loss, in percent, that *yield_qty* of output implies."""
        if not self.in_g or self.per_output_unit_g is None:
            return None
        return (
            Decimal('1') - yield_qty * self.per_output_unit_g / self.in_g
        ) * _HUNDRED

    def yield_of(self, loss_pct: Decimal) -> Decimal | None:
        """The output, in its unit, a batch gives at *loss_pct*."""
        if not self.in_g or not self.per_output_unit_g:
            return None
        return self.in_g * (Decimal('1') - loss_pct / _HUNDRED) / self.per_output_unit_g


async def batch_weight(
    db: AsyncSession,
    organization_id: UUID,
    recipe: MakerRecipe,
    units: labelling.Units | None = None,
) -> BatchWeight:
    """What one batch of *recipe* weighs going in, line by line, yield loss included.

    A line is read in its own unit, or the one its free text names, as the
    label reads it; a line that names neither counts in its product's stock
    unit. A line that names its unit only as text must be weighed in it:
    the product may have no stock unit, and leaving its quantity out makes
    every run planned from the batch short.
    """
    units = units or await labelling.units_async(db, organization_id)
    resolver = UomResolverAsync(db, organization_id)
    templates = await core_api.product_templates.get_many_async(
        db,
        organization_id,
        [line.child_template_id for line in recipe.lines] + [recipe.output_template_id],
    )
    total = Decimal('0')
    unweighed: list[str] = []
    for line in recipe.lines:
        template = templates.get(line.child_template_id)
        grams = units.grams(
            line.qty_per_batch * (Decimal('1') + line.yield_loss_pct / _HUNDRED),
            await bom_service.line_unit_id(line.uom_id, line.unit, resolver),
            template,
        )
        if grams is None:
            unweighed.append(template.name if template else str(line.child_template_id))
        else:
            total += grams
    output = templates.get(recipe.output_template_id)
    return BatchWeight(
        in_g=total if len(unweighed) < len(recipe.lines) else None,
        unweighed=unweighed,
        per_output_unit_g=_per_unit_g(units, recipe.batch_yield_uom_id, output),
    )


def _per_unit_g(
    units: labelling.Units, uom_id: UUID | None, output: ProductTemplateDTO | None
) -> Decimal | None:
    per_unit = units.grams(Decimal('1'), uom_id, output)
    return per_unit if per_unit else None


def planned_batch_yield(recipe: MakerRecipe) -> Decimal:
    """One batch's yield on the quantity column's step — what a run plans at.

    A recipe keeps its yield to four places, while a run's ``planned_qty``
    keeps three. The cost per unit is what one batch costs over the amount a
    run of it plans to make, so the figure the screens quote and the divisor
    behind that cost are this one. A yield too small for three places keeps
    its own digits: zero would say the batch makes nothing.
    """
    planned = quantise(recipe.batch_yield_qty, 3)
    return planned if planned > 0 else recipe.batch_yield_qty


def _makes_what_goes_in(recipe: MakerRecipe) -> bool:
    """Whether *recipe* states neither its loss nor its yield."""
    return recipe.expected_loss_pct is None and recipe.yield_stated is False


async def follow_expected_loss(
    db: AsyncSession,
    organization_id: UUID,
    recipe: MakerRecipe,
    *,
    keep_yield: bool = False,
) -> None:
    """Bring the yield of a recipe that states its loss in step with its batch.

    Called after the loss or a line changed. A recipe that states neither
    its loss nor its yield follows its batch at no loss: an ingredient added
    later moves what it makes, not a loss nobody expects. A recipe that
    states its yield, or whose batch has no ingredients yet, keeps the yield
    it has; one whose batch cannot be weighed any more keeps the last yield
    the loss gave.

    A recipe whose yield nobody stated is refused a line nothing weighs when
    the other lines can be weighed: the figure would then be the batch
    without that ingredient, and a run planned by it would carry the wrong
    weight. A counted output keeps the yield it has, since no weight of its
    ingredients says how many pieces a batch makes. ``keep_yield`` leaves the
    last figure standing instead — for taking a line or a loss away, which
    must not be trapped by the batch that is left.
    """
    if recipe.expected_loss_pct is None and not _makes_what_goes_in(recipe):
        return
    await db.refresh(recipe, ['lines'])
    weight = await batch_weight(db, organization_id, recipe)
    if (
        recipe.expected_loss_pct is None
        and weight.per_output_unit_g is not None
        and weight.unweighed
        and weight.in_g is not None
    ):
        if keep_yield:
            return
        raise ServiceRejectionError(
            'recipe_yield_unknown', ingredient=', '.join(weight.unweighed)
        )
    given = weight.yield_of(recipe.expected_loss_pct or Decimal('0'))
    if given is not None and quantise(given, 4) > 0:
        recipe.batch_yield_qty = quantise(given, 4)


async def state_expected_loss(
    db: AsyncSession,
    organization_id: UUID,
    recipe: MakerRecipe,
    loss_pct: Decimal | None,
) -> None:
    """State the loss *recipe* expects, or take it back (None).

    A loss needs a batch to weigh: a batch none of whose ingredients can be
    weighed is refused, naming them, and so is an output that cannot be
    weighed. A recipe with no ingredients yet keeps the loss for the yield its
    first ingredients will give. Taken back, the loss leaves a yield somebody
    gave as it stands; a recipe whose yield nobody gave makes what goes in,
    or keeps the figure it had when a line cannot be weighed.
    """
    recipe.expected_loss_pct = loss_pct
    if loss_pct is None:
        await follow_expected_loss(db, organization_id, recipe, keep_yield=True)
        return
    if not recipe.lines:
        return
    weight = await batch_weight(db, organization_id, recipe)
    if weight.in_g is None:
        raise ServiceRejectionError(
            'recipe_loss_unweighed', ingredient=', '.join(weight.unweighed)
        )
    if weight.per_output_unit_g is None:
        raise ServiceRejectionError('recipe_loss_output_unweighed')
    await follow_expected_loss(db, organization_id, recipe)


async def yield_what_goes_in(
    db: AsyncSession, organization_id: UUID, recipe: MakerRecipe
) -> None:
    """Give a recipe that states neither its yield nor its loss what its batch weighs.

    Nobody said how much a batch loses, so none is assumed: five kilograms of
    meat and ninety grams of salt make 5.09 kg until a loss or a yield is
    stated. A recipe with no ingredients, or whose output is counted rather
    than weighed, keeps the yield it has; a batch with an ingredient nothing
    weighs is refused, naming it, since a figure counted from the others
    would leave that ingredient out of what a run plans.
    """
    if not recipe.lines:
        return
    weight = await batch_weight(db, organization_id, recipe)
    if weight.per_output_unit_g is None:
        return
    given = weight.yield_of(Decimal('0'))
    if weight.unweighed or given is None or quantise(given, 4) <= 0:
        raise ServiceRejectionError(
            'recipe_yield_unknown', ingredient=', '.join(weight.unweighed)
        )
    recipe.batch_yield_qty = quantise(given, 4)


async def expected_loss_of(
    db: AsyncSession, organization_id: UUID, recipe: MakerRecipe
) -> Decimal | None:
    """The loss a batch of *recipe* is expected to have, in percent, or None.

    The loss the recipe states; otherwise the one its yield implies against
    what its batch weighs (:func:`implied_loss`, which reads a yield implying
    none as saying nothing: a run read against 0% would be told every gram it
    lost was more than expected). A recipe that states neither its loss nor
    its yield expects none either.
    """
    if recipe.expected_loss_pct is not None:
        return Decimal(recipe.expected_loss_pct)
    if _makes_what_goes_in(recipe):
        return None
    _, implied, _ = await implied_loss(db, organization_id, recipe)
    if implied is not None and Decimal('0') < implied < _HUNDRED:
        return implied
    return None


async def follow_stated_yield(
    db: AsyncSession, organization_id: UUID, recipe: MakerRecipe
) -> None:
    """Read the loss off a yield stated outright, on a recipe that states one.

    A yield typed or taken from the average of past runs is the newer word:
    the loss becomes what it implies. A yield above what the batch weighs is
    no loss at all, and the recipe goes back to stating its yield.
    """
    if recipe.expected_loss_pct is None:
        return
    weight = await batch_weight(db, organization_id, recipe)
    implied = weight.loss_of(recipe.batch_yield_qty)
    if implied is None:
        return
    recipe.expected_loss_pct = (
        quantise(implied, 2) if Decimal('0') <= implied < _HUNDRED else None
    )


async def implied_loss(
    db: AsyncSession, organization_id: UUID, recipe: MakerRecipe
) -> tuple[Decimal | None, Decimal | None, list[str]]:
    """What one batch weighs going in, the loss its yield implies, in percent,
    and the ingredients that weight leaves out.

    A yield that is what the batch weighs implies no loss and says nothing of
    one: it is what a recipe makes when nobody stated a loss, so it is None.
    """
    weight = await batch_weight(db, organization_id, recipe)
    loss = weight.loss_of(recipe.batch_yield_qty)
    implied = quantise(loss, 2) if loss is not None else None
    return (
        quantise(weight.in_g, 2) if weight.in_g is not None else None,
        implied if implied else None,
        weight.unweighed if weight.in_g is not None else [],
    )


@dataclass(frozen=True)
class RunUnitWeights:
    """What one unit of each line of a run weighs, in grams, and of its output.

    None for a line or an output nothing weighs — a casing by the piece whose
    card states no weight.
    """

    per_line_g: list[Decimal | None]
    per_output_unit_g: Decimal | None


async def run_unit_weights(
    db: AsyncSession,
    organization_id: UUID,
    lines: list[tuple[UUID, str | None]],
    output_template_id: UUID,
) -> RunUnitWeights:
    """What a unit of each of a run's lines (product, unit symbol) and of its output weighs.

    A run's closing is weighed from these, and the closing form counts what
    the reader types with the same figures, so the loss it shows before the
    run closes is the one the closed run keeps.
    """
    units = await labelling.units_async(db, organization_id)
    templates = await core_api.product_templates.get_many_async(
        db,
        organization_id,
        [template_id for template_id, _ in lines] + [output_template_id],
    )
    by_symbol = {uom.symbol: uom.id for uom in units.by_id.values()}
    per_line: list[Decimal | None] = []
    for template_id, symbol in lines:
        template = templates.get(template_id)
        per_line.append(
            units.grams(
                Decimal('1'),
                (by_symbol.get(symbol) if symbol else None)
                or (template.uom_id if template else None),
                template,
            )
        )
    output = templates.get(output_template_id)
    return RunUnitWeights(
        per_line_g=per_line,
        per_output_unit_g=(
            units.grams(Decimal('1'), output.uom_id, output) if output else None
        ),
    )


async def record_closing_weights(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    recipe: MakerRecipe | None,
) -> None:
    """Keep what a closing run took and made by weight, and the loss expected.

    Read from the run's own lines — what it really took, in each line's stock
    unit — and its actual output. A line nothing weighs is left out, as from
    the recipe's batch; a run none of whose lines can be weighed, or whose
    output cannot, has no weights rather than a weight of nothing.
    """
    lines = list(
        (
            await db.scalars(
                select(ProductionOrderLine).where(
                    ProductionOrderLine.production_order_id == order.id
                )
            )
        ).all()
    )
    weights = await run_unit_weights(
        db,
        organization_id,
        [(line.child_template_id, line.unit) for line in lines],
        order.output_template_id,
    )
    weight_in = sum(
        (
            line.consumed_qty * per_unit
            for line, per_unit in zip(lines, weights.per_line_g, strict=True)
            if per_unit is not None
        ),
        Decimal('0'),
    )
    weight_out = (
        order.actual_qty * weights.per_output_unit_g
        if weights.per_output_unit_g is not None and order.actual_qty is not None
        else None
    )
    order.weight_in_g = quantise(weight_in, 2) if weight_in else None
    order.weight_out_g = quantise(weight_out, 2) if weight_out is not None else None
    order.expected_loss_pct = (
        await expected_loss_of(db, organization_id, recipe)
        if recipe is not None
        else None
    )


def loss_read(order: ProductionOrder) -> ProcessingLossRead | None:
    """The loss a closed run kept, beside the one its recipe expected."""
    if not order.weight_in_g or order.weight_out_g is None:
        return None
    lost = order.weight_in_g - order.weight_out_g
    percent = quantise(lost / order.weight_in_g * _HUNDRED, 1)
    expected = order.expected_loss_pct
    return ProcessingLossRead(
        weight_in_g=order.weight_in_g,
        weight_out_g=order.weight_out_g,
        lost_g=quantise(lost, 2),
        percent=percent,
        expected_percent=quantise(expected, 1) if expected is not None else None,
        expected=expected is None or percent <= expected + TOLERANCE_POINTS,
    )
