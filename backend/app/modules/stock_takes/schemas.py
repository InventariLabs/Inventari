"""Pydantic schemas for the stock take module."""

from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from pydantic import (
    AliasPath,
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from app.core.exceptions import ServiceRejectionError
from app.schemas.validators import decimal_from_int_float

from .models import (
    FREE_TEXT_DISCREPANCY_CODE,
    CycleCountFrequency,
    CycleCountScope,
    StockTakeDiscrepancyCode,
    StockTakeStatus,
)

#: The largest value the numeric(10, 3) count columns hold, narrower than the
#: items table's QUANTITY_MAX. It is the ``le=`` of the input schemas only,
#: never of StockTakeItemBase, which the responses share: a read must not
#: refuse. The writers that take a caller's count check it too
#: (``refuse_a_count_the_column_cannot_hold``).
COUNTED_QUANTITY_MAX = Decimal('9999999.999')


class StockTakeCountRead(BaseModel):
    """One pass of counting over one row, as the screens read it."""

    sequence: int
    quantity: Decimal
    counted_at: datetime
    counted_by_name: str | None = Field(
        None, validation_alias=AliasPath('counter', 'full_name')
    )

    model_config = ConfigDict(from_attributes=True, populate_by_name=True)


class DiscrepancyReasonFields(BaseModel):
    """Why a counted quantity differs from what the system held.

    Reports count the code. The note says what the code cannot, and is required
    when the code is OTHER.
    """

    discrepancy_reason_code: StockTakeDiscrepancyCode | None = None
    discrepancy_reason: str | None = Field(
        default=None,
        max_length=255,
        description='What the code does not say (required when the code is OTHER)',
    )

    @model_validator(mode='after')
    def other_needs_a_note(self) -> 'DiscrepancyReasonFields':
        if (
            self.discrepancy_reason_code == FREE_TEXT_DISCREPANCY_CODE
            and not (self.discrepancy_reason or '').strip()
        ):
            raise ServiceRejectionError('discrepancy_reason_required')
        return self


class StockTakeItemBase(BaseModel):
    """Base schema for stock take items."""

    item_name: str = Field('', description='Product name')
    item_brand: str | None = None
    system_quantity: Decimal | None = None
    # No ``le=``: see COUNTED_QUANTITY_MAX.
    counted_quantity: Decimal | None = Field(
        None, ge=0, description='Counted quantity (0 or more)'
    )
    #: The shelf the row counts. On a surplus, where the goods were found (a
    #: record of them is opened there if none stands on it); left out, the
    #: shelf of the record named.
    location_id: UUID | None = None
    shelf_location: str | None = None
    notes: str | None = None
    assignee_id: UUID | None = None
    lot_id: UUID | None = None
    #: Tells apart two rows of one product on one shelf.
    lot_name: str | None = Field(None, validation_alias=AliasPath('lot', 'name'))
    discrepancy_reason_code: StockTakeDiscrepancyCode | None = None
    discrepancy_reason: str | None = None
    recount_requested: bool = False
    counts: list[StockTakeCountRead] = Field(default_factory=list)

    @field_validator('system_quantity', 'counted_quantity', mode='before')
    @classmethod
    def to_decimal(cls, v: Any) -> Any:
        return decimal_from_int_float(v)


class StockTakeItemCreate(StockTakeItemBase):
    """Schema for creating stock take items."""

    item_id: UUID | None = None
    counted_quantity: Decimal | None = Field(
        None,
        ge=0,
        le=COUNTED_QUANTITY_MAX,
        description='Counted quantity (0 or more)',
    )


class StockTakeItemUpdate(DiscrepancyReasonFields):
    """Schema for updating stock take items."""

    counted_quantity: Decimal | None = Field(None, ge=0, le=COUNTED_QUANTITY_MAX)
    shelf_location: str | None = None
    notes: str | None = None
    assignee_id: UUID | None = None
    lot_id: UUID | None = None

    @field_validator('counted_quantity', mode='before')
    @classmethod
    def to_decimal(cls, v: Any) -> Any:
        return decimal_from_int_float(v)


class RowAway(BaseModel):
    """What of a row's record is away from its shelf, and for whom."""

    #: Who or where has the record, when it is an asset that is out.
    out_with: str | None = None
    #: Picked for documents, or out: added to a count below the books.
    picked_quantity: Decimal = Decimal('0')
    picked_for: list[str] = Field(default_factory=list)
    #: Held for documents and answered for.
    held_quantity: Decimal = Decimal('0')
    held_for: list[str] = Field(default_factory=list)
    #: The answer: whether the held goods were among those counted.
    held_counted: bool | None = None
    #: How much of the held quantity was added to the count.
    held_added: Decimal = Decimal('0')
    #: Held for documents and waiting for the answer; zero asks nothing.
    ask_quantity: Decimal = Decimal('0')
    ask_for: list[str] = Field(default_factory=list)


class StockTakeItemResponse(StockTakeItemBase):
    """Response schema for stock take items."""

    id: UUID
    stock_take_id: UUID
    item_id: UUID | None = None
    #: Where the row's record stands, set only when the row was counted on
    #: another shelf (``location_id``).
    expected_location_id: UUID | None = None
    assignee_id: UUID | None = None
    lot_id: UUID | None = None
    is_discrepancy: int = 0
    #: Added to the number counted when the books are compared and written.
    away_quantity: Decimal = Decimal('0')
    away: RowAway | None = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class StockTakeItemWithDetails(StockTakeItemResponse):
    """Stock take item schema with additional details."""

    item_name: str
    item_brand: str | None = None
    uom_symbol: str | None = Field(None, validation_alias=AliasPath('uom', 'symbol'))
    #: The step this row may be counted in, the one the write checks. The
    #: counting screen needs the rule before the save, not as a refusal after.
    uom_rounding: Decimal | None = Field(
        None, validation_alias=AliasPath('uom', 'rounding')
    )
    system_quantity: Decimal | None = None
    counted_quantity: Decimal | None = None
    difference: Decimal | None = None
    is_discrepancy: int = 0
    assignee_id: UUID | None = None
    lot_id: UUID | None = None
    discrepancy_reason_code: StockTakeDiscrepancyCode | None = None
    discrepancy_reason: str | None = None
    recount_requested: bool = False
    counts: list[StockTakeCountRead] = Field(default_factory=list)
    shelf_location: str | None = None
    notes: str | None = None
    #: These two tell apart two records of one product on one shelf. Filled only
    #: on the rows of a report.
    expiry_date: date | None = None
    record_added_at: datetime | None = None


class StockTakeBase(BaseModel):
    """Base schema for stock takes."""

    name: str = Field(..., min_length=1, max_length=255, description='Stock take name')
    description: str | None = None
    notes: str | None = None


class StockTakeCreate(StockTakeBase):
    """Schema for creating stock takes."""

    location_id: UUID = Field(
        ..., description='ID of the storage location for stock take'
    )
    blind_mode: bool = Field(
        default=False, description='Hide system quantities during counting'
    )
    tolerance_percent: Decimal | None = Field(
        default=None,
        ge=0,
        le=100,
        description='Ignore discrepancies up to this percent',
    )
    require_full_count: bool = Field(
        default=True, description='Require all items counted before finalize'
    )


class StockTakeUpdate(BaseModel):
    """Schema for updating stock takes."""

    name: str | None = Field(None, min_length=1, max_length=255)
    description: str | None = None
    notes: str | None = None
    status: StockTakeStatus | None = None


class StockTakeStatusUpdate(BaseModel):
    """Schema for changing stock take status."""

    status: StockTakeStatus


class StockTakeResponse(StockTakeBase):
    """Response schema for stock takes."""

    id: UUID
    user_id: UUID
    location_id: UUID
    status: StockTakeStatus
    blind_mode: bool = False
    tolerance_percent: Decimal | None = None
    require_full_count: bool = True
    started_at: datetime
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    items_count: int = 0
    #: Uncounted rows whose asset is out: rows of the count nobody waits for,
    #: so ``progress_percent`` leaves them out.
    out_items_count: int = 0
    counted_items_count: int = 0
    discrepancies_count: int = 0
    location_name: str | None = None
    #: Who started the count — the list is how people return to their own.
    started_by_name: str | None = None
    progress_percent: float | None = None

    model_config = ConfigDict(from_attributes=True)


class CountedLocation(BaseModel):
    """A location the count covers, named by its whole path ("Rack A / Shelf 1")."""

    id: UUID
    path: str


class LocationCountState(BaseModel):
    """When a location was last counted, and the open count covering it.

    ``last_counted_at`` is when the latest count of it closed, empty if it was
    never counted; ``stock_take_id`` is empty when no count is under way.
    """

    location_id: UUID
    last_counted_at: datetime | None = None
    stock_take_id: UUID | None = None


class ClosedLocation(BaseModel):
    """A shelf the counter closed, and who closed it.

    ``empty`` says it had no row, or every row on it was counted as zero.
    """

    location_id: UUID | None = None
    path: str
    empty: bool
    closed_by_name: str | None = None
    closed_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ShelfClose(BaseModel):
    """What closing a shelf has to know beyond which one."""

    held_counted: bool | None = Field(
        None,
        description='Answers for every row there still waiting for it: whether '
        'the goods held for documents were among those counted. False keeps '
        'them in stock, true makes them part of the shortage',
    )


class ShelfClosed(ClosedLocation):
    """The answer to closing a shelf: how many rows it counted as zero."""

    counted_as_zero: int


class StockTakeWithDetails(StockTakeResponse):
    """Stock take schema with additional details."""

    location_type_name: str | None = None
    #: The counted location and every one below it, so the counting screen can
    #: tell a scanned shelf of this count from one outside it.
    counted_locations: list[CountedLocation] = []
    #: The shelves closed so far, so the screen can say a shelf is done.
    closed_locations: list[ClosedLocation] = []
    #: Rows with their unit and its step, since quantities are typed on them.
    items: list[StockTakeItemWithDetails] = []


class StockTakeComplete(BaseModel):
    """Schema for finalizing stock take."""

    apply_adjustments: bool = Field(
        default=True, description='Whether to apply inventory adjustments'
    )
    notes: str | None = None
    # Both need the ``stock_takes:approve`` permission. With apply_adjustments, a
    # count past the tolerance or the growth cap is refused (409) without its
    # flag, never clamped; a close that posts nothing checks neither.
    force_over_tolerance: bool = Field(
        default=False,
        description='Accept differences beyond the stock take tolerance',
    )
    force_over_cap: bool = Field(
        default=False,
        description='Allow counted quantities to exceed the growth cap',
    )


class StockTakeReport(BaseModel):
    """Schema for stock take report."""

    stock_take_id: UUID
    stock_take_name: str
    location_name: str
    status: StockTakeStatus
    started_at: datetime
    completed_at: datetime | None = None
    # A filed report is evidence, so it has to name a person.
    started_by_name: str | None = None

    # Summary
    total_items: int
    counted_items: int
    # Rows whose stock the completion overwrites, tolerated ones included, so
    # not the rows flagged ``is_discrepancy``.
    discrepancies: int
    progress_percent: float

    # Statistics
    # Exact matches only; a difference inside the tolerance is counted below.
    perfect_matches: int = 0
    overstock: int = 0  # more than in system, beyond the tolerance
    understock: int = 0  # less than in system, beyond the tolerance
    # Differing rows the tolerance accepted without an explanation.
    tolerated_differences: int = 0
    not_counted: int = 0

    # Details
    all_items: list[StockTakeItemWithDetails] = []
    # The stock adjustment the differences posted as; empty when nothing changed
    # or the warehouse module is off.
    adjustment_document_id: UUID | None = None
    adjustment_document_number: str | None = None
    discrepancy_items: list[StockTakeItemWithDetails] = []
    tolerated_items: list[StockTakeItemWithDetails] = []
    # Which shelves were closed, by whom — an empty one is a result too.
    closed_locations: list[ClosedLocation] = []


class StockTakeItemCountUpdate(DiscrepancyReasonFields):
    """Schema for quick counting of a single item."""

    item_id: UUID | None = Field(
        None, description='StockTakeItem ID for bulk operations'
    )
    counted_quantity: Decimal = Field(
        ..., ge=0, le=COUNTED_QUANTITY_MAX, description='Counted quantity'
    )
    held_counted: bool | None = Field(
        None,
        description="Answers the row's ``away.ask_quantity``: whether the goods "
        'held for documents were among those counted',
    )
    shelf_location: str | None = None
    notes: str | None = None
    assignee_id: UUID | None = None
    lot_id: UUID | None = None

    @field_validator('counted_quantity', mode='before')
    @classmethod
    def to_decimal(cls, v: Any) -> Any:
        return decimal_from_int_float(v)


class CycleCountScheduleCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    frequency: CycleCountFrequency = CycleCountFrequency.MONTHLY
    scope: CycleCountScope = CycleCountScope.ALL
    scope_filter: dict[str, Any] | None = None
    sample_size: int | None = Field(None, ge=1)
    tolerance_percent: Decimal | None = Field(None, ge=0, le=100)
    location_id: UUID | None = None


class CycleCountScheduleUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=255)
    frequency: CycleCountFrequency | None = None
    scope: CycleCountScope | None = None
    scope_filter: dict[str, Any] | None = None
    sample_size: int | None = Field(None, ge=1)
    tolerance_percent: Decimal | None = Field(None, ge=0, le=100)
    is_active: bool | None = None


class CycleCountScheduleResponse(BaseModel):
    id: UUID
    organization_id: UUID
    name: str
    frequency: CycleCountFrequency
    scope: CycleCountScope
    scope_filter: dict[str, Any] | None = None
    sample_size: int | None = None
    tolerance_percent: Decimal | None = None
    is_active: bool = True
    last_run_at: datetime | None = None
    created_by: UUID
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
