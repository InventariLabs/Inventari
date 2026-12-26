"""What a step of a run must pass before it touches the stock."""

from __future__ import annotations

from datetime import date
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.public_api import core_api

from ._status_labels import RunStatusRejectionError
from .models import ProductionOrder


async def lock_order(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    *,
    expected: str = 'DRAFT',
    refusal: str = 'production_complete_not_draft',
) -> ProductionOrder:
    """Load the order FOR UPDATE and refuse anything that is not *expected*.

    The status guard is a read-modify-write, so concurrent completes must
    serialize. *refusal* is the sentence for the other statuses.
    """
    result = await db.execute(
        select(ProductionOrder)
        .where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrder.id == order_id,
        )
        .with_for_update()
    )
    order = result.scalar_one_or_none()
    if order is None:
        raise EntityNotFoundError(
            'production_order', f'Production order {order_id} not found'
        )
    if order.status != expected:
        # A double-tap on "complete" gets here, so the refusal names the status
        # in the reader's language.
        raise RunStatusRejectionError(refusal, status=order.status)
    return order


async def booking_day(
    db: AsyncSession, organization_id: UUID, day: date | None
) -> date:
    """The day a step of a run is booked on, and the period guard's verdict.

    The day named, else the organization's today, not the server's. Asked first,
    so a closed month refuses before any work is done.
    """
    run_day = day or await core_api.organizations.today_async(db, organization_id)
    await core_api.periods.check_not_closed_async(db, organization_id, run_day)
    return run_day


#: Named in full so the catalogue of refusal codes can read them.
_HELD_BACK_OUTPUT_REFUSALS = {
    'receiving': 'production_output_receiving',
    'quarantine': 'production_output_quarantine',
}


async def refuse_a_held_back_output(
    db: AsyncSession, organization_id: UUID, location_id: UUID
) -> None:
    """Refuse an output location goods are not kept in.

    Stock made in a receiving area or a quarantine would sit where picking does
    not look. Core names such places, the module that sets them apart says why.
    """
    reason = (await core_api.locations.held_back_async(db, organization_id)).get(
        location_id
    )
    if reason in _HELD_BACK_OUTPUT_REFUSALS:
        raise ServiceRejectionError(_HELD_BACK_OUTPUT_REFUSALS[reason])
