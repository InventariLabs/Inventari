"""What the order link's two routers take and answer.

The public answers are models of their own, listing every field a stranger
holding a link reads: nothing of Sales' or the core's shapes passes through.
"""

from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer, field_validator

from app.core.module_sdk import ServiceRejectionError

Qty = Annotated[Decimal, PlainSerializer(lambda v: f'{v:.3f}', return_type=str)]
Money = Annotated[Decimal, PlainSerializer(lambda v: f'{v:.2f}', return_type=str)]


def _unit_money(value: Decimal) -> str:
    """Two decimals, and more only where the price of one has them."""

    places = max(2, -int(value.normalize().as_tuple().exponent))
    return f'{value:.{places}f}'


#: The price of one as money is read; an amount is ``Money``.
UnitMoney = Annotated[Decimal, PlainSerializer(_unit_money, return_type=str)]

#: The most lines one order from the page carries.
LINES_LIMIT = 200
#: The largest quantity one line from the page may ask for. A person-entered
#: quantity is kept to ``numeric(10, 3)`` elsewhere in the app; a billion units
#: on a self-service line is a typo or misuse, not an order.
QUANTITY_LIMIT = Decimal('9999999.999')
#: The largest gross total one order from a link may come to. It is the
#: widest amount a ``numeric(12, 2)`` amount field keeps, so a huge quantity at
#: a huge price is refused by name before a sales column overflows.
ORDER_AMOUNT_LIMIT = Decimal('9999999999.99')

LinkState = Literal['active', 'off']
Availability = Literal['words', 'exact']

#: The loose shape the module's mail delivery accepts: one @, a dotted domain.
_EMAIL_ADDRESS = re.compile(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')


class OrderLinkSettings(BaseModel):
    """Kept in the organization's module settings."""

    lead_days: int = Field(default=1, ge=0, le=365)
    #: From this hour on an order counts as the next day's; none when empty.
    cutoff_hour: int | None = Field(default=None, ge=0, le=23)
    delivery_days: list[Annotated[int, Field(ge=0, le=6)]] = Field(
        default_factory=lambda: [0, 1, 2, 3, 4, 5, 6], min_length=1
    )
    availability: Availability = 'words'
    seller_email: str | None = Field(default=None, max_length=320)
    #: The language of the mail to that address; set on saving, not typed.
    seller_email_language: str = 'en'
    contact_phone: str | None = Field(default=None, max_length=50)
    contact_email: str | None = Field(default=None, max_length=320)

    @field_validator('seller_email', 'contact_phone', 'contact_email', mode='before')
    @classmethod
    def _blank_is_none(cls, value: object) -> object:
        return value.strip() or None if isinstance(value, str) else value

    @field_validator('seller_email', 'contact_email')
    @classmethod
    def _email_shape(cls, value: str | None) -> str | None:
        if value is not None and not _EMAIL_ADDRESS.match(value):
            raise ServiceRejectionError('validation_email')
        return value


class OrderLinkSettingsOut(OrderLinkSettings):
    timezone: str
    today: date
    #: The earliest day an order sent now may want, before and after the cutoff.
    earliest_before_cutoff: date
    earliest_after_cutoff: date | None
    public_address: str
    private_address: bool


# -- the seller's screens ----------------------------------------------------


class LinkRow(BaseModel):
    partner_id: UUID
    partner_name: str
    state: LinkState
    issued_at: datetime
    last_opened_at: datetime | None
    last_used_at: datetime | None
    waiting: int


class LinkDetail(BaseModel):
    state: LinkState
    issued_at: datetime
    issued_by: str | None
    ended_at: datetime | None
    ended_by: str | None
    last_opened_at: datetime | None
    last_used_at: datetime | None
    last_order_number: str | None
    sent_to: str | None
    #: The address with the token hidden.
    masked_url: str
    waiting: int


class LinkOrder(BaseModel):
    order_id: UUID
    number: str
    state: str
    sent_at: datetime
    line_count: int
    total_gross: Money
    currency: str | None


class LinkHistoryEntry(BaseModel):
    act: Literal[
        'issued',
        'replaced',
        'switched_off',
        'sent',
        'order_received',
        'order_withdrawn',
    ]
    at: datetime
    by: str | None
    email: str | None
    number: str | None


class PartnerLink(BaseModel):
    """What the partner's tab shows."""

    link: LinkDetail | None
    #: Why "send" cannot work; none when it can.
    send_blocked: Literal['no_email', 'no_mail'] | None
    partner_active: bool
    #: No product has a price for this customer, so their page offers none.
    offer_empty: bool
    orders: list[LinkOrder]
    history: list[LinkHistoryEntry]


class IssueLink(BaseModel):
    model_config = ConfigDict(extra='forbid')

    send: bool = False


class LinkAddress(BaseModel):
    url: str


# -- the public page ---------------------------------------------------------


class PageSeller(BaseModel):
    name: str
    phone: str | None
    email: str | None
    #: The seller's profile palette, so the page matches the app's colours.
    theme: dict[str, str] | None = None
    #: ISO code of the seller's country: it orders a date written in English.
    country: str | None = None


class PageBreak(BaseModel):
    min_quantity: Qty
    net_price: UnitMoney
    gross_price: UnitMoney


class PageProduct(BaseModel):
    product_id: UUID
    name: str
    category: str | None
    category_code: str | None
    unit: str | None
    net_price: UnitMoney
    gross_price: UnitMoney
    min_quantity: Qty | None
    breaks: list[PageBreak]
    in_stock: bool
    #: Only where the seller shows exact quantities.
    free_quantity: Qty | None
    #: With nothing in stock, the first day goods on their way can cover it.
    available_from: date | None


class PageOrderLine(BaseModel):
    #: None for a line that is not a product.
    product_id: UUID | None
    name: str
    unit: str | None
    quantity: Qty
    asked_quantity: Qty | None
    line_gross: Money | None
    #: When the goods the line still waits for are due.
    expected_on: date | None


class PagePackingList(BaseModel):
    document_id: UUID
    number: str


class PageOrder(BaseModel):
    id: UUID
    number: str
    state: Literal[
        'waiting',
        'confirmed',
        'partly_shipped',
        'shipped',
        'closed',
        'refused',
        'withdrawn',
        'cancelled',
    ]
    sent_at: datetime
    currency: str | None
    total_gross: Money
    asked_total_gross: Money | None
    wanted_date: date | None
    promised_date: date | None
    confirmed_at: datetime | None
    ended_at: datetime | None
    shipped_on: date | None
    #: The one thing the page says about money beside the order's value.
    paid_in_full: bool
    customer_reference: str | None
    note: str | None
    reason: str | None
    lines: list[PageOrderLine]
    #: One per shipment that left in packages.
    packing_lists: list[PagePackingList]


class PageLastLine(BaseModel):
    product_id: UUID
    name: str
    quantity: Qty


class PageLastOrder(BaseModel):
    number: str
    day: date | None
    note: str | None
    lines: list[PageLastLine]


class PageContent(BaseModel):
    customer_name: str
    #: A private person: the page asks them for no order number of their own.
    is_consumer: bool
    #: Whether a confirmation can reach the customer by mail.
    can_email: bool
    delivery_address: str | None
    currency: str | None
    products: list[PageProduct]
    today: date
    earliest_day: date
    latest_day: date
    cutoff_hour: int | None
    delivery_days: list[int]
    orders: list[PageOrder]
    last_order: PageLastOrder | None
    waiting: int


class OrderLinkPage(BaseModel):
    """A live link carries ``content``; a dead one the seller's name alone."""

    status: Literal['live', 'replaced', 'off']
    seller: PageSeller
    content: PageContent | None


class WantedLine(BaseModel):
    model_config = ConfigDict(extra='forbid')

    product_id: UUID
    #: As the order sheet takes it.
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=3)


class BasketRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    lines: list[WantedLine] = Field(min_length=1, max_length=LINES_LIMIT)

    @field_validator('lines')
    @classmethod
    def _one_line_a_product(cls, lines: list[WantedLine]) -> list[WantedLine]:
        if len({line.product_id for line in lines}) != len(lines):
            raise ServiceRejectionError('order_link_product_twice')
        return lines


class SendOrder(BasketRequest):
    """Nothing but these: a price cannot be sent in."""

    key: str = Field(min_length=8, max_length=64)
    wanted_date: date
    customer_reference: str | None = Field(default=None, max_length=100)
    note: str | None = Field(default=None, max_length=1000)
    #: A waiting order of this customer, withdrawn as this one is written.
    replaces: UUID | None = None


class PageBasketLine(BaseModel):
    product_id: UUID
    name: str
    unit: str | None
    quantity: Qty
    unit_price: UnitMoney
    net: Money
    gross: Money
    #: More than is free: the seller confirms the day.
    short: bool


class PageBasket(BaseModel):
    currency: str | None
    lines: list[PageBasketLine]
    total_net: Money
    total_tax: Money
    total_gross: Money


class SentOrder(BaseModel):
    order_id: UUID
    number: str
    #: Whether "received" was mailed to the customer.
    receipt_mailed: bool


class PageMessage(BaseModel):
    message: str
