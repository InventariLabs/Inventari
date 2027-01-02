"""Request and response shapes of the rentals module.

`BookingCheckRequest` answers the same conflicts a create would, and a refusal that
names what is in the way does so as data (`ConflictDetail`), not only as a sentence.
"""

from __future__ import annotations

from datetime import MAXYEAR, MINYEAR, UTC, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from app.core.module_sdk import ServiceRejectionError

from .schemas_charges import ChargesSchema, CheckPrices, Money

BookingStatus = Literal['RESERVED', 'PICKED_UP', 'RETURNED', 'CANCELLED']
Condition = Literal['GOOD', 'DAMAGED', 'NEEDS_REPAIR']
BlockSource = Literal['MANUAL', 'SERVICE']
#: A bookings list read as still to come (reserved or out) or as history.
BookingsWhen = Literal['upcoming', 'past']
BarKind = Literal[
    'reserved',
    'out',
    'late',
    'returned',
    'block',
    'maintenance',
    'out_of_use',
    'buffer',
]
BorrowerKind = Literal['partner', 'user', 'external']


def _read_as_utc(value: datetime) -> datetime:
    # Buffers and search windows are counted around a moment, so the calendar's
    # first and last years are left as room to count into.
    if value.year in (MINYEAR, MAXYEAR):
        raise ServiceRejectionError('value_out_of_range')
    return value if value.tzinfo else value.replace(tzinfo=UTC)


#: A moment a request names: one sent without a time zone is UTC.
RequestMoment = Annotated[datetime, AfterValidator(_read_as_utc)]


class BookingLineIn(BaseModel):
    """One thing a booking asks for: an asset, a model and a count, or a kit."""

    item_id: UUID | None = None
    model: str | None = Field(default=None, max_length=255)
    kit_id: UUID | None = None
    quantity: int = Field(default=1, ge=1, le=999)

    @model_validator(mode='after')
    def _one_kind(self) -> BookingLineIn:
        named = sum(
            value is not None for value in (self.item_id, self.model, self.kit_id)
        )
        if named != 1:
            raise ServiceRejectionError('rental_line_names_one_kind')
        if self.item_id is not None and self.quantity != 1:
            raise ServiceRejectionError('rental_asset_line_quantity')
        if self.kit_id is not None and self.quantity != 1:
            raise ServiceRejectionError('rental_kit_line_quantity')
        if self.model is not None:
            self.model = self.model.strip()
            if not self.model:
                raise ServiceRejectionError('rental_model_line_needs_model')
        return self


class BookingCreate(BaseModel):
    borrower_partner_id: UUID | None = None
    borrower_user_id: UUID | None = None
    borrower_name: str | None = Field(default=None, max_length=255)
    borrower_email: str | None = Field(default=None, max_length=255)

    starts_at: RequestMoment
    ends_at: RequestMoment
    note: str | None = Field(default=None, max_length=2000)
    lines: list[BookingLineIn] = Field(..., min_length=1)
    #: A price set by hand instead of the computed one, and why.
    manual_total: Money | None = None
    manual_reason: str | None = Field(default=None, max_length=500)
    #: The customer's request this booking accepts.
    request_id: UUID | None = None

    @model_validator(mode='after')
    def _a_hand_price_says_why(self) -> BookingCreate:
        self.manual_reason = (self.manual_reason or '').strip() or None
        if self.manual_total is None:
            self.manual_reason = None
        elif self.manual_reason is None:
            raise ServiceRejectionError('rental_price_needs_reason')
        return self

    @model_validator(mode='after')
    def _one_borrower_and_a_window(self) -> BookingCreate:
        kinds = sum(
            value is not None
            for value in (
                self.borrower_partner_id,
                self.borrower_user_id,
                self.borrower_name,
            )
        )
        if kinds != 1:
            raise ServiceRejectionError('rental_booking_needs_one_borrower')
        if self.borrower_name is not None and not self.borrower_name.strip():
            raise ServiceRejectionError('rental_borrower_needs_name')
        if self.ends_at <= self.starts_at:
            raise ServiceRejectionError('rental_window_order')
        # A unit named twice reads as free to both lines, but cannot be scanned twice.
        units = [line.item_id for line in self.lines if line.item_id is not None]
        if len(set(units)) != len(units):
            raise ServiceRejectionError('rental_unit_on_two_lines')
        return self


class ConflictDetail(BaseModel):
    """What stands in the way of a line, said unit by unit."""

    item_id: UUID | None = None
    item_name: str | None = None
    item_serial_number: str | None = None
    kind: str
    label: str
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    booking_id: UUID | None = None
    reason: str | None = None
    # When the unit is really held: from an early hand-out, and with no end while a loan
    # is late, because the return ends the hold.
    held_from: datetime | None = None
    held_until: datetime | None = None


class BlockedUnit(BaseModel):
    """A unit a hand-out cannot take, and what holds it."""

    item_id: UUID
    item_name: str
    item_serial_number: str | None = None
    reasons: list[ConflictDetail]


class FreeUnit(BaseModel):
    item_id: UUID
    name: str
    serial_number: str | None = None


class ServiceConflict(BaseModel):
    """A later booking a block would take its unit from, and the ways out.

    ``suggested_until`` is where the block would have to end to leave the booking alone,
    ``None`` for a unit returned damaged, whose repair has no end; ``free_units`` are
    the units the booking could move to. A model-line booking has no unit to move, so no
    line and no free units.
    """

    booking_id: UUID
    line_id: UUID | None = None
    borrower_name: str
    starts_at: datetime
    ends_at: datetime
    # When the unit is really held: from an early hand-out, with no end while a loan is
    # late.
    held_from: datetime | None = None
    held_until: datetime | None = None
    item_id: UUID
    item_name: str
    suggested_until: datetime | None = None
    free_units: list[FreeUnit] = Field(default_factory=list)


class WindowSuggestion(BaseModel):
    starts_at: datetime
    ends_at: datetime


class LineCheck(BaseModel):
    index: int
    ok: bool
    label: str
    requested: int
    available: int
    conflicts: list[ConflictDetail] = Field(default_factory=list)
    # The two ways out: fewer units, or the nearest window of the same length that fits.
    max_quantity: int = 0
    nearest_window: WindowSuggestion | None = None


class BookingCheckRequest(BaseModel):
    # The same body as a create, so the sheet sends one shape both times.
    starts_at: RequestMoment
    ends_at: RequestMoment
    lines: list[BookingLineIn] = Field(..., min_length=1)
    booking_id: UUID | None = None


class BookingCheckResponse(BaseModel):
    ok: bool
    lines: list[LineCheck]
    #: Set where at least one of the lines has a price.
    prices: CheckPrices | None = None


class UnitSchema(BaseModel):
    id: UUID
    item_id: UUID
    item_name: str
    model: str | None = None
    serial_number: str | None = None
    asset_tag: str | None = None
    assignment_id: UUID | None = None
    condition: Condition | None = None
    note: str | None = None
    returned_at: datetime | None = None
    is_out: bool = True


class LineSchema(BaseModel):
    id: UUID
    item_id: UUID | None = None
    item_name: str | None = None
    #: The marks a person finds the unit by, where the line books one unit.
    item_serial_number: str | None = None
    item_asset_tag: str | None = None
    item_label_code: str | None = None
    model: str | None = None
    quantity: int
    resolved_count: int
    kit_id: UUID | None = None
    kit_name: str | None = None
    #: The photo of the thing, or of a unit of the model.
    image_url: str | None = None
    units: list[UnitSchema] = Field(default_factory=list)


class BookingReturnUnit(BaseModel):
    """One unit a return brought back, with the condition it came in."""

    item_id: UUID | None = None
    item_name: str
    condition: Condition | None = None
    note: str | None = None


class BookingReturn(BaseModel):
    """One return of some units; a partial one leaves the booking out."""

    at: datetime
    user_name: str | None = None
    units: list[BookingReturnUnit] = Field(default_factory=list)


class BookingExtension(BaseModel):
    """One move of a booking's end, and the end it moved from."""

    at: datetime
    user_name: str | None = None
    previous_ends_at: datetime | None = None
    ends_at: datetime


class BookingMoneyEvent(BaseModel):
    """One thing done by hand, or by the client, about a booking's money and papers."""

    at: datetime
    user_name: str | None = None
    kind: Literal[
        'PRICE',
        'PAID',
        'UNPAID',
        'DEPOSIT_TAKEN',
        'DEPOSIT_RETURNED',
        'LATE_FEE_CANCELLED',
        'TERMS',
        'LINK_SENT',
        'AGREEMENT_CONFIRMED',
        'AGREEMENT_PROBLEM',
    ]
    amount: Decimal | None = None
    previous: Decimal | None = None
    #: The part of a deposit not given back.
    kept: Decimal | None = None
    reason: str | None = None


class BookingSchema(BaseModel):
    id: UUID
    status: BookingStatus
    # Derived, never stored: the window is past and the booking is out.
    is_late: bool
    # Whole minutes past the promised return.
    late_minutes: int
    borrower_kind: BorrowerKind
    borrower_partner_id: UUID | None = None
    borrower_user_id: UUID | None = None
    borrower_name: str
    borrower_email: str | None = None
    #: From the client's own card; a booking keeps no phone.
    borrower_phone: str | None = None
    starts_at: datetime
    ends_at: datetime
    note: str | None = None
    lines: list[LineSchema]
    created_at: datetime
    created_by_name: str | None = None
    can_pickup: bool
    can_return: bool
    can_cancel: bool
    can_extend: bool
    # A partly returned booking keeps its status and its late flag while any unit is
    # still out.
    returned_count: int = 0
    outstanding_count: int = 0
    # The journal holds the partial returns and the extensions.
    handed_out_at: datetime | None = None
    returned_at: datetime | None = None
    partial_returns: list[BookingReturn] = Field(default_factory=list)
    extensions: list[BookingExtension] = Field(default_factory=list)
    # Absent on a booking none of whose things had a price when it was made.
    charges: ChargesSchema | None = None
    money_events: list[BookingMoneyEvent] = Field(default_factory=list)


class BookingListRow(BaseModel):
    id: UUID
    status: BookingStatus
    is_late: bool
    late_minutes: int
    borrower_name: str
    borrower_kind: BorrowerKind
    borrower_partner_id: UUID | None = None
    starts_at: datetime
    ends_at: datetime
    units_count: int
    summary: str


class PickupRequest(BaseModel):
    # In scan order. A model line takes the units that match its model until its count
    # is met.
    item_ids: list[UUID] = Field(default_factory=list)
    #: The number of the document the borrower showed; kept only until settled.
    document_number: str | None = Field(default=None, max_length=100)


class ReturnUnitIn(BaseModel):
    unit_id: UUID
    condition: Condition
    note: str | None = Field(default=None, max_length=2000)
    service_reason: str | None = Field(default=None, max_length=2000)
    service_until: RequestMoment | None = None

    @model_validator(mode='after')
    def _service_has_a_reason_and_a_date(self) -> ReturnUnitIn:
        if self.condition != 'NEEDS_REPAIR':
            return self
        if not (self.service_reason or '').strip() or self.service_until is None:
            raise ServiceRejectionError('rental_service_needs_reason_and_date')
        # The block opens at the return, so an end before it would store an
        # inverted window and leave the unit bookable at once.
        if self.service_until <= datetime.now(UTC):
            raise ServiceRejectionError('rental_service_until_in_past')
        return self


class MoveIn(BaseModel):
    """Move a later booking of the returned unit to another unit of its model."""

    line_id: UUID
    from_item_id: UUID
    to_item_id: UUID


class ReturnRequest(BaseModel):
    units: list[ReturnUnitIn] = Field(..., min_length=1)
    moves: list[MoveIn] = Field(default_factory=list)
    # Return a damaged unit although later bookings stay on it; they cannot be handed
    # out until its repair is closed. It does not pass a service block, which can end
    # before the booking instead.
    leave_later_bookings: bool = False


class ExtendRequest(BaseModel):
    ends_at: RequestMoment


class BlockCreate(BaseModel):
    item_id: UUID
    starts_at: RequestMoment
    ends_at: RequestMoment
    reason: str = Field(..., min_length=1, max_length=2000)

    @model_validator(mode='after')
    def _ends_after_start(self) -> BlockCreate:
        if self.ends_at <= self.starts_at:
            raise ServiceRejectionError('rental_block_window_order')
        return self


class BlockUpdate(BaseModel):
    starts_at: RequestMoment
    ends_at: RequestMoment
    reason: str = Field(..., min_length=1, max_length=2000)

    @model_validator(mode='after')
    def _ends_after_start(self) -> BlockUpdate:
        if self.ends_at <= self.starts_at:
            raise ServiceRejectionError('rental_block_window_order')
        return self


class BlockSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    item_id: UUID
    item_name: str
    item_serial_number: str | None = None
    model: str | None = None
    starts_at: datetime
    ends_at: datetime
    reason: str
    source: BlockSource
    booking_id: UUID | None = None
    borrower_name: str | None = None
    created_at: datetime


class BufferRuleIn(BaseModel):
    model: str | None = Field(default=None, max_length=255)
    category_id: UUID | None = None
    hours_before: int = Field(default=0, ge=0, le=336)
    hours_after: int = Field(default=0, ge=0, le=336)

    @model_validator(mode='after')
    def _one_target(self) -> BufferRuleIn:
        if (self.model is None) == (self.category_id is None):
            raise ServiceRejectionError('rental_buffer_needs_one_target')
        if self.model is not None:
            self.model = self.model.strip()
            if not self.model:
                raise ServiceRejectionError('rental_buffer_needs_model')
        return self


class CategoryOption(BaseModel):
    id: UUID
    #: The catalogue code the display name is looked up by; `name` is the fallback.
    code: str | None = None
    name: str


class BufferRuleSchema(BaseModel):
    id: UUID
    model: str | None = None
    category_id: UUID | None = None
    category_code: str | None = None
    category_name: str | None = None
    hours_before: int
    hours_after: int


class AssetOption(BaseModel):
    id: UUID
    name: str
    model: str | None = None
    category_id: UUID | None = None
    category_code: str | None = None
    category_name: str | None = None
    status: str
    serial_number: str | None = None
    asset_tag: str | None = None
    barcode: str | None = None
    label_code: str | None = None


class ModelOption(BaseModel):
    model: str
    total_units: int


class BusyInterval(BaseModel):
    kind: BarKind
    starts_at: datetime
    ends_at: datetime
    label: str
    reason: str | None = None
    booking_id: UUID | None = None


class RentalAvailabilityResponse(BaseModel):
    item_id: UUID | None = None
    model: str | None = None
    starts_at: datetime
    ends_at: datetime
    total_units: int
    free_units: int
    busy: list[BusyInterval] = Field(default_factory=list)


class NearestWindowResponse(BaseModel):
    starts_at: datetime | None = None
    ends_at: datetime | None = None


class TodayMoney(BaseModel):
    """What a priced booking still asks of the person at the counter."""

    currency: str | None = None
    #: The rental, plus the late fee unless it was cancelled.
    due: Decimal
    paid: bool
    #: The part of ``due`` that is the late fee; absent where there is none to pay.
    late_fee: Decimal | None = None
    #: Asked for and not taken yet.
    deposit_to_take: Decimal | None = None
    #: Taken and not given back yet.
    deposit_held: Decimal | None = None
    agreement_confirmed: bool


class TodayItem(BaseModel):
    booking_id: UUID
    borrower_name: str
    what: str
    at: datetime
    until: datetime | None = None
    late_minutes: int = 0
    #: From the client's own card, for a late return only.
    phone: str | None = None
    #: One per unit, ``None`` for a thing without a photo; only the first few.
    pictures: list[str | None] = Field(default_factory=list)
    units_count: int = 0
    #: Absent on a booking without prices.
    money: TodayMoney | None = None


class InRepairItem(BaseModel):
    """A unit the register holds in repair, with no date it is back.

    It ends when the register closes it, so unlike a service block it has no end and no
    block id.
    """

    item_id: UUID
    item_name: str
    item_serial_number: str | None = None


class TodayResponse(BaseModel):
    date: datetime
    pickups_count: int
    returns_count: int
    late_count: int
    expired_count: int = 0
    late: list[TodayItem]
    pickups: list[TodayItem]
    returns: list[TodayItem]
    expired: list[TodayItem] = Field(default_factory=list)
    in_service: list[BlockSchema]
    in_repair: list[InRepairItem] = Field(default_factory=list)


class CalendarBar(BaseModel):
    kind: BarKind
    label: str
    starts_at: datetime
    ends_at: datetime
    booking_id: UUID | None = None


class CalendarUnit(BaseModel):
    item_id: UUID
    name: str
    serial_number: str | None = None
    asset_tag: str | None = None
    status: str
    bars: list[CalendarBar] = Field(default_factory=list)


class CalendarAnyUnit(BaseModel):
    booking_id: UUID
    borrower_name: str
    quantity: int
    starts_at: datetime
    ends_at: datetime
    status: str


class CalendarGroup(BaseModel):
    model: str | None = None
    total_units: int
    service_units: int
    units: list[CalendarUnit]
    any_unit: list[CalendarAnyUnit]


class CalendarResponse(BaseModel):
    starts_at: datetime
    ends_at: datetime
    groups: list[CalendarGroup]


class KitMemberIn(BaseModel):
    """One member of a kit: a specific asset, or a model and a count."""

    item_id: UUID | None = None
    model: str | None = Field(default=None, max_length=255)
    quantity: int = Field(default=1, ge=1, le=999)

    @model_validator(mode='after')
    def _one_kind(self) -> KitMemberIn:
        if (self.item_id is None) == (self.model is None):
            raise ServiceRejectionError('rental_kit_member_names_one_kind')
        if self.item_id is not None and self.quantity != 1:
            raise ServiceRejectionError('rental_asset_line_quantity')
        if self.model is not None:
            self.model = self.model.strip()
            if not self.model:
                raise ServiceRejectionError('rental_model_line_needs_model')
        return self


class KitCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    note: str | None = Field(default=None, max_length=2000)
    members: list[KitMemberIn] = Field(..., min_length=1)


class KitUpdate(KitCreate):
    pass


class KitMemberSchema(BaseModel):
    id: UUID
    item_id: UUID | None = None
    item_name: str | None = None
    model: str | None = None
    quantity: int


class KitSchema(BaseModel):
    id: UUID
    name: str
    code: str
    note: str | None = None
    members: list[KitMemberSchema] = Field(default_factory=list)
    created_at: datetime


class KitListRow(BaseModel):
    id: UUID
    name: str
    code: str
    note: str | None = None
    member_count: int
    summary: str
