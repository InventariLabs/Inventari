"""What the stock that left was worth, read from the valuation ledger.

``ItemHistory.changes`` carries no cost. Every outflow posts an ``OUT``
``StockValuationLayer`` at the rate in force then, never recomputed. Two limits:

* Outflows from before the ledger had ``OUT`` layers are unknown, not zero (see
  ``window_is_valued_async``).
* A record with no product template has no layer: its quantity counts, its value
  cannot.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import and_, case, exists, func, or_, select, true
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.module_ownership import general_rows
from app.models.item import Item
from app.models.item_history import (
    CONSUMPTION_ACTIONS,
    DISPOSAL_ACTIONS,
    ItemHistory,
)
from app.models.stock_valuation_layer import StockValuationLayer

from .outflows import layer_left_as, left_as


async def outflow_value_by_item_async(
    db: AsyncSession,
    organization_id: UUID,
    date_from: datetime,
    reasons: tuple[str, ...],
    hidden_tags: set[str] | None = None,
) -> dict[UUID, Decimal]:
    """``{item_id: value}`` for the outflows since *date_from* that count as
    *reasons*.

    Keyed by record, not product template, so no value has to be apportioned
    across records sharing one. Values stay ``Decimal`` until the report is
    built.

    *hidden_tags* leaves out the records a vertical module claims, for a report
    that sums the whole answer.
    """
    costs = await outflow_cost_by_item_async(
        db, organization_id, date_from, reasons, hidden_tags
    )
    return {item_id: value for item_id, (value, _) in costs.items()}


async def outflow_cost_by_item_async(
    db: AsyncSession,
    organization_id: UUID,
    date_from: datetime,
    reasons: tuple[str, ...],
    hidden_tags: set[str] | None = None,
) -> dict[UUID, tuple[Decimal, bool]]:
    """:func:`outflow_value_by_item_async`, each value with whether it is the
    whole cost: False where a layer of the record carries no known cost.

    A receipt reversing an outflow (see
    ``ValuationService.record_receipt_by_id_async``) is subtracted, at the cost
    the goods came back at (a later revaluation does not count), and only while
    the outflow it reverses is in the window too.
    """
    module_records = (
        StockValuationLayer.item_id.not_in(
            select(Item.id).where(
                Item.organization_id == organization_id, ~general_rows(hidden_tags)
            )
        )
        if hidden_tags
        else true()
    )
    outflow = aliased(StockValuationLayer)
    reversed_outflow = (
        exists()
        .where(
            outflow.organization_id == organization_id,
            outflow.direction == 'OUT',
            outflow.item_id == StockValuationLayer.item_id,
            outflow.reason.in_(reasons),
            outflow.created_at >= date_from,
            outflow.carries_a_cost,
        )
        .correlate(StockValuationLayer)
    )
    returned_at = case(
        (
            StockValuationLayer.revalued_at.is_not(None),
            func.round(
                StockValuationLayer.quantity * StockValuationLayer.unit_cost_before, 2
            ),
        ),
        else_=StockValuationLayer.total_value,
    )
    rows = await db.execute(
        select(
            StockValuationLayer.item_id,
            func.sum(
                case(
                    (
                        StockValuationLayer.direction == 'OUT',
                        StockValuationLayer.total_value,
                    ),
                    else_=-returned_at,
                )
            ),
            func.bool_and(StockValuationLayer.carries_a_cost),
        )
        .where(
            StockValuationLayer.organization_id == organization_id,
            StockValuationLayer.item_id.is_not(None),
            StockValuationLayer.created_at >= date_from,
            module_records,
            or_(
                and_(
                    StockValuationLayer.direction == 'OUT',
                    layer_left_as(organization_id, reasons),
                ),
                and_(
                    StockValuationLayer.direction == 'IN',
                    StockValuationLayer.reason.in_(reasons),
                    StockValuationLayer.carries_a_cost,
                    reversed_outflow,
                ),
            ),
        )
        .group_by(StockValuationLayer.item_id)
    )
    return {
        item_id: (total or Decimal('0'), bool(whole))
        for item_id, total, whole in rows.all()
        if item_id is not None
    }


async def consumed_value_by_item_async(
    db: AsyncSession, organization_id: UUID, date_from: datetime
) -> dict[UUID, Decimal]:
    """Value of stock used up, per record."""
    return await outflow_value_by_item_async(
        db, organization_id, date_from, CONSUMPTION_ACTIONS
    )


async def wasted_value_by_item_async(
    db: AsyncSession,
    organization_id: UUID,
    date_from: datetime,
    hidden_tags: set[str] | None = None,
) -> dict[UUID, Decimal]:
    """Value of stock thrown away, per record."""
    return await outflow_value_by_item_async(
        db, organization_id, date_from, DISPOSAL_ACTIONS, hidden_tags
    )


async def window_is_valued_async(
    db: AsyncSession, organization_id: UUID, date_from: datetime
) -> bool:
    """Whether every outflow in this window has a price beside it.

    An empty sum cannot tell "nothing was thrown away" from "not priced". An
    outflow of a record with a product template and no priced outgoing layer
    (older than the ledger's outgoing half, or no cost basis) leaves the total
    short by an unknown amount. Records with no template are ignored: they are
    never priced.
    """
    outflow_items = set(
        (
            await db.scalars(
                # Distinct records: the window may hold thousands of events.
                select(ItemHistory.item_id)
                .distinct()
                .join(Item, ItemHistory.item_id == Item.id)
                .where(
                    ItemHistory.organization_id == organization_id,
                    Item.organization_id == organization_id,
                    Item.template_id.is_not(None),
                    left_as(CONSUMPTION_ACTIONS + DISPOSAL_ACTIONS),
                    ItemHistory.created_at >= date_from,
                )
            )
        ).all()
    )
    if not outflow_items:
        # Nothing left the shelves: a fact, not a gap.
        return True

    priced = set(
        (
            await db.scalars(
                select(StockValuationLayer.item_id).where(
                    StockValuationLayer.organization_id == organization_id,
                    StockValuationLayer.direction == 'OUT',
                    StockValuationLayer.item_id.in_(outflow_items),
                    StockValuationLayer.created_at >= date_from,
                    # An uncovered outflow, or one draining unpriced stock, also
                    # posts a layer; its value is not known.
                    StockValuationLayer.carries_a_cost,
                )
            )
        ).all()
    )
    return not (outflow_items - priced)
