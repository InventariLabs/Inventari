"""What a run really used, where it differs from what the run takes.

Closing a run lists every ingredient it takes, and the person may change any
quantity; the stated one leaves stock and is what the run costs. The formula's
standard stays beside it on the line, so the difference reads as a quantity
effect.

A difference goes by the recipe's ``consumption_rule``: ``ALLOW`` takes it,
``WARN`` refuses it until the person confirmed the lines and amounts it names,
``BLOCK`` refuses it and names the lines.

Quantities are in each ingredient's stock unit and compared at the four places
a line keeps, so the form's own figure sent back unchanged is no difference.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UomDTO
from app.core.exceptions import ServiceRejectionError
from app.core.money import quantise
from app.core.public_api import core_api
from app.i18n.service import get_unit_label, stated_quantity

from . import labelling
from ._schemas_production import UsedIngredient
from .models import MakerRecipe

#: The places a quantity is compared to: the precision the run's lines keep.
_PLACES = 4

#: A run's flat list: ingredient, quantity in its stock unit, unit text.
Flat = list[tuple[UUID, Decimal, str]]


@dataclass(frozen=True)
class Difference:
    """An ingredient used in another quantity than the run takes."""

    template_id: UUID
    taken: Decimal
    used: Decimal


def stated(used: Iterable[UsedIngredient]) -> dict[UUID, Decimal]:
    """Ingredient → what it really used."""
    return {each.template_id: each.qty for each in used}


def rule_of(recipe: MakerRecipe | None) -> str:
    """The recipe's rule; a run without a recipe warns, as a new recipe does."""
    return recipe.consumption_rule if recipe is not None else 'WARN'


async def applied(
    db: AsyncSession,
    organization_id: UUID,
    flat: Flat,
    used: Mapping[UUID, Decimal],
) -> Flat:
    """*flat* with each ingredient at what it really used.

    The same adjustment the close applies, so a preview shows the cost the run
    will record.
    """
    if not used:
        return flat
    taken: dict[UUID, Decimal] = {}
    for child_id, qty, _unit in flat:
        taken[child_id] = taken.get(child_id, Decimal('0')) + qty
    found = await differences(db, organization_id, taken, dict(used))
    adjusted, _standards = await apply(
        db,
        organization_id,
        flat,
        [qty for _, qty, _ in flat],
        found,
    )
    return adjusted


async def differences(
    db: AsyncSession,
    organization_id: UUID,
    taken: dict[UUID, Decimal],
    used: dict[UUID, Decimal],
) -> list[Difference]:
    """The ingredients whose stated use differs from what the run takes.

    An ingredient missing from *taken* is refused by name: the run has no line
    to put it on.
    """
    found: list[Difference] = []
    for template_id, qty in used.items():
        if template_id not in taken:
            template = await core_api.product_templates.get_async(
                db, organization_id, template_id
            )
            raise ServiceRejectionError(
                'production_used_not_in_run',
                ingredient=template.name if template else template_id,
            )
        kept = core_api.uoms.quantize(qty, None)
        if qty > 0 and not kept:
            template = await core_api.product_templates.get_async(
                db, organization_id, template_id
            )
            raise ServiceRejectionError(
                'stock_quantity_below_precision',
                product=template.name if template else template_id,
            )
        if kept != core_api.uoms.quantize(taken[template_id], None):
            found.append(Difference(template_id, taken[template_id], kept))
    return found


def shared_across(
    quantities: list[Decimal],
    weights: list[Decimal],
    taken: Decimal,
    used: Decimal,
    stock: UomDTO | None,
) -> list[Decimal]:
    """*quantities* with *used* shared between them by *weights*.

    Each cumulative share but the last sits on *stock*'s step and the last
    takes what is left, so the lines add up to *used* exactly. Weights that
    add up to nothing share *used* equally.
    """
    if not quantities:
        return []
    change = used - taken
    total = sum(weights, Decimal('0'))
    if not total:
        weights = [Decimal('1')] * len(quantities)
        total = Decimal(len(quantities))
    out: list[Decimal] = []
    shared = running = Decimal('0')
    for n, (qty, weight) in enumerate(zip(quantities, weights, strict=True)):
        running += weight
        if n < len(quantities) - 1:
            upto = core_api.uoms.quantize(change * running / total, stock)
        else:
            upto = change
        out.append(qty + upto - shared)
        shared = upto
    return out


async def apply(
    db: AsyncSession,
    organization_id: UUID,
    flat: Flat,
    standards: list[Decimal],
    found: list[Difference],
) -> tuple[Flat, list[Decimal]]:
    """*flat* with each differing ingredient's lines at what it really used.

    An ingredient that filled several lines (a cut trimmed into two classes)
    keeps them: the amount used is shared as the lines took it, or as the
    formula takes it when nothing was put in, so the split the person entered
    does not disappear.
    """
    used = {each.template_id: each.used for each in found}
    if not used:
        return flat, standards
    rows: dict[UUID, list[int]] = {}
    for index, (child_id, _qty, _unit) in enumerate(flat):
        if child_id in used:
            rows.setdefault(child_id, []).append(index)
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, list(rows)
    )
    units = await labelling.units_async(db, organization_id)
    out = list(flat)
    for child_id, indexes in rows.items():
        quantities = [flat[index][1] for index in indexes]
        weights = (
            quantities if any(quantities) else [standards[index] for index in indexes]
        )
        template = templates.get(child_id)
        stock = (
            units.by_id.get(template.uom_id)
            if template is not None and template.uom_id
            else None
        )
        shares = shared_across(
            quantities,
            weights,
            sum(quantities, Decimal('0')),
            used[child_id],
            stock,
        )
        for index, share in zip(indexes, shares, strict=True):
            out[index] = (flat[index][0], share, flat[index][2])
    return out, standards


async def ask_the_rule(
    db: AsyncSession,
    organization_id: UUID,
    rule: str,
    found: list[Difference],
    *,
    confirmed: bool,
) -> None:
    """Refuse the differences the recipe's rule does not take as they stand."""
    if not found or rule == 'ALLOW' or (rule == 'WARN' and confirmed):
        return
    lines = await _lines(db, organization_id, found)
    if rule == 'BLOCK':
        raise ServiceRejectionError('production_used_refused', lines=lines)
    raise ServiceRejectionError('production_used_differs', lines=lines)


async def _lines(
    db: AsyncSession, organization_id: UUID, found: list[Difference]
) -> str:
    """Each difference as "Tomatoes 5 → 6 kg (+1 kg)", in the reader's numbers."""
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, [each.template_id for each in found]
    )
    symbols = {
        uom.id: uom.symbol
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    said: list[str] = []
    for each in found:
        template = templates.get(each.template_id)
        symbol = symbols.get(template.uom_id) if template and template.uom_id else None
        unit = f' {get_unit_label(symbol)}' if symbol else ''
        change = quantise(each.used - each.taken, _PLACES)
        sign = '+' if change > 0 else '−'
        said.append(
            f'{template.name if template else each.template_id} '
            f'{_shown(each.taken)} → {_shown(each.used)}{unit} '
            f'({sign}{_shown(abs(change))}{unit})'
        )
    return '; '.join(said)


def _shown(qty: Decimal) -> str:
    return stated_quantity(quantise(qty, _PLACES))
