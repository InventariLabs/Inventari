"""What is done to a priced booking by hand: price, paid, deposit, late fee, terms.

Every act takes the booking's row lock first, so two of them, or one and a return,
never decide on the same figures. Nothing here moves money.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, tzinfo
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, UserContextDTO
from app.core.module_sdk import (
    ForbiddenException,
    ServiceRejectionError,
    get_current_lang,
)
from app.core.public_api import core_api

from ._agreement import set_additional_terms
from ._availability import load_fleet
from ._charges import Figures, figures, load_charge, settle
from ._pricing import money
from .models import RentalBooking, RentalCharge
from .schemas import BookingSchema
from .schemas_charges import DepositReturnIn, PriceIn
from .service import booking_schema, journal_booking, require_booking


@dataclass
class Priced:
    """A locked booking with its charge and the names of its units."""

    booking: RentalBooking
    charge: RentalCharge
    assets: dict
    tz: tzinfo

    @property
    def now(self) -> Figures:
        return figures(self.charge, self.booking, self.assets, self.tz)


async def load_priced(
    db: AsyncSession, org_id: UUID, booking_id: UUID, *, for_update: bool = True
) -> Priced:
    """The booking with its prices, its row locked unless it is only read."""
    booking = await require_booking(db, org_id, booking_id, for_update=for_update)
    charge = await load_charge(db, org_id, booking_id)
    if charge is None:
        raise ServiceRejectionError('rental_not_priced')
    return Priced(
        booking,
        charge,
        (await load_fleet(db, org_id)).named,
        await core_api.organizations.timezone_async(db, org_id),
    )


async def finish(
    db: AsyncSession,
    priced: Priced,
    user_id: UUID | None,
    action: str,
    **recorded: object,
) -> BookingSchema:
    """Erase a settled booking's document number, journal the act and answer it."""
    settle(priced.charge, priced.booking, priced.assets, priced.tz)
    await db.flush()
    await journal_booking(
        db,
        priced.booking,
        AuditAction.UPDATE,
        user_id,
        extra={'action': action, **recorded},
        assets=priced.assets,
    )
    return await booking_schema(db, priced.booking, priced.assets)


def _open(priced: Priced) -> None:
    if priced.booking.status == 'CANCELLED':
        raise ServiceRejectionError('rental_booking_cancelled')


async def set_price(
    db: AsyncSession, org_id: UUID, booking_id: UUID, data: PriceIn, user_id: UUID
) -> BookingSchema:
    priced = await load_priced(db, org_id, booking_id)
    _open(priced)
    previous = priced.now.total
    priced.charge.manual_total = data.manual_total
    priced.charge.manual_reason = data.reason if data.manual_total is not None else None
    total = priced.now.total
    return await finish(
        db,
        priced,
        user_id,
        'PRICE',
        previous=str(previous),
        amount=str(total),
        reason=priced.charge.manual_reason,
    )


async def mark_paid(
    db: AsyncSession, org_id: UUID, booking_id: UUID, user_id: UUID
) -> BookingSchema:
    priced = await load_priced(db, org_id, booking_id)
    _open(priced)
    now = priced.now
    if now.paid:
        return await booking_schema(db, priced.booking, priced.assets)
    priced.charge.paid_amount = now.due
    priced.charge.paid_at = datetime.now(UTC)
    priced.charge.paid_by = user_id
    return await finish(db, priced, user_id, 'PAID', amount=str(now.due))


async def unmark_paid(
    db: AsyncSession, org_id: UUID, booking_id: UUID, user_id: UUID
) -> BookingSchema:
    priced = await load_priced(db, org_id, booking_id)
    if priced.charge.paid_at is None:
        return await booking_schema(db, priced.booking, priced.assets)
    priced.charge.paid_amount = None
    priced.charge.paid_at = None
    priced.charge.paid_by = None
    return await finish(db, priced, user_id, 'UNPAID')


async def take_deposit(
    db: AsyncSession, org_id: UUID, booking_id: UUID, user_id: UUID
) -> BookingSchema:
    priced = await load_priced(db, org_id, booking_id)
    _open(priced)
    expected = priced.now.deposit
    if priced.charge.deposit_held is not None:
        raise ServiceRejectionError('rental_deposit_already_taken')
    if not expected:
        raise ServiceRejectionError('rental_deposit_none')
    priced.charge.deposit_held = expected
    priced.charge.deposit_taken_at = datetime.now(UTC)
    priced.charge.deposit_taken_by = user_id
    return await finish(db, priced, user_id, 'DEPOSIT_TAKEN', amount=str(expected))


async def return_deposit(
    db: AsyncSession,
    org_id: UUID,
    booking_id: UUID,
    data: DepositReturnIn,
    user_id: UUID,
) -> BookingSchema:
    priced = await load_priced(db, org_id, booking_id)
    held = priced.charge.deposit_held
    if held is None:
        raise ServiceRejectionError('rental_deposit_not_taken')
    if priced.charge.deposit_returned_at is not None:
        raise ServiceRejectionError('rental_deposit_already_returned')
    amount = money(data.amount)
    if amount > held:
        raise ServiceRejectionError('rental_deposit_return_too_much')
    kept: Decimal = held - amount
    if kept and data.reason is None:
        raise ServiceRejectionError('rental_deposit_kept_needs_reason')
    priced.charge.deposit_returned = amount
    priced.charge.deposit_returned_at = datetime.now(UTC)
    priced.charge.deposit_returned_by = user_id
    priced.charge.deposit_kept_reason = data.reason if kept else None
    return await finish(
        db,
        priced,
        user_id,
        'DEPOSIT_RETURNED',
        amount=str(amount),
        kept=str(money(kept)),
        reason=priced.charge.deposit_kept_reason,
    )


async def cancel_late_fee(
    db: AsyncSession,
    org_id: UUID,
    booking_id: UUID,
    reason: str,
    user: UserContextDTO,
) -> BookingSchema:
    """Only an administrator of the organization waives a late fee."""
    if user.role != 'admin':
        raise ForbiddenException(lang=get_current_lang())
    priced = await load_priced(db, org_id, booking_id)
    late = priced.now.late
    if late is None:
        raise ServiceRejectionError('rental_no_late_fee')
    if priced.charge.late_cancelled_at is not None:
        raise ServiceRejectionError('rental_late_fee_already_cancelled')
    priced.charge.late_cancel_reason = reason
    priced.charge.late_cancelled_at = datetime.now(UTC)
    priced.charge.late_cancelled_by = user.id
    return await finish(
        db,
        priced,
        user.id,
        'LATE_FEE_CANCELLED',
        amount=str(late.amount),
        reason=reason,
    )


async def set_terms_of_booking(
    db: AsyncSession, org_id: UUID, booking_id: UUID, body: str, user_id: UUID
) -> BookingSchema:
    priced = await load_priced(db, org_id, booking_id)
    _open(priced)
    if not await set_additional_terms(db, priced.charge, body):
        return await booking_schema(db, priced.booking, priced.assets)
    return await finish(db, priced, user_id, 'TERMS')
