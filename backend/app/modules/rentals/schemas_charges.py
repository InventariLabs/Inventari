"""What the money and papers of a booking look like on the wire."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.core.module_sdk import ServiceRejectionError

from ._pricing import PeriodUnit

Money = Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=2)]


def _trimmed(value: str | None) -> str | None:
    return (value or '').strip() or None


class PriceRuleIn(BaseModel):
    model: str | None = Field(default=None, max_length=255)
    category_id: UUID | None = None
    hour: Money | None = None
    day: Money | None = None
    extra_day: Money | None = None
    week: Money | None = None
    month: Money | None = None
    deposit_amount: Money | None = None
    deposit_percent: Decimal | None = Field(
        default=None, ge=0, le=100, max_digits=5, decimal_places=2
    )
    late_fee: Money | None = None

    @model_validator(mode='after')
    def _one_target_and_something(self) -> PriceRuleIn:
        self.model = _trimmed(self.model)
        if (self.model is None) == (self.category_id is None):
            raise ServiceRejectionError('rental_price_needs_one_target')
        if self.deposit_amount is not None and self.deposit_percent is not None:
            raise ServiceRejectionError('rental_price_one_deposit')
        prices = (
            self.hour,
            self.day,
            self.extra_day,
            self.week,
            self.month,
            self.deposit_amount,
            self.deposit_percent,
            self.late_fee,
        )
        if all(price is None for price in prices):
            raise ServiceRejectionError('rental_price_empty')
        if self.extra_day is not None and self.day is None:
            raise ServiceRejectionError('rental_price_further_day_needs_day')
        return self


class PriceRuleSchema(BaseModel):
    id: UUID
    model: str | None = None
    category_id: UUID | None = None
    category_code: str | None = None
    category_name: str | None = None
    hour: Decimal | None = None
    day: Decimal | None = None
    extra_day: Decimal | None = None
    week: Decimal | None = None
    month: Decimal | None = None
    deposit_amount: Decimal | None = None
    deposit_percent: Decimal | None = None
    late_fee: Decimal | None = None


class PriceListSchema(BaseModel):
    currency: str | None = None
    rules: list[PriceRuleSchema]


class CountedSchema(BaseModel):
    """How a window was counted; the screen words it in the reader's language."""

    months: int = 0
    weeks: int = 0
    days: int = 0
    hours: int = 0
    #: The days after the first are priced differently from it.
    further: bool = False


class CheckPriceLine(BaseModel):
    index: int
    counted: CountedSchema
    amount: Decimal | None = None


class CheckPrices(BaseModel):
    """What the booking being made would cost; absent where nothing has a price."""

    currency: str | None = None
    lines: list[CheckPriceLine]
    days: int
    total: Decimal
    deposit: Decimal
    #: Set where every line asks the same percentage.
    deposit_percent: Decimal | None = None


class PricePeriod(BaseModel):
    """Equal stretches of a line's window; ``price`` is one of them, all units."""

    unit: PeriodUnit
    count: int
    price: Decimal


class ChargeLine(BaseModel):
    line_id: UUID
    name: str
    quantity: int
    counted: CountedSchema
    #: What the amount is made of, in order of time; empty without a price.
    periods: list[PricePeriod] = Field(default_factory=list)
    amount: Decimal | None = None


class LateUnit(BaseModel):
    line_id: UUID
    name: str
    days: int
    per_day: Decimal
    amount: Decimal


class LateFee(BaseModel):
    """The fee for units back (or still out) past the end."""

    amount: Decimal
    #: The most started days any unit is late by.
    days: int
    units: list[LateUnit]
    cancelled_at: datetime | None = None
    cancelled_by_name: str | None = None
    cancel_reason: str | None = None


class DepositState(BaseModel):
    """The deposit, recorded by hand: nothing here charges or refunds."""

    expected: Decimal
    percent: Decimal | None = None
    held: Decimal | None = None
    taken_at: datetime | None = None
    taken_by_name: str | None = None
    returned: Decimal | None = None
    returned_at: datetime | None = None
    returned_by_name: str | None = None
    kept_reason: str | None = None


class ChargesSchema(BaseModel):
    currency: str | None = None
    lines: list[ChargeLine]
    days: int
    computed_total: Decimal
    manual_total: Decimal | None = None
    manual_reason: str | None = None
    total: Decimal
    late_fee: LateFee | None = None
    #: The rental, plus the late fee unless it was cancelled.
    due: Decimal
    paid: bool
    paid_at: datetime | None = None
    paid_by_name: str | None = None
    deposit: DepositState | None = None
    quote_number: str
    agreement_number: str
    issued_at: datetime
    additional_terms: str | None = None
    link_sent_at: datetime | None = None
    link_sent_to: str | None = None
    confirmed_at: datetime | None = None
    #: The booking's window or price moved after the client confirmed.
    changed_since_confirmation: bool = False
    problem_message: str | None = None
    problem_at: datetime | None = None


class PriceIn(BaseModel):
    """A price set by hand for the whole booking; ``None`` returns to the computed."""

    manual_total: Money | None = None
    reason: str | None = Field(default=None, max_length=500)

    @model_validator(mode='after')
    def _a_change_says_why(self) -> PriceIn:
        self.reason = _trimmed(self.reason)
        if self.manual_total is not None and self.reason is None:
            raise ServiceRejectionError('rental_price_needs_reason')
        return self


class DepositReturnIn(BaseModel):
    amount: Money
    reason: str | None = Field(default=None, max_length=500)

    @field_validator('reason')
    @classmethod
    def _blank_is_none(cls, value: str | None) -> str | None:
        return _trimmed(value)


class LateFeeCancelIn(BaseModel):
    reason: str = Field(max_length=500)

    @field_validator('reason')
    @classmethod
    def _says_why(cls, value: str) -> str:
        if not value.strip():
            raise ServiceRejectionError('rental_late_cancel_needs_reason')
        return value.strip()


class RentalTermsSchema(BaseModel):
    body: str
    #: Nothing was saved yet: the body is the sample to start from.
    is_sample: bool = False


class RentalTermsIn(BaseModel):
    body: str = Field(max_length=20000)


class ClientIn(BaseModel):
    """A client added from the booking form; only the name is asked for."""

    name: str = Field(max_length=255)
    tax_id: str | None = Field(default=None, max_length=50)
    is_consumer: bool = False
    phone: str | None = Field(default=None, max_length=50)
    email: str | None = Field(default=None, max_length=255)
    street: str | None = Field(default=None, max_length=255)
    postal_code: str | None = Field(default=None, max_length=20)
    city: str | None = Field(default=None, max_length=255)

    @field_validator('tax_id', 'phone', 'email', 'street', 'postal_code', 'city')
    @classmethod
    def _blank_is_none(cls, value: str | None) -> str | None:
        return _trimmed(value)

    @field_validator('name')
    @classmethod
    def _named(cls, value: str) -> str:
        if not value.strip():
            raise ServiceRejectionError('rental_borrower_needs_name')
        return value.strip()


class ClientSchema(BaseModel):
    id: UUID
    name: str
    email: str | None = None


class AgreementThing(BaseModel):
    name: str
    quantity: int


class AgreementPage(BaseModel):
    """What a stranger holding the link reads: these fields and no others."""

    shop_name: str
    theme: dict[str, str] | None = None
    number: str
    things: list[AgreementThing]
    starts_at: datetime
    ends_at: datetime
    timezone: str
    country: str | None = None
    currency: str | None = None
    total: Decimal
    deposit: Decimal
    late_fee_per_day: Decimal
    terms: str
    additional_terms: str | None = None
    confirmed_at: datetime | None = None
    problem_at: datetime | None = None


class ProblemIn(BaseModel):
    message: str = Field(max_length=2000)

    @field_validator('message')
    @classmethod
    def _says_something(cls, value: str) -> str:
        if not value.strip():
            raise ServiceRejectionError('rental_problem_needs_message')
        return value.strip()
