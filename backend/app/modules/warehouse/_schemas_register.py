"""Register, inventory period and document type config schemas."""

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

# ─── Register schemas ─────────────────────────────────────────────────────────


class RegisterDocumentRow(BaseModel):
    """Single document row in a register group."""

    id: UUID
    number: str
    type: str
    status: str
    date: date
    partner_name: str | None
    # The ids: two places may share a name, so a path is looked up by id.
    source_location_id: UUID | None
    target_location_id: UUID | None
    source_location_name: str | None
    target_location_name: str | None
    total_net: Decimal | None
    total_tax: Decimal | None
    total_gross: Decimal | None
    currency: str | None
    # The dispatch's hand-over, flat: a register column each for the carrier and
    # the tracking link.
    carrier: str | None = None
    tracking_number: str | None = None
    tracking_url: str | None = None

    model_config = ConfigDict(from_attributes=True)


class RegisterCurrencyTotal(BaseModel):
    """Aggregated totals for one currency — sums are never mixed across currencies."""

    currency: str | None
    total_net: Decimal | None
    total_tax: Decimal | None
    total_gross: Decimal | None


class RegisterDirectionTotal(BaseModel):
    """One side of the window's money: what came in, what went out, or other.

    Receipts and issues do not add up to one meaningful figure. Write-offs count
    with the issues; transfers, corrections and adjustments are ``other``. The
    flat totals still equal the rows under them.
    """

    direction: Literal['in', 'out', 'other']
    document_count: int
    total_net: Decimal | None
    total_tax: Decimal | None
    total_gross: Decimal | None
    # The flat totals are one currency's: with several they are None and
    # ``totals_by_currency`` carries the sums.
    currency: str | None = None
    totals_by_currency: list[RegisterCurrencyTotal] = []


class RegisterGroup(BaseModel):
    """One group of the register summary (by type, partner, location or month).

    Sums for the whole window, no rows: those come from
    ``GET /warehouse/register/rows``, a page at a time.
    """

    # What pages the group's rows; for a location grouping, the place's id.
    key: str
    # None for no partner or no location: a made-up name would ship untranslated.
    label: str | None
    #: Every document listed under the group.
    document_count: int
    #: Of those, the ones that add nothing to its sums: not completed.
    documents_not_counted: int = 0
    total_net: Decimal | None
    total_tax: Decimal | None
    total_gross: Decimal | None
    # The flat totals are one currency's: with several they are None and
    # ``totals_by_currency`` carries the sums.
    currency: str | None = None
    totals_by_currency: list[RegisterCurrencyTotal] = []
    #: The group's money by the side the goods moved, receipts and issues apart.
    totals_by_direction: list[RegisterDirectionTotal] = []


class RegisterSummary(BaseModel):
    """Aggregate totals across all groups."""

    total_documents: int
    #: Listed documents outside the totals: the unfinished and the cancelled.
    documents_not_counted: int = 0
    total_net: Decimal | None
    total_tax: Decimal | None
    total_gross: Decimal | None
    currency: str | None = None
    totals_by_currency: list[RegisterCurrencyTotal] = []
    #: The same money by direction; one with no documents is absent, and the flat
    #: totals above stay the plain sum of rows.
    totals_by_direction: list[RegisterDirectionTotal] = []
    #: Whether anything in the window went to a carrier; the carrier and tracking
    #: columns are offered only then.
    has_shipments: bool = False
    #: Scrap documents in the window. Their write-off cost is inside the totals
    #: above, which the reader needs told.
    scrap_documents: int = 0
    #: Documents that should carry a value and carry none: they add nothing, so
    #: the totals are then a lower bound. Zero where the profile tracks no value.
    documents_without_value: int = 0


class RegisterResponse(BaseModel):
    """Response from GET /warehouse/register/summary."""

    date_from: date
    date_to: date
    group_by: str
    groups: list[RegisterGroup]
    summary: RegisterSummary


# ─── Inventory Period schemas ─────────────────────────────────────────────────


class InventoryPeriodEvent(BaseModel):
    """One closing or reopening of a month."""

    #: True for a closing, False for a reopening.
    closed: bool
    at: datetime
    by: str | None
    notes: str | None


class InventoryPeriodSchema(BaseModel):
    id: UUID
    year: int
    month: int
    #: Locked right now. ``closed_at`` cannot tell: it stays after a reopening.
    is_closed: bool
    closed_at: datetime | None
    closed_by: str | None
    reopened_at: datetime | None
    reopened_by: str | None
    notes: str | None
    #: Every closing and reopening of the month, newest first.
    history: list[InventoryPeriodEvent]

    model_config = ConfigDict(from_attributes=True)


class OpenDocumentInPeriod(BaseModel):
    id: UUID
    number: str
    type: str
    status: str

    model_config = ConfigDict(from_attributes=True)


class OpenDocumentsInPeriod(BaseModel):
    """What closing a month would strand: the documents dated in it not finished."""

    count: int
    #: The first few, enough for the dialog to name them and link to them.
    documents: list[OpenDocumentInPeriod]


class InventoryPeriodCreate(BaseModel):
    year: int = Field(..., ge=2000, le=2100)
    month: int = Field(..., ge=1, le=12)
    notes: str | None = None


# ── Document Type Config ────────────────────────────────────────────────────


class DocumentTypeConfigCreate(BaseModel):
    document_type: str = Field(max_length=15)
    default_source_location_id: UUID | None = None
    default_target_location_id: UUID | None = None
    sequence_format: str = Field(default='{TYPE}/{YEAR}/{SEQ:05d}', max_length=50)
    require_partner: bool = False


class DocumentTypeConfigUpdate(BaseModel):
    default_source_location_id: UUID | None = None
    default_target_location_id: UUID | None = None
    sequence_format: str | None = Field(default=None, max_length=50)
    require_partner: bool | None = None


class DocumentTypeConfigOut(BaseModel):
    id: UUID
    organization_id: UUID
    document_type: str
    default_source_location_id: UUID | None = None
    default_target_location_id: UUID | None = None
    sequence_format: str
    require_partner: bool

    model_config = ConfigDict(from_attributes=True)
