"""Cancel, hand-out, return and extend decide on a booking's status under its row lock.

Each door runs while another transaction has changed the booking's status and
not committed yet. The door waits for that change and decides on the status it
left: a cancel that meets a hand-out in flight refuses, so no booking ends up
cancelled with its units out on loan, and a hand-out that meets a cancel in
flight opens no hand-out in the register.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.exceptions import ServiceRejectionError
from app.modules.equipment.models import EquipmentAssignment
from app.modules.rentals import service
from app.modules.rentals.models import RentalBooking
from app.modules.rentals.schemas import (
    BookingCreate,
    BookingLineIn,
    BookingSchema,
    ExtendRequest,
    PickupRequest,
    ReturnRequest,
    ReturnUnitIn,
)
from app.modules.rentals.tests.conftest import CommittedAsset
from tests.integration._held_row import meet_a_held_row

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.usefixtures('frozen_clock'),
]


async def _booking(db: AsyncSession, asset: CommittedAsset) -> BookingSchema:
    starts_at = datetime.now(UTC) + timedelta(days=1)
    booking = await service.create_booking(
        db,
        asset.org_id,
        BookingCreate(
            borrower_name='Anna Nowak',
            starts_at=starts_at,
            ends_at=starts_at + timedelta(days=2),
            lines=[BookingLineIn(item_id=asset.item_id)],
        ),
        UserContextDTO(id=asset.user_id, organization_id=asset.org_id),
    )
    await db.commit()
    return booking


async def _handed_out(db: AsyncSession, asset: CommittedAsset) -> BookingSchema:
    booking = await _booking(db, asset)
    handed_out = await service.pickup_booking(
        db,
        asset.org_id,
        booking.id,
        PickupRequest(item_ids=[asset.item_id]),
        asset.user_id,
    )
    await db.commit()
    return handed_out


def _status_set_to(booking: BookingSchema, status: str) -> Any:
    return (
        update(RentalBooking)
        .where(RentalBooking.id == booking.id)
        .values(status=status)
    )


async def _stored_status(db: AsyncSession, booking: BookingSchema) -> str | None:
    status: str | None = await db.scalar(
        select(RentalBooking.status)
        .where(RentalBooking.id == booking.id)
        .execution_options(populate_existing=True)
    )
    return status


async def _open_hand_outs(db: AsyncSession, asset: CommittedAsset) -> int:
    return int(
        await db.scalar(
            select(func.count())
            .select_from(EquipmentAssignment)
            .where(
                EquipmentAssignment.item_id == asset.item_id,
                EquipmentAssignment.checked_in_at.is_(None),
            )
        )
        or 0
    )


async def test_a_cancel_meeting_a_hand_out_in_flight_refuses(
    real_async_db_session: AsyncSession, one_projector: CommittedAsset
) -> None:
    db = real_async_db_session
    booking = await _booking(db, one_projector)

    async def cancel(session: AsyncSession) -> Any:
        return await service.cancel_booking(
            session, one_projector.org_id, booking.id, one_projector.user_id
        )

    outcome = await meet_a_held_row(_status_set_to(booking, 'PICKED_UP'), cancel)

    assert isinstance(outcome, ServiceRejectionError), outcome
    assert outcome.key == 'rental_cancel_not_reserved'
    assert await _stored_status(db, booking) == 'PICKED_UP'


async def test_a_hand_out_meeting_a_cancel_in_flight_opens_no_hand_out(
    real_async_db_session: AsyncSession, one_projector: CommittedAsset
) -> None:
    db = real_async_db_session
    booking = await _booking(db, one_projector)

    async def hand_out(session: AsyncSession) -> Any:
        return await service.pickup_booking(
            session,
            one_projector.org_id,
            booking.id,
            PickupRequest(item_ids=[one_projector.item_id]),
            one_projector.user_id,
        )

    outcome = await meet_a_held_row(_status_set_to(booking, 'CANCELLED'), hand_out)

    assert isinstance(outcome, ServiceRejectionError), outcome
    assert outcome.key == 'rental_pickup_not_reserved'
    assert await _stored_status(db, booking) == 'CANCELLED'
    assert await _open_hand_outs(db, one_projector) == 0


async def test_an_extension_meeting_a_cancel_in_flight_refuses(
    real_async_db_session: AsyncSession, one_projector: CommittedAsset
) -> None:
    db = real_async_db_session
    booking = await _booking(db, one_projector)

    async def extend(session: AsyncSession) -> Any:
        return await service.extend_booking(
            session,
            one_projector.org_id,
            booking.id,
            ExtendRequest(ends_at=booking.ends_at + timedelta(days=1)),
            one_projector.user_id,
        )

    outcome = await meet_a_held_row(_status_set_to(booking, 'CANCELLED'), extend)

    assert isinstance(outcome, ServiceRejectionError), outcome
    assert outcome.key == 'rental_extend_not_active'
    assert await _stored_status(db, booking) == 'CANCELLED'


async def test_a_return_meeting_a_return_in_flight_refuses(
    real_async_db_session: AsyncSession, one_projector: CommittedAsset
) -> None:
    db = real_async_db_session
    booking = await _handed_out(db, one_projector)
    unit_id = booking.lines[0].units[0].id

    async def take_back(session: AsyncSession) -> Any:
        return await service.return_booking(
            session,
            one_projector.org_id,
            booking.id,
            ReturnRequest(units=[ReturnUnitIn(unit_id=unit_id, condition='GOOD')]),
            one_projector.user_id,
        )

    outcome = await meet_a_held_row(_status_set_to(booking, 'RETURNED'), take_back)

    assert isinstance(outcome, ServiceRejectionError), outcome
    assert outcome.key == 'rental_return_not_picked_up'
    assert await _stored_status(db, booking) == 'RETURNED'
