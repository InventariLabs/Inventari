"""The catalogue on the wire: what there is to book, the customer page and its requests."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.core.module_sdk import PublicPageOwner, ServiceRejectionError

from .schemas import CategoryOption

RequestStatus = Literal['WAITING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN']
#: As the customer reads it: an accepted request whose booking was called off.
PublicRequestStatus = Literal[
    'WAITING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN', 'CANCELLED'
]
#: How far ahead a customer may ask, and for how long.
MAX_DAYS_AHEAD = 730
MAX_DAYS_LONG = 365


def _trimmed(value: str | None) -> str | None:
    return (value or '').strip() or None


# --- what there is to book for one window ---

CatalogueKind = Literal['model', 'unit', 'kit']


class CatalogueUnit(BaseModel):
    """One unit, as a search or a scanned label finds it."""

    id: UUID
    name: str
    serial_number: str | None = None
    asset_tag: str | None = None
    barcode: str | None = None
    label_code: str | None = None
    image_url: str | None = None
    free: bool
    #: Where the unit is taken: the next time it is free for a window of this length.
    free_from: datetime | None = None
    price: Decimal | None = None


class CatalogueEntry(BaseModel):
    """A model, a unit that has no model, or a kit."""

    kind: CatalogueKind
    name: str
    model: str | None = None
    kit_id: UUID | None = None
    #: A kit's scannable code.
    code: str | None = None
    #: What a kit holds, in words.
    summary: str | None = None
    category_ids: list[UUID]
    image_url: str | None = None
    total: int
    free: int
    #: Where nothing is free: the next time one is, for a window of this length.
    free_from: datetime | None = None
    #: What one costs for the window; ``None`` with no rental price.
    price: Decimal | None = None
    #: The units a model holds; a unit without a model is its own only one.
    units: list[CatalogueUnit]


class CatalogueResponse(BaseModel):
    #: ``None`` while the organization has no price list.
    currency: str | None = None
    categories: list[CategoryOption]
    entries: list[CatalogueEntry]


# --- what the organization keeps ---


class CatalogueSettings(BaseModel):
    show_prices: bool = True
    delivery_offered: bool = False
    phone: str | None = Field(default=None, max_length=50)
    opening_hours: str | None = Field(default=None, max_length=200)

    @field_validator('phone', 'opening_hours')
    @classmethod
    def _trim(cls, value: str | None) -> str | None:
        return _trimmed(value)


class CatalogueRow(BaseModel):
    """A model, or a unit without one, as the organization chooses it."""

    key: str
    name: str
    category_code: str | None = None
    category_name: str | None = None
    units: int
    #: The lowest price for a day the price list writes for it.
    price_from: Decimal | None = None
    image_url: str | None = None
    shown: bool = False
    description: str | None = None


class CatalogueThings(BaseModel):
    currency: str | None = None
    #: Every row, so the screen can search, filter and show all it lists.
    things: list[CatalogueRow]


class CatalogueRowsUpdate(BaseModel):
    """Show or hide rows, or write one row's description."""

    keys: list[str] = Field(..., min_length=1, max_length=2000)
    shown: bool | None = None
    description: str | None = Field(default=None, max_length=2000)


# --- what a stranger reads ---


class PublicThing(BaseModel):
    id: UUID
    name: str
    category_code: str | None = None
    category_name: str | None = None
    units: int
    free_today: int
    #: Where none is free today: the first day one is, when that is known.
    back_on: date | None = None
    price_from: Decimal | None = None
    #: False where the price list says nothing about it.
    priced: bool = False
    picture_url: str | None = None


class PublicCatalogue(BaseModel):
    owner: PublicPageOwner
    phone: str | None = None
    opening_hours: str | None = None
    show_prices: bool
    delivery_offered: bool
    currency: str | None = None
    #: The organization's own day, which the first day asked for may not be before.
    today: date
    terms: str
    things: list[PublicThing]


class PublicPrices(BaseModel):
    hour: Decimal | None = None
    day: Decimal | None = None
    extra_day: Decimal | None = None
    week: Decimal | None = None
    month: Decimal | None = None
    deposit_amount: Decimal | None = None
    deposit_percent: Decimal | None = None


class PublicThingDetail(PublicThing):
    description: str | None = None
    prices: PublicPrices | None = None
    #: The days of the asked month with nothing free.
    taken: list[date]


class SelectionLine(BaseModel):
    thing_id: UUID
    quantity: int = Field(..., ge=1, le=999)


class Selection(BaseModel):
    """Some things, how many of each, and the pick-up and return days."""

    lines: list[SelectionLine] = Field(..., min_length=1, max_length=30)
    start_date: date
    end_date: date

    @model_validator(mode='after')
    def _days_in_order(self) -> Selection:
        length = (self.end_date - self.start_date).days
        if length < 0 or length > MAX_DAYS_LONG:
            raise ServiceRejectionError('rental_window_order')
        return self


class EstimateLine(BaseModel):
    thing_id: UUID
    free: int
    amount: Decimal | None = None


class Estimate(BaseModel):
    days: int
    currency: str | None = None
    total: Decimal | None = None
    deposit: Decimal | None = None
    #: Something asked for has no price, so the total leaves it out.
    partly_priced: bool = False
    lines: list[EstimateLine]


class RequestIn(Selection):
    submission_id: UUID
    company: bool = False
    name: str = Field(..., max_length=255)
    tax_id: str | None = Field(default=None, max_length=50)
    phone: str = Field(..., max_length=50)
    email: str | None = Field(default=None, max_length=255)
    delivery: bool = False
    delivery_address: str | None = Field(default=None, max_length=500)
    note: str | None = Field(default=None, max_length=1000)

    @model_validator(mode='after')
    def _who_and_how_to_reach_them(self) -> RequestIn:
        self.name = self.name.strip()
        self.tax_id = _trimmed(self.tax_id) if self.company else None
        self.phone = self.phone.strip()
        self.email = _trimmed(self.email)
        self.delivery_address = (
            _trimmed(self.delivery_address) if self.delivery else None
        )
        self.note = _trimmed(self.note)
        if not self.name or (self.company and not self.tax_id):
            raise ServiceRejectionError('rental_request_needs_name')
        if sum(char.isdigit() for char in self.phone) < 5:
            raise ServiceRejectionError('rental_request_needs_phone')
        if self.email is not None:
            local, _, domain = self.email.partition('@')
            if not local or '.' not in domain or any(c.isspace() for c in self.email):
                raise ServiceRejectionError('rental_request_bad_email')
        if self.delivery and self.delivery_address is None:
            raise ServiceRejectionError('rental_request_needs_address')
        return self


class RequestSent(BaseModel):
    #: What the address of the request's own page carries.
    token: str


class PublicRequestLine(BaseModel):
    name: str
    quantity: int


class PublicRequest(BaseModel):
    """A request as the customer who sent it reads it."""

    owner: PublicPageOwner
    phone: str | None = None
    status: PublicRequestStatus
    name: str | None = None
    start_date: date
    end_date: date
    delivery: bool
    delivery_address: str | None = None
    lines: list[PublicRequestLine]
    currency: str | None = None
    total: Decimal | None = None
    deposit: Decimal | None = None
    partly_priced: bool = False
    #: Where the answer goes by e-mail; empty when the organization will not send one.
    answer_to: str | None = None
    #: Where the agreement of the accepted booking was sent to be confirmed, when
    #: that is the address the request gave.
    agreement_sent_to: str | None = None


# --- what the organization answers ---


class RequestLineSchema(BaseModel):
    name: str
    quantity: int
    #: What a booking line names; both empty once the thing has left the register.
    model: str | None = None
    item_id: UUID | None = None


class RequestClash(BaseModel):
    """More of a thing is asked for than is free on those days."""

    name: str
    start_date: date
    end_date: date
    #: The waiting requests asking, this one included.
    requests: int
    asked: int
    free: int


class RentalRequestSchema(BaseModel):
    id: UUID
    status: RequestStatus
    created_at: datetime
    closed_at: datetime | None = None
    is_company: bool
    name: str | None = None
    tax_id: str | None = None
    phone: str | None = None
    email: str | None = None
    delivery: bool
    delivery_address: str | None = None
    note: str | None = None
    start_date: date
    end_date: date
    currency: str | None = None
    total: Decimal | None = None
    deposit: Decimal | None = None
    booking_id: UUID | None = None
    lines: list[RequestLineSchema]
    clashes: list[RequestClash] = Field(default_factory=list)


class RentalRequestDetail(RentalRequestSchema):
    #: The client the request's tax number, e-mail or phone already belongs to.
    client_id: UUID | None = None


class RentalRequestAnswer(BaseModel):
    """How the customer learns the answer, or what the organization passes on."""

    emailed: bool
    name: str | None = None
    email: str | None = None
    phone: str | None = None
    #: In the customer's language, with the address of their request's page.
    message: str
