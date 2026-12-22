"""What the stock that left was worth, read from the ledger.

The value of what left comes from the valuation ledger, not from
``ItemHistory.changes``: the consume and discard path records ``{qty, old,
reason, notes}`` there, and no cost keys, so a figure read from those keys
could only be zero. The value comes from where an ERP keeps it. Every outflow posts a
``StockValuationLayer`` with ``direction='OUT'``, priced at the rate in force
at that moment and never recomputed, so a report about March says the same
thing in December.

Two consequences worth stating plainly, because they are the price of a
figure that does not move:

* Outflows recorded before the ledger's outgoing half existed have no layer.
  They are unknown, not zero — see ``window_is_valued_async``.
* A record with no product template has no layer either, since valuation is
  kept per template. Its quantity still counts; its value cannot.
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

    Keyed by the record the stock left rather than by its product template,
    so a report can name a product without apportioning one template's value
    across the several records that share it.

    Exact all the way. The sum comes out of the ledger as a ``Decimal`` and
    stays one until the edge where the report is built, so
    every total on top of it is accumulated in decimal, not in binary floats.
    It becomes a float once, at that edge.

    *hidden_tags* leaves out the records a vertical module claims, for a
    report that sums the whole answer rather than the records it lists.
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

    A receipt that reverses an outflow names the record and the reason it
    gave back (see ``ValuationService.record_receipt_by_id_async``). It is
    subtracted from that record's total, so a use or a disposal taken back
    leaves the same figure as if it had never happened. The subtraction
    stands only while the outflow it reverses is in the window too: a credit
    for an earlier window is not a negative disposal in this one. What the
    goods came back at is what counts: a cost put on them later is not part of
    what the outflow took.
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

    "Nothing was thrown away" and "we were not counting yet" are different
    answers, and an empty sum returns the same figure for both. A report that
    cannot tell them apart prints a confident 0.00 over a month of waste,
    which is the defect this module exists to end.

    They are told apart by looking, not by a configured cut-over date: an
    outflow whose record has a product template but no outgoing layer is one
    this ledger never priced — it happened before the outgoing half existed,
    or its product has no cost basis at all. Either way the total would be
    short by an unknown amount, so there is no total.

    Records with no template are left out of the question entirely: valuation
    is kept per template, so those were never going to be priced and their
    absence says nothing about the ledger.
    """
    outflow_items = set(
        (
            await db.scalars(
                # Distinct records, not every event: the question is asked
                # per record, and the window may hold thousands of events.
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
        # Nothing left the shelves, which is a fact, not a gap.
        return True

    priced = set(
        (
            await db.scalars(
                select(StockValuationLayer.item_id).where(
                    StockValuationLayer.organization_id == organization_id,
                    StockValuationLayer.direction == 'OUT',
                    StockValuationLayer.item_id.in_(outflow_items),
                    StockValuationLayer.created_at >= date_from,
                    # An outflow the layers could not cover posts a layer too,
                    # so that the move is in the books at all — but its value
                    # is not known, and counting it as priced would put a
                    # confident total over a figure that is short. So is one
                    # that drained stock nobody priced.
                    StockValuationLayer.carries_a_cost,
                )
            )
        ).all()
    )
    return not (outflow_items - priced)
