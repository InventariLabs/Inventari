"""Cross-location stock consumption for the maker module.

A run asks for an ingredient, not for a shelf, so the draw spans every location
the organization has. Core plans and posts it
(``core_api.stock.take_from_the_records_async``).
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api


@dataclass(frozen=True)
class ConsumptionRecord:
    """What a consumption took off one grain: a batch, on a shelf, of an owner."""

    storage_location_id: UUID
    lot_id: UUID | None
    consumed_qty: Decimal
    owner_id: UUID | None = None


async def consume_across_locations(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    quantity: Decimal,
    *,
    child_template: object | None = None,
    history_changes: dict[str, Any] | None = None,
    user_id: UUID,
    reference_id: UUID,
    location_id: UUID | None = None,
    lot_id: UUID | None = None,
) -> list[ConsumptionRecord]:
    """Consume ``quantity`` of a template from available stock.

    ``location_id`` must be the scope the caller's availability check judged:
    None draws on every location (GLOBAL), a location narrows the draw to
    that shelf. ``lot_id`` takes that batch and no other.

    Order and refusal are Core's: FEFO by earliest expiry or use-by date,
    FIFO by age otherwise, and a ``ValueError`` before anything is
    decremented when the whole request cannot be met.

    Consignment stock counts: the run consumes what is on the shelf, and
    whose goods they are is for the settlement.

    Core writes the item's history (*history_changes*, *user_id*) and one
    movement per shelf and batch, naming the run (*reference_id*).
    """
    # The carrier is usually a DTO without the strategy. Pass one only when it
    # is there: a default sent as an override would beat the template's own FEFO.
    return [
        ConsumptionRecord(
            storage_location_id=cast(UUID, taken.location_id),
            lot_id=taken.lot_id,
            consumed_qty=taken.consumed,
            owner_id=taken.owner_id,
        )
        for taken in await core_api.stock.take_from_the_records_async(
            db,
            organization_id,
            product_template_id,
            location_id,
            quantity,
            lot_id=lot_id,
            removal_strategy=getattr(child_template, 'removal_strategy', None),
            any_owner=True,
            history_changes=history_changes,
            user_id=user_id,
            reference_type='maker_production',
            reference_id=reference_id,
            # The last unit leaves the record in Consumed, off the products
            # list, as a record used up by hand does.
            file_when_emptied=True,
        )
    ]


def as_stock_keeps_it(
    flat: list[tuple[UUID, Decimal, str]],
) -> list[tuple[UUID, Decimal, str]]:
    """What a run takes of each line, at the precision stock is kept in.

    The records, the movements, the order lines and the cost ledger are all
    written with this number. A line that would round to nothing stays as it
    is, so that the draw refuses it instead of taking nothing.
    """
    return [
        (child_id, core_api.uoms.quantize(qty, None) or qty, unit)
        for child_id, qty, unit in flat
    ]


# architecture: allow_direct_db_access
# reason: CoreAPI stock.list_quants_async accepts one template per call; batched GROUP BY over the records view avoids catalog N+1
async def get_stock_totals(
    db: AsyncSession,
    organization_id: UUID,
    template_ids: list[UUID],
) -> dict[UUID, Decimal]:
    """Total on-hand quantity per product template; only positive totals."""
    from app.models.stock_quants_from_records import stock_quants_from_records

    view = stock_quants_from_records
    if not template_ids:
        return {}
    result = await db.execute(
        select(
            view.c.product_template_id,
            func.coalesce(func.sum(view.c.quantity), Decimal('0')),
        )
        .where(
            view.c.organization_id == organization_id,
            view.c.product_template_id.in_(template_ids),
        )
        .group_by(view.c.product_template_id)
    )
    totals: dict[UUID, Decimal] = {}
    for template_id, total in result.all():
        if total is not None and total > 0:
            totals[template_id] = total
    return totals
