"""What a deleted record's stock was worth, taken off the books and put back.

A deletion drains cost layers and posts one outgoing layer at what they gave
up. A restore opens new layers at that cost: the drained ones stay drained,
because a report about a day in between replays them against the outflow.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.money import quantise
from app.models.item import Item
from app.models.stock_valuation_layer import CostBasis, StockValuationLayer
from app.services.valuation_service import ValuationService

#: One drained cost layer in a deletion's history entry: the layer and how much
#: came off it. No cost, which the history shows to people who may not see it.
DrainedLayer = dict[str, str]


async def post_deletion_cost_async(
    db: AsyncSession, item: Item, quantity: Decimal, *, joined_the_register: bool
) -> list[DrainedLayer] | None:
    """Take the cost of *quantity*, the whole record, off the books.

    Returns the drained layers where the outgoing one cannot say the cost by
    itself (stock without a price, or in another currency), else ``None``.
    *joined_the_register* marks a record that got its card in this deletion, so
    its opening stock still needs a layer to be drained.
    """
    if item.template_id is None or item.storage_location_id is None or quantity <= 0:
        return None
    if joined_the_register:
        await ValuationService.record_receipt_by_id_async(
            db, item.organization_id, item.template_id, quantity, None, item_id=item.id
        )
    posting = await ValuationService.post_delivery_by_id_async(
        db, item.organization_id, item.template_id, quantity, item_id=item.id
    )
    if posting.cost is not None:
        return None
    return [
        {'layer_id': str(layer.id), 'quantity': str(taken)}
        for layer, taken in zip(posting.consumed_layers, posting.taken, strict=True)
    ]


async def post_restored_cost_async(
    db: AsyncSession,
    item: Item,
    quantity: Decimal,
    *,
    drained: list[DrainedLayer] | None,
    deleted_at: datetime | None,
) -> None:
    """Put *quantity* back on the books at what the deletion took off them.

    *drained* is what :func:`post_deletion_cost_async` returned. With neither a
    known cost nor drained layers, the organization's own rate applies. The
    layers are internal: nobody bought these goods again.
    """
    if item.template_id is None or item.storage_location_id is None or quantity <= 0:
        return
    if drained is None:
        unit_cost, currency = await _cost_of_the_deletion_async(db, item, quantity)
        await _receive_async(db, item, quantity, unit_cost, currency)
        return
    uncovered = quantity
    for layer, taken in await _layers_of_async(db, item.organization_id, drained):
        unit_cost, basis = _cost_when_deleted(layer, deleted_at)
        await _receive_async(
            db,
            item,
            taken,
            None if basis == CostBasis.UNKNOWN else unit_cost,
            layer.currency,
            unpriced_stays_unknown=True,
        )
        uncovered -= taken
    await _receive_async(db, item, uncovered, None, None, unpriced_stays_unknown=True)


async def _receive_async(
    db: AsyncSession,
    item: Item,
    quantity: Decimal,
    unit_cost: Decimal | None,
    currency: str | None,
    *,
    unpriced_stays_unknown: bool = False,
) -> None:
    await ValuationService.record_receipt_by_id_async(
        db,
        item.organization_id,
        cast(UUID, item.template_id),
        quantity,
        unit_cost,
        currency=currency,
        unpriced_stays_unknown=unpriced_stays_unknown,
        internal=True,
        item_id=item.id,
    )


async def _cost_of_the_deletion_async(
    db: AsyncSession, item: Item, quantity: Decimal
) -> tuple[Decimal | None, str | None]:
    """The unit cost and currency the deletion's outgoing layer states, if it does."""
    outgoing = await db.scalar(
        select(StockValuationLayer)
        .where(
            StockValuationLayer.organization_id == item.organization_id,
            StockValuationLayer.item_id == item.id,
            StockValuationLayer.direction == 'OUT',
            StockValuationLayer.document_line_id.is_(None),
            StockValuationLayer.reason.is_(None),
        )
        .order_by(StockValuationLayer.created_at.desc())
        .limit(1)
    )
    if outgoing is None or outgoing.quantity != quantity or not outgoing.carries_a_cost:
        return None, None
    # The total is rounded to the cent and the unit cost to its own places: a
    # few grams are exact in the second, a large quantity in the first.
    if quantise(outgoing.unit_cost * quantity) == outgoing.total_value:
        return outgoing.unit_cost, outgoing.currency
    return outgoing.total_value / quantity, outgoing.currency


async def _layers_of_async(
    db: AsyncSession, organization_id: UUID, drained: list[DrainedLayer]
) -> list[tuple[StockValuationLayer, Decimal]]:
    """The *drained* layers that still exist, each with what came off it."""
    layers = {
        layer.id: layer
        for layer in await db.scalars(
            select(StockValuationLayer).where(
                StockValuationLayer.organization_id == organization_id,
                StockValuationLayer.id.in_([UUID(d['layer_id']) for d in drained]),
            )
        )
    }
    return [
        (layer, Decimal(d['quantity']))
        for d in drained
        if (layer := layers.get(UUID(d['layer_id']))) is not None
    ]


def _cost_when_deleted(
    layer: StockValuationLayer, deleted_at: datetime | None
) -> tuple[Decimal | None, str | None]:
    """What a unit of *layer* cost at the deletion, and where that came from.

    A cost that arrived later belongs to the stock that was left.
    """
    if (
        deleted_at is not None
        and layer.revalued_at is not None
        and layer.revalued_at > deleted_at
    ):
        return layer.unit_cost_before, layer.cost_basis_before
    return layer.unit_cost, layer.cost_basis
