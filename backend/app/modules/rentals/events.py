"""Events the rentals module announces, and the pass that finds late bookings.

Each event is emitted in the transaction of the write it announces, so a
refused or rolled-back write announces nothing. The payload names the booking,
its window, its borrower (never the e-mail) and its lines; a hand-out and a
return add the units they moved. ``equipment.checkout`` and ``equipment.checkin``
still fire once per unit from the equipment module.
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts.events import (
    RentalBookingExtendedPayload,
    RentalBookingPayload,
    RentalUnitsPayload,
)
from app.core.public_api import core_api

from .models import RentalBooking, RentalBookingLine


class RentalEvent(StrEnum):
    BOOKING_CREATED = 'rentals.booking_created'
    BOOKING_CANCELLED = 'rentals.booking_cancelled'
    BOOKING_EXTENDED = 'rentals.booking_extended'
    PICKED_UP = 'rentals.picked_up'
    RETURNED = 'rentals.returned'
    OVERDUE = 'rentals.overdue'


#: Event, payload contract: what the module declares in ``on_startup``.
CONTRACTS: tuple[tuple[RentalEvent, type[RentalBookingPayload]], ...] = (
    (RentalEvent.BOOKING_CREATED, RentalBookingPayload),
    (RentalEvent.BOOKING_CANCELLED, RentalBookingPayload),
    (RentalEvent.BOOKING_EXTENDED, RentalBookingExtendedPayload),
    (RentalEvent.PICKED_UP, RentalUnitsPayload),
    (RentalEvent.RETURNED, RentalUnitsPayload),
    (RentalEvent.OVERDUE, RentalBookingPayload),
)


def register_event_payloads() -> None:
    """Declare this module's event payload contracts, each with its description."""
    for event, model in CONTRACTS:
        core_api.events.register_payload(event.value, model, f'event.{event.value}')


def _text(value: UUID | None) -> str | None:
    return None if value is None else str(value)


def _line(line: RentalBookingLine) -> dict[str, object]:
    return {
        'item_id': _text(line.item_id),
        'model': line.model,
        'quantity': line.quantity,
        'kit_id': _text(line.kit_id),
    }


def _booking_fields(booking: RentalBooking, user_id: UUID | None) -> dict[str, object]:
    return {
        'organization_id': str(booking.organization_id),
        'booking_id': str(booking.id),
        'status': booking.status,
        'starts_at': booking.starts_at.isoformat(),
        'ends_at': booking.ends_at.isoformat(),
        'borrower_name': booking.borrower_name,
        'borrower_partner_id': _text(booking.borrower_partner_id),
        'borrower_user_id': _text(booking.borrower_user_id),
        'lines': [_line(line) for line in booking.lines],
        'user_id': _text(user_id),
    }


async def announce(
    db: AsyncSession,
    event: RentalEvent,
    booking: RentalBooking,
    user_id: UUID | None = None,
    **extra: object,
) -> None:
    """Emit *event* about *booking* in the caller's transaction.

    The booking is the one read after the write, with its lines loaded;
    *extra* carries what a payload adds to the common fields.
    """
    await core_api.events.emit_transactional_async(
        db, event.value, {**_booking_fields(booking, user_id), **extra}
    )


def unit_fields(units: list[tuple[UUID, str | None]]) -> list[dict[str, object]]:
    """Units as a payload names them: the asset, and how it came back."""
    return [
        {'item_id': str(item_id), **({'condition': condition} if condition else {})}
        for item_id, condition in units
    ]


async def announce_overdue_async(db: AsyncSession, org_id: UUID, now: datetime) -> int:
    """Announce each handed-out booking that is past its end, once.

    The marker on the booking is written in the same transaction as the
    event, so a later pass finds it already announced; a booking another pass
    holds is left to that pass. Answers how many were announced.
    """
    late = (
        (
            await db.execute(
                select(RentalBooking)
                .options(selectinload(RentalBooking.lines))
                .where(
                    RentalBooking.organization_id == org_id,
                    RentalBooking.status == 'PICKED_UP',
                    RentalBooking.ends_at < now,
                    RentalBooking.overdue_announced_at.is_(None),
                )
                .with_for_update(of=RentalBooking, skip_locked=True)
            )
        )
        .scalars()
        .all()
    )
    for booking in late:
        booking.overdue_announced_at = now
        await announce(db, RentalEvent.OVERDUE, booking)
    await db.flush()
    return len(late)
