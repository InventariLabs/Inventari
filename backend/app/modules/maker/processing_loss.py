"""The processing loss: the weight a batch loses between going in and coming out.

Smoking takes a fifth of a ham's weight, a loaf loses water in the oven, a
sausage dries for weeks. The trade measures it against what went in: five
kilograms of meat that come out of the smokehouse as four lost 20%.

A recipe may state the loss it expects (``MakerRecipe.expected_loss_pct``).
While it does, its yield follows from it — what one batch weighs going in,
less that share, in the output's unit — so every reader of the yield (the
batch count, the estimate per unit, the label's nutrition) counts the loss
without knowing of it. A recipe that states none states its yield, and the
loss it implies is read off the two weights.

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
from app.core.money import quantise
from app.core.public_api import core_api

from . import labelling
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
    """What one batch of *recipe* weighs going in, line by line, yield loss included."""
    units = units or await labelling.units_async(db, organization_id)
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
            line.uom_id,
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


async def follow_expected_loss(
    db: AsyncSession, organization_id: UUID, recipe: MakerRecipe
) -> None:
    """Bring the yield of a recipe that states its loss in step with its batch.

    Called after the loss or a line changed. A recipe that states no loss, or
    whose batch has no ingredients yet, keeps the yield it has; one whose batch
    cannot be weighed any more keeps the last yield the loss gave.
    """
    if recipe.expected_loss_pct is None:
        return
    await db.refresh(recipe, ['lines'])
    weight = await batch_weight(db, organization_id, recipe)
    given = weight.yield_of(recipe.expected_loss_pct)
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
    first ingredients will give.
    """
    recipe.expected_loss_pct = loss_pct
    if loss_pct is None or not recipe.lines:
        return
    weight = await batch_weight(db, organization_id, recipe)
    if weight.in_g is None:
        raise ServiceRejectionError(
            'recipe_loss_unweighed', ingredient=', '.join(weight.unweighed)
        )
    if weight.per_output_unit_g is None:
        raise ServiceRejectionError('recipe_loss_output_unweighed')
    await follow_expected_loss(db, organization_id, recipe)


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
    and the ingredients that weight leaves out."""
    weight = await batch_weight(db, organization_id, recipe)
    loss = weight.loss_of(recipe.batch_yield_qty)
    return (
        quantise(weight.in_g, 2) if weight.in_g is not None else None,
        quantise(loss, 2) if loss is not None else None,
        weight.unweighed if weight.in_g is not None else [],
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
    units = await labelling.units_async(db, organization_id)
    templates = await core_api.product_templates.get_many_async(
        db,
        organization_id,
        [line.child_template_id for line in lines] + [order.output_template_id],
    )
    by_symbol = {uom.symbol: uom.id for uom in units.by_id.values()}
    weight_in = Decimal('0')
    for line in lines:
        template = templates.get(line.child_template_id)
        grams = units.grams(
            line.consumed_qty,
            by_symbol.get(line.unit) or (template.uom_id if template else None),
            template,
        )
        if grams is not None:
            weight_in += grams
    output = templates.get(order.output_template_id)
    weight_out = (
        units.grams(order.actual_qty, output.uom_id, output)
        if output is not None and order.actual_qty is not None
        else None
    )
    order.weight_in_g = quantise(weight_in, 2) if weight_in else None
    order.weight_out_g = quantise(weight_out, 2) if weight_out is not None else None
    order.expected_loss_pct = None
    if recipe is not None and recipe.expected_loss_pct is not None:
        order.expected_loss_pct = recipe.expected_loss_pct
    elif recipe is not None:
        _, implied, _ = await implied_loss(db, organization_id, recipe)
        if implied is not None and Decimal('0') <= implied < _HUNDRED:
            order.expected_loss_pct = implied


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
