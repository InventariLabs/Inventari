"""Stock reconciliation read-model.

Two pairs that can disagree are compared (ADR-022):

- The shelf against the movement ledger. Shelves hydrated by older code carry a
  gap (a first quant with the full quantity, its movement with only the delta),
  measured rather than assumed.
- The cost layers against the shelf, in quantity only: unpriced stock has a
  layer too (``average`` or ``unknown``).

"The shelf" is the records' view (``stock_quants_from_records``). A scheduled job
(``app.services.reconciliation_job``) runs this and alerts the organization's
admins when a figure changes.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import CTE, Select, and_, func, select, text, true
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ReconciliationDTO
from app.core.money import quantise
from app.models.item import Item
from app.models.stock_ledger_total import StockLedgerTotal
from app.models.stock_quants_from_records import stock_quants_from_records
from app.models.stock_valuation_layer import StockValuationLayer

_ZERO = Decimal('0')

#: ``work_mem`` for the report's aggregates (see :func:`get_reconciliation_async`).
_WORK_MEM = '64MB'

# Any difference at all: both sides are exact decimals, so a threshold would only
# hide the smallest real drift.
_DRIFT_EPSILON = Decimal('0')


async def get_reconciliation_async(
    db: AsyncSession, organization_id: UUID
) -> ReconciliationDTO:
    """The shelf against the movement ledger and against the cost layers.

    ``items_scanned`` counts the live records on a product card, the rows the
    shelf is summed from.

    Compared in the database: in Python, 100 000 products (hundreds of thousands
    of groups) would take 17–25 s and memory would grow with the organization.
    """
    # At the default 16 MB each hash aggregate spills to disk (2.1 s against
    # 1.2 s at 100 000 products). The setting lasts for the transaction and is a
    # ceiling, not a reservation.
    await db.execute(text(f"SET LOCAL work_mem = '{_WORK_MEM}'"))
    shelf = _shelf_totals(organization_id)
    # One statement, so the shelf's sums are computed once for both pairs.
    ledger_pair = _drift_of(
        shelf, _ledger_totals(organization_id), 'template_id', 'location_id'
    ).subquery('ledger_pair')
    layer_pair = _drift_of(
        _shelf_by_template(shelf), _layer_totals(organization_id), 'template_id'
    ).subquery('layer_pair')
    quant_move_count, quant_move_total, layer_quant_count, layer_quant_total = (
        await db.execute(
            select(
                ledger_pair.c.drifted,
                ledger_pair.c.total,
                layer_pair.c.drifted,
                layer_pair.c.total,
            ).select_from(
                # The product of two one-row aggregates is meant; saying so
                # keeps SQLAlchemy from warning.
                ledger_pair.join(layer_pair, true())
            )
        )
    ).one()
    scanned = await db.scalar(
        select(func.count())
        .select_from(Item)
        .where(
            Item.organization_id == organization_id,
            Item.is_deleted.is_(False),
            Item.template_id.is_not(None),
        )
    )

    return ReconciliationDTO(
        items_scanned=scanned or 0,
        quant_move_drift_count=quant_move_count,
        quant_move_drift_total=quantise(quant_move_total, 3),
        layer_quant_drift_count=layer_quant_count,
        layer_quant_drift_total=quantise(layer_quant_total, 3),
    )


def _shelf_totals(organization_id: UUID) -> CTE:
    """Sum of on-hand quantity per ``(template, location)``, as the records tell it.

    Shelves only: the ledger moves stock between shelves, so a record on none
    would be an unexplainable gap (``items.storage_location_id`` is NOT NULL
    today).
    """
    view = stock_quants_from_records
    return (
        select(
            view.c.product_template_id.label('template_id'),
            view.c.storage_location_id.label('location_id'),
            func.sum(view.c.quantity).label('total'),
        )
        .where(
            view.c.organization_id == organization_id,
            view.c.storage_location_id.is_not(None),
        )
        .group_by(view.c.product_template_id, view.c.storage_location_id)
        .cte('shelf')
    )


def _drift_of(left: CTE, right: CTE, *keys: str) -> Select[Any]:
    """How many keys the two sums disagree on, and by how much in all.

    The join is full; a key one side lacks counts as zero there.
    """
    on = and_(*(left.c[key] == right.c[key] for key in keys))
    delta = func.coalesce(left.c.total, _ZERO) - func.coalesce(right.c.total, _ZERO)
    return (
        select(
            func.count().label('drifted'),
            func.coalesce(func.sum(func.abs(delta)), _ZERO).label('total'),
        )
        .select_from(left.join(right, on, full=True))
        .where(func.abs(delta) > _DRIFT_EPSILON)
    )


def _ledger_totals(organization_id: UUID) -> CTE:
    """What the movement ledger nets to per ``(template, location)``.

    A gap from older hydration is expected (see the module docstring); watch for
    one that grows. The net is whole-history, as it is compared with current
    stock, and is read from ``stock_ledger_totals`` (kept by the ledger's
    triggers) so the cost does not grow with the ledger.
    """
    totals = StockLedgerTotal
    return (
        select(
            totals.product_template_id.label('template_id'),
            totals.storage_location_id.label('location_id'),
            totals.quantity.label('total'),
        )
        .where(totals.organization_id == organization_id)
        .cte('ledger')
    )


def _shelf_by_template(shelf: CTE) -> CTE:
    """The shelf summed over its locations, per template."""
    return (
        select(shelf.c.template_id, func.sum(shelf.c.total).label('total'))
        .group_by(shelf.c.template_id)
        .cte('shelf_by_template')
    )


def _layer_totals(organization_id: UUID) -> CTE:
    """What the cost layers still hold, per template.

    Every arrival carries a layer, priced or not, so this pair compares
    quantities only and cannot see stock without a price.
    """
    return (
        select(
            StockValuationLayer.product_template_id.label('template_id'),
            func.sum(StockValuationLayer.remaining_qty).label('total'),
        )
        .where(
            StockValuationLayer.organization_id == organization_id,
            StockValuationLayer.direction == 'IN',
        )
        .group_by(StockValuationLayer.product_template_id)
        .cte('layers')
    )
