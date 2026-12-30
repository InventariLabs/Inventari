"""A booking's prices: kept when it is made, and read back as figures.

Only the prices are stored. What they come to, the late fee and whether the booking is
paid are read from them, the booking's window and the times its units came back, so an
extension or a late return needs no second copy kept in step.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import UTC, datetime, tzinfo
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import acquire_advisory_lock
from app.core.module_sdk import get_current_lang
from app.core.public_api import core_api
from app.modules.equipment.equipment_api import EquipmentAssetDTO

from ._availability import Fleet, organization_today
from ._pricing import (
    RULE_FIELDS,
    DepositLine,
    Prices,
    Quote,
    days_of,
    deposit,
    late_days,
    money,
    periods,
    quote,
)
from .models import (
    RentalBooking,
    RentalBookingLine,
    RentalCharge,
    RentalPriceRule,
)
from .schemas import BookingLineIn
from .schemas_charges import (
    ChargeLine,
    ChargesSchema,
    CheckPriceLine,
    CheckPrices,
    CountedSchema,
    DepositState,
    LateFee,
    LateUnit,
    PricePeriod,
)

ZERO = Decimal('0.00')

#: The letters a quote's and an agreement's numbers start with, fixed when the
#: booking is made so a number never changes with the reader.
NUMBER_PREFIXES = {
    'en': ('Q', 'RA'),
    'pl': ('WY', 'UM'),
    'de': ('AN', 'MV'),
    'fr': ('DEV', 'CL'),
    'es': ('PR', 'CA'),
    'pt': ('OR', 'CA'),
}


@dataclass(frozen=True)
class PriceList:
    """The organization's rules, indexed by what each names."""

    by_model: dict[str, Prices]
    by_category: dict[UUID, Prices]

    def __bool__(self) -> bool:
        return bool(self.by_model or self.by_category)

    def for_line(
        self, fleet: Fleet, item_id: UUID | None, model: str | None
    ) -> Prices | None:
        """A model's price wins over its category's."""
        if item_id is not None:
            asset = fleet.named.get(item_id)
            model = asset.model if asset is not None else None
            categories = [asset.category_id] if asset is not None else []
        else:
            categories = sorted(
                {unit.category_id for unit in fleet.by_model.get(model, [])} - {None},
                key=str,
            )
        if model is not None and model in self.by_model:
            return self.by_model[model]
        return next(
            (
                self.by_category[category]
                for category in categories
                if category in self.by_category
            ),
            None,
        )


async def load_price_list(db: AsyncSession, org_id: UUID) -> PriceList:
    rules = (
        await db.scalars(
            select(RentalPriceRule).where(RentalPriceRule.organization_id == org_id)
        )
    ).all()
    prices = [
        (rule, Prices(**{name: getattr(rule, name) for name in RULE_FIELDS}))
        for rule in rules
    ]
    return PriceList(
        by_model={rule.model: p for rule, p in prices if rule.model is not None},
        by_category={
            rule.category_id: p for rule, p in prices if rule.category_id is not None
        },
    )


async def currency_of(db: AsyncSession, org_id: UUID) -> str | None:
    organization = await core_api.organizations.get_async(db, org_id)
    return organization.currency if organization is not None else None


async def keep_prices(
    db: AsyncSession,
    booking: RentalBooking,
    lines: list[RentalBookingLine],
    fleet: Fleet,
) -> RentalCharge | None:
    """Store what a new booking's lines cost today; ``None`` where none has a price."""
    org_id = booking.organization_id
    price_list = await load_price_list(db, org_id)
    if not price_list:
        return None
    found = {
        str(line.id): prices.stored()
        for line in lines
        if (prices := price_list.for_line(fleet, line.item_id, line.model))
    }
    if not found:
        return None
    year = (await organization_today(db, org_id))[0].year
    await acquire_advisory_lock(db, f'rentals:numbers:{org_id}')
    highest = await db.scalar(
        select(func.max(RentalCharge.number_seq)).where(
            RentalCharge.organization_id == org_id,
            RentalCharge.number_year == year,
        )
    )
    seq = (highest or 0) + 1
    quote_prefix, agreement_prefix = NUMBER_PREFIXES.get(
        get_current_lang(), NUMBER_PREFIXES['en']
    )
    charge = RentalCharge(
        organization_id=org_id,
        booking_id=booking.id,
        currency=await currency_of(db, org_id),
        prices=found,
        number_year=year,
        number_seq=seq,
        quote_number=f'{quote_prefix}/{year}/{seq:04d}',
        agreement_number=f'{agreement_prefix}/{year}/{seq:04d}',
    )
    db.add(charge)
    await db.flush()
    return charge


def quoted_amount(
    prices: Prices | None,
    quantity: int,
    starts_at: datetime,
    ends_at: datetime,
    tz: tzinfo,
) -> tuple[Quote, Decimal | None]:
    """How the window counts for these prices, and what so many units come to."""
    quoted = quote(prices or Prices(), starts_at, ends_at, tz)
    if quoted.amount is None:
        return quoted, None
    return quoted, money(quoted.amount * quantity)


def sum_of_priced(amounts: list[Decimal | None]) -> Decimal | None:
    """The sum of the amounts there are, or ``None`` when nothing has a price."""
    parts = [amount for amount in amounts if amount is not None]
    return sum(parts, ZERO) if parts else None


async def preview_prices(
    db: AsyncSession,
    org_id: UUID,
    fleet: Fleet,
    lines: list[BookingLineIn],
    spans: list[tuple[int, int]],
    starts_at: datetime,
    ends_at: datetime,
) -> CheckPrices | None:
    """What a booking being made would cost, one entry per line the user added.

    ``lines`` are the expanded ones, ``spans`` the slice each submitted line owns: a
    kit is priced as the sum of its members.
    """
    price_list = await load_price_list(db, org_id)
    found = [price_list.for_line(fleet, line.item_id, line.model) for line in lines]
    if not any(found):
        return None
    tz = await core_api.organizations.timezone_async(db, org_id)
    lined = [
        quoted_amount(prices, line.quantity, starts_at, ends_at, tz)
        for prices, line in zip(found, lines, strict=True)
    ]
    quoted = [counted for counted, _ in lined]
    amounts = [amount for _, amount in lined]
    checked: list[CheckPriceLine] = []
    for index, (start, end) in enumerate(spans):
        counted = next(
            (q.counted for q in quoted[start:end] if q.amount is not None),
            quoted[start].counted,
        )
        checked.append(
            CheckPriceLine(
                index=index,
                counted=CountedSchema(**asdict(counted)),
                amount=sum_of_priced(amounts[start:end]),
            )
        )
    total = sum((amount or ZERO for amount in amounts), ZERO)
    priced = [prices or Prices() for prices in found]
    return CheckPrices(
        currency=await currency_of(db, org_id),
        lines=checked,
        days=days_of(starts_at, ends_at, tz),
        total=total,
        deposit=deposit(
            [
                DepositLine(prices, line.quantity, amount or ZERO)
                for prices, line, amount in zip(priced, lines, amounts, strict=True)
            ],
            total,
        ),
        deposit_percent=shared_percent(priced),
    )


async def load_charge(
    db: AsyncSession, org_id: UUID, booking_id: UUID
) -> RentalCharge | None:
    result = await db.execute(
        select(RentalCharge)
        .where(
            RentalCharge.booking_id == booking_id,
            RentalCharge.organization_id == org_id,
        )
        .execution_options(populate_existing=True)
    )
    return result.scalars().first()


async def load_charges(
    db: AsyncSession, org_id: UUID, booking_ids: list[UUID]
) -> dict[UUID, RentalCharge]:
    """The charges of the priced bookings among *booking_ids*, by booking."""
    if not booking_ids:
        return {}
    rows = await db.scalars(
        select(RentalCharge).where(
            RentalCharge.organization_id == org_id,
            RentalCharge.booking_id.in_(booking_ids),
        )
    )
    return {charge.booking_id: charge for charge in rows}


def line_name(line: RentalBookingLine, assets: dict[UUID, EquipmentAssetDTO]) -> str:
    if line.item_id is None:
        return line.model or line.kit_name or '—'
    asset = assets.get(line.item_id)
    return asset.name if asset is not None else '—'


@dataclass(frozen=True)
class LineFigure:
    line: RentalBookingLine
    prices: Prices
    quote: Quote

    @property
    def amount(self) -> Decimal | None:
        if self.quote.amount is None:
            return None
        return money(self.quote.amount * self.line.quantity)


@dataclass(frozen=True)
class Figures:
    """What a priced booking comes to at one instant."""

    lines: list[LineFigure]
    days: int
    computed_total: Decimal
    total: Decimal
    late: LateFee | None
    due: Decimal
    paid: bool
    deposit: Decimal
    deposit_percent: Decimal | None


def shared_percent(prices: list[Prices]) -> Decimal | None:
    percents = {p.deposit_percent for p in prices}
    return percents.pop() if len(percents) == 1 else None


def _late_fee(
    booking: RentalBooking,
    prices: dict[UUID, Prices],
    assets: dict[UUID, EquipmentAssetDTO],
    now: datetime,
    tz: tzinfo,
) -> LateFee | None:
    if booking.status not in ('PICKED_UP', 'RETURNED'):
        return None
    units: list[LateUnit] = []
    for unit in booking.units:
        line_prices = prices.get(unit.line_id)
        if line_prices is None or not line_prices.late_fee:
            continue
        days = late_days(booking.ends_at, unit.returned_at or now, tz)
        if not days:
            continue
        asset = assets.get(unit.item_id)
        units.append(
            LateUnit(
                line_id=unit.line_id,
                name=asset.name if asset is not None else '—',
                days=days,
                per_day=line_prices.late_fee,
                amount=money(line_prices.late_fee * days),
            )
        )
    if not units:
        return None
    return LateFee(
        amount=sum((unit.amount for unit in units), ZERO),
        days=max(unit.days for unit in units),
        units=units,
    )


def figures(
    charge: RentalCharge,
    booking: RentalBooking,
    assets: dict[UUID, EquipmentAssetDTO],
    tz: tzinfo,
    now: datetime | None = None,
) -> Figures:
    now = now or datetime.now(UTC)
    prices = {
        UUID(line_id): Prices.from_stored(stored)
        for line_id, stored in charge.prices.items()
    }
    lines = [
        LineFigure(
            line,
            prices.get(line.id, Prices()),
            quote(
                prices.get(line.id, Prices()), booking.starts_at, booking.ends_at, tz
            ),
        )
        for line in booking.lines
    ]
    computed = sum((line.amount or ZERO for line in lines), ZERO)
    total = computed if charge.manual_total is None else money(charge.manual_total)
    late = _late_fee(booking, prices, assets, now, tz)
    due = total
    if late is not None and charge.late_cancelled_at is None:
        due += late.amount
    paid = due == 0 or (
        charge.paid_at is not None and (charge.paid_amount or ZERO) >= due
    )
    return Figures(
        lines=lines,
        days=days_of(booking.starts_at, booking.ends_at, tz),
        computed_total=computed,
        total=total,
        late=late,
        due=due,
        paid=paid,
        deposit=deposit(
            [
                DepositLine(line.prices, line.line.quantity, line.amount or ZERO)
                for line in lines
            ],
            total,
        ),
        deposit_percent=shared_percent([line.prices for line in lines]),
    )


def settle(
    charge: RentalCharge,
    booking: RentalBooking,
    assets: dict[UUID, EquipmentAssetDTO],
    tz: tzinfo,
) -> None:
    """Erase the borrower's document number once nothing is left to settle.

    That is: everything is back, the rental is paid and no deposit is still held.
    """
    if charge.document_number is None or booking.status != 'RETURNED':
        return
    holds_deposit = (
        charge.deposit_held is not None and charge.deposit_returned_at is None
    )
    if not holds_deposit and figures(charge, booking, assets, tz).paid:
        charge.document_number = None


async def settle_booking(
    db: AsyncSession,
    booking: RentalBooking,
    assets: dict[UUID, EquipmentAssetDTO],
) -> None:
    charge = await load_charge(db, booking.organization_id, booking.id)
    if charge is not None:
        tz = await core_api.organizations.timezone_async(db, booking.organization_id)
        settle(charge, booking, assets, tz)
        await db.flush()


def _moved_since_confirmation(charge: RentalCharge, now: Figures, ends: str) -> bool:
    confirmed = charge.confirmed_content
    if not confirmed:
        return False
    return confirmed['ends_at'] != ends or Decimal(confirmed['total']) != now.total


async def _names(db: AsyncSession, org_id: UUID, ids: set[UUID]) -> dict[UUID, str]:
    if not ids:
        return {}
    profiles = await core_api.users.get_by_ids_async(db, org_id, list(ids))
    return {profile.id: profile.full_name or profile.email for profile in profiles}


async def charges_schema(
    db: AsyncSession,
    booking: RentalBooking,
    charge: RentalCharge,
    assets: dict[UUID, EquipmentAssetDTO],
) -> ChargesSchema:
    tz = await core_api.organizations.timezone_async(db, booking.organization_id)
    now = figures(charge, booking, assets, tz)
    people = await _names(
        db,
        booking.organization_id,
        {
            user_id
            for user_id in (
                charge.paid_by,
                charge.deposit_taken_by,
                charge.deposit_returned_by,
                charge.late_cancelled_by,
            )
            if user_id is not None
        },
    )

    def who(user_id: UUID | None) -> str | None:
        return people.get(user_id) if user_id is not None else None

    late = now.late
    if late is not None and charge.late_cancelled_at is not None:
        late = late.model_copy(
            update={
                'cancelled_at': charge.late_cancelled_at,
                'cancelled_by_name': who(charge.late_cancelled_by),
                'cancel_reason': charge.late_cancel_reason,
            }
        )
    state = None
    if now.deposit or charge.deposit_held is not None:
        state = DepositState(
            expected=now.deposit,
            percent=now.deposit_percent,
            held=charge.deposit_held,
            taken_at=charge.deposit_taken_at,
            taken_by_name=who(charge.deposit_taken_by),
            returned=charge.deposit_returned,
            returned_at=charge.deposit_returned_at,
            returned_by_name=who(charge.deposit_returned_by),
            kept_reason=charge.deposit_kept_reason,
        )
    marked = now.paid and charge.paid_at is not None
    return ChargesSchema(
        currency=charge.currency,
        lines=[
            ChargeLine(
                line_id=line.line.id,
                name=line_name(line.line, assets),
                quantity=line.line.quantity,
                counted=CountedSchema(**asdict(line.quote.counted)),
                periods=[
                    PricePeriod(
                        unit=period.unit,
                        count=period.count,
                        price=money(period.price * line.line.quantity),
                    )
                    for period in periods(line.prices, line.quote)
                ],
                amount=line.amount,
            )
            for line in now.lines
        ],
        days=now.days,
        computed_total=now.computed_total,
        manual_total=charge.manual_total,
        manual_reason=charge.manual_reason,
        total=now.total,
        late_fee=late,
        due=now.due,
        paid=now.paid,
        paid_at=charge.paid_at if marked else None,
        paid_by_name=who(charge.paid_by) if marked else None,
        deposit=state,
        quote_number=charge.quote_number,
        agreement_number=charge.agreement_number,
        issued_at=charge.created_at,
        additional_terms=charge.additional_terms,
        link_sent_at=charge.link_sent_at,
        link_sent_to=charge.link_sent_to,
        confirmed_at=charge.confirmed_at,
        changed_since_confirmation=_moved_since_confirmation(
            charge, now, booking.ends_at.isoformat()
        ),
        problem_message=charge.problem_message,
        problem_at=charge.problem_at,
    )
