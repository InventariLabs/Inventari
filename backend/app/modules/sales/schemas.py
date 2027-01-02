"""Request and response shapes of the sales module.

Amounts and quantities travel as strings (Pydantic's ``Decimal``), never as numbers.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    PlainSerializer,
    model_validator,
)
from pydantic.json_schema import SkipJsonSchema

from app.core.module_sdk import ServiceRejectionError
from app.modules.warehouse.schemas import ReturnReasonCode

#: Quantities, amounts and prices always travel with a fixed number of places, so a
#: client can compare the strings.
Qty = Annotated[Decimal, PlainSerializer(lambda v: f'{v:.3f}', return_type=str)]
Money = Annotated[Decimal, PlainSerializer(lambda v: f'{v:.2f}', return_type=str)]
Price = Annotated[Decimal, PlainSerializer(lambda v: f'{v:.6f}', return_type=str)]


def _unit_money(value: Decimal) -> str:
    """Two decimals, and more only where the price of one has them."""

    places = max(2, -int(value.normalize().as_tuple().exponent))
    return f'{value:.{places}f}'


#: The price of one as money is read; an amount is ``Money``.
UnitMoney = Annotated[Decimal, PlainSerializer(_unit_money, return_type=str)]

Origin = Literal['typed', 'imported', 'message', 'link']
Fulfillment = Literal['delivery', 'pickup']
Currency = Field(default=None, min_length=3, max_length=3)

#: The payment methods a payment form offers; a stored legacy value is still read.
PAYMENT_METHODS = ('cash', 'blik', 'card', 'transfer')


#: A planned production run, a purchase order line, or a run to plan now.
SourceType = Literal['run', 'purchase', 'new_run']


class PromiseInput(BaseModel):
    """Where the rest of a line comes from, and how much of it."""

    source_type: SourceType
    #: The run or the purchase order line; empty for a run to plan now.
    source_id: UUID | None = None
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=3)
    #: The day a run to plan now is planned for.
    day: date | None = None


class PromiseRequest(PromiseInput):
    version: int | None = None


class PromiseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    line_id: UUID
    source_type: str
    source_id: UUID
    source_group_id: UUID
    source_number: str | None
    #: What the line still waits for from this source.
    quantity: Qty
    expected_date: date | None
    #: ``open`` while goods are awaited, ``lost`` when the source brings no more.
    status: str
    #: What last happened to the source: ``moved``, ``short`` or ``cancelled``.
    change: str | None
    previous_date: date | None
    missing: Qty | None


class SupplySourceOut(BaseModel):
    """A dated source that still has goods nobody was promised."""

    source_type: str
    source_id: UUID
    group_id: UUID
    number: str | None
    day: date
    free: Qty


class SupplyOut(BaseModel):
    """What a short line can be given: the shelf now, and what is on its way."""

    #: Where the goods would ship from: the place asked about, else the default.
    #: Empty while neither names one, and confirming asks for it.
    dispatch_location_id: UUID | None
    #: Free on the shelf of the dispatch place; without one, on every shelf.
    available: Qty
    #: The product's stock unit: what ``available`` and every ``free`` count.
    unit: str | None
    sources: list[SupplySourceOut]
    #: Production is on, the product has a recipe and the reader may plan runs.
    can_plan_run: bool


class OrderLineInput(BaseModel):
    """A line as typed: a product (stock) or a name only (a fee or a service)."""

    product_template_id: UUID | None = None
    name: str | None = Field(default=None, max_length=255)
    is_stock: bool | None = None
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=3)
    uom_id: UUID | None = None
    #: A typed net price; without it the price is resolved from the customer's prices.
    unit_price: Decimal | None = Field(
        default=None, ge=0, max_digits=14, decimal_places=6
    )
    discount_percent: Decimal = Field(
        default=Decimal('0'), ge=0, le=100, max_digits=5, decimal_places=2
    )
    tax_rate: Decimal | None = Field(default=None, max_digits=5, decimal_places=2)
    promised_date: date | None = None
    note: str | None = None
    #: Taken when the order is confirmed; an offer promises nothing.
    promise: PromiseInput | None = None


class LineUpdate(BaseModel):
    """Only what is sent changes."""

    version: int
    quantity: Decimal | None = Field(
        default=None, gt=0, max_digits=12, decimal_places=3
    )
    unit_price: Decimal | None = Field(
        default=None, ge=0, max_digits=14, decimal_places=6
    )
    discount_percent: Decimal | None = Field(
        default=None, ge=0, le=100, max_digits=5, decimal_places=2
    )
    tax_rate: Decimal | None = Field(default=None, max_digits=5, decimal_places=2)
    promised_date: date | None = None
    note: str | None = None
    name: str | None = Field(default=None, max_length=255)


class OrderCreate(BaseModel):
    partner_id: UUID
    promised_date: date | None = None
    #: Delivered to the address, or collected in person.
    fulfillment: Fulfillment = 'delivery'
    customer_reference: str | None = Field(default=None, max_length=100)
    #: Left out, the customer's own address is taken; ``null`` saves none.
    delivery_address: str | None = None
    payment_terms_days: int | None = Field(default=None, ge=0, le=365)
    note: str | None = None
    currency: str | None = Currency
    exchange_rate: Decimal | None = Field(
        default=None, gt=0, max_digits=18, decimal_places=8
    )
    valid_until: date | None = None
    dispatch_location_id: UUID | None = None
    #: An offer reserves nothing; an order is confirmed as it is saved.
    as_offer: bool = False
    urgent: bool = False
    #: The person checked a draft read from a message; the order keeps that origin.
    from_message: bool = False
    lines: list[OrderLineInput] = Field(min_length=1)


class PreviewLineIn(BaseModel):
    """What prices one typed line."""

    product_template_id: UUID | None = None
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=3)
    unit_price: Decimal | None = Field(
        default=None, ge=0, max_digits=14, decimal_places=6
    )
    discount_percent: Decimal = Field(
        default=Decimal('0'), ge=0, le=100, max_digits=5, decimal_places=2
    )
    tax_rate: Decimal | None = Field(default=None, max_digits=5, decimal_places=2)


class OrderPreviewIn(BaseModel):
    """The lines of an order being typed; nothing is saved."""

    partner_id: UUID | None = None
    currency: str | None = Currency
    lines: list[PreviewLineIn] = Field(min_length=1)


class PreviewLineOut(BaseModel):
    """What one line would be saved with; all empty when nothing prices it."""

    list_price: Price | None
    price_source: str | None
    price_source_name: str | None
    #: The quantity the price list's step starts at, when it is more than one.
    price_from_quantity: Qty | None
    line_net: Money | None
    line_tax: Money | None
    line_gross: Money | None


class OrderPreviewOut(BaseModel):
    """The sent lines, in their order, and what the priced ones come to."""

    lines: list[PreviewLineOut]
    total_net: Money
    total_tax: Money
    total_gross: Money


class OrderUpdate(BaseModel):
    """A header save changes only the keys it names."""

    version: int
    partner_id: UUID | None = None
    #: With a changed customer: keep this order's own address and terms.
    keep_terms: bool = False
    urgent: bool = False
    fulfillment: Fulfillment = 'delivery'
    promised_date: date | None = None
    customer_reference: str | None = Field(default=None, max_length=100)
    delivery_address: str | None = None
    payment_terms_days: int | None = Field(default=None, ge=0, le=365)
    note: str | None = None
    currency: str | None = Currency
    exchange_rate: Decimal | None = Field(
        default=None, gt=0, max_digits=18, decimal_places=8
    )
    valid_until: date | None = None
    dispatch_location_id: UUID | None = None
    external_invoice_number: str | None = Field(default=None, max_length=100)


class ConfirmRequest(BaseModel):
    version: int | None = None
    #: An expired offer is confirmed only with a new date.
    valid_until: date | None = None


class EndRequest(BaseModel):
    version: int | None = None
    reason: str | None = Field(default=None, max_length=1000)


class ReserveRequest(BaseModel):
    version: int | None = None


class HandoverRequest(BaseModel):
    version: int | None = None


class SalesReturnLine(BaseModel):
    line_id: UUID
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=3)


class SalesReturnRequest(BaseModel):
    """Goods the customer sends back, by order line."""

    version: int | None = None
    lines: list[SalesReturnLine] = Field(min_length=1)
    reason_code: ReturnReasonCode
    #: Required when the reason is ``OTHER``.
    notes: str | None = Field(default=None, max_length=2000)

    @model_validator(mode='after')
    def other_needs_a_note(self) -> SalesReturnRequest:
        if (
            self.reason_code == ReturnReasonCode.OTHER
            and not (self.notes or '').strip()
        ):
            raise ServiceRejectionError('sales_return_needs_note')
        return self


class StandingLineIn(BaseModel):
    """A product, or a fee named and priced by hand."""

    product_template_id: UUID | None = None
    name: str | None = Field(default=None, max_length=255)
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=3)
    #: For a fee only; a product takes the customer's price of the day.
    unit_price: Decimal | None = Field(
        default=None, ge=0, max_digits=14, decimal_places=6
    )


class StandingIn(BaseModel):
    #: Seven for every week, on the weekday of ``next_date``.
    every_days: int = Field(ge=1, le=365)
    #: The day the next order is written; today or later.
    next_date: date
    end_date: date | None = None
    lines: list[StandingLineIn] = Field(min_length=1)
    #: Named when an existing standing order is changed.
    version: int | None = None

    @model_validator(mode='after')
    def ends_after_it_starts(self) -> StandingIn:
        if self.end_date is not None and self.end_date < self.next_date:
            raise ServiceRejectionError('sales_standing_ends_before_start')
        return self


class StandingLineOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    product_template_id: UUID | None
    name: str | None
    quantity: Qty
    unit_price: Price | None


class StandingOut(BaseModel):
    id: UUID
    partner_id: UUID
    every_days: int
    next_date: date
    end_date: date | None
    #: The end date has passed: no more orders are written.
    ended: bool
    #: Why the last due order was not written or not confirmed.
    problem: str | None
    version: int
    lines: list[StandingLineOut]


class SupplierOrderRequest(BaseModel):
    version: int | None = None


class LineOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    line_number: int
    product_template_id: UUID | None
    name: str
    is_stock: bool
    quantity: Qty
    uom_id: UUID | None
    #: The symbol of the unit the line is counted in; ``None`` for a service or fee.
    unit: str | None = None
    list_price: Price | None
    price_source: str | None
    price_source_name: str | None
    discount_percent: Decimal
    unit_price: UnitMoney | None
    tax_rate: Decimal | None
    promised_date: date | None
    line_net: Money | None
    line_tax: Money | None
    line_gross: Money | None
    #: What the customer keeps: shipped, less what came back.
    quantity_shipped: Qty
    quantity_returned: Qty
    quantity_reserved: Qty
    #: What a goods issue sent back from approval names for the line; it can still
    #: hold or ship these goods, so the line does not wait for stock for them.
    quantity_sent_back: Qty = Decimal('0')
    note: str | None
    #: ``full``, ``partial`` or ``none`` for what still lacks a hold; empty for a fee.
    reserve_state: str | None = None
    #: ``waiting``, ``available``, ``partly_available``, ``sent_back``, ``ready``,
    #: ``partly_ready``, ``handed_over`` or ``partly_handed_over``; empty for a fee.
    fulfillment_state: str | None = None
    #: The goods have arrived for a line that waits: "reserve what is there now".
    goods_available: Qty | None = None
    #: On the shelf, but with less shelf life left than this customer accepts.
    short_dated: Qty | None = None
    #: Why this line cannot change now (``shipped``, ``picking``, ``approval``).
    locked_reason: str | None = None
    #: What the line waits for from runs and deliveries.
    promises: list[PromiseOut] = Field(default_factory=list)


class DocumentOut(BaseModel):
    document_id: UUID
    number: str | None = None
    status: str | None = None
    held_by: str | None = None
    #: ``reserved``, ``waiting_approval``, ``sent_back``, ``shipped``, ``cancelled``,
    #: and for a return ``return_expected`` or ``returned``.
    state: str


class PaymentCreate(BaseModel):
    paid_on: date | None = None
    amount: Decimal = Field(max_digits=14, decimal_places=2)
    method: str | None = Field(default=None, max_length=40)
    note: str | None = None
    version: int | None = None


class MarkPaidRequest(BaseModel):
    version: int | None = None


class PaymentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    order_id: UUID
    paid_on: date
    amount: Money
    method: str | None
    note: str | None
    created_at: datetime


class MoneyOut(BaseModel):
    total_net: Money
    total_tax: Money
    total_gross: Money
    paid: Money
    shipped_gross: Money
    owed_now: Money
    balance_to_return: Money
    #: What marking the order as paid records; zero when nothing is missing.
    rest_to_pay: Money
    payment_state: str
    due_on: date | None


#: The version of ``InvoiceRecordData``. Bumped when a field a reader relies on is
#: renamed, removed or changes meaning; records keep the version they were written with.
INVOICE_SHAPE_VERSION = 1

InvoiceState = Literal['ready', 'sent', 'invoiced', 'failed', 'settled']
#: Why a line's tax rate is zero: the line names no rate (the organization's documents
#: charge no tax), or names 0%.
TaxZeroReason = Literal['not_charged', 'zero_rate']


class InvoiceCustomer(BaseModel):
    """The customer as the partner record said when the record was written."""

    name: str | None
    tax_id: str | None
    email: str | None
    street: str | None
    postal_code: str | None
    city: str | None
    country: str | None
    is_private_person: bool
    #: The order's own delivery address, as typed.
    delivery_address: str | None


class InvoiceLine(BaseModel):
    """A shipped line, or a service billed with it. Money is net of the discount."""

    order_line_id: UUID
    line_number: int
    #: The number of the WZ that shipped it, so lines of several records can be
    #: joined into one invoice; None for services billed with no shipment.
    shipment: str | None
    is_service: bool
    product_code: str | None
    name: str
    quantity: Qty
    unit: str | None
    unit_price_net: UnitMoney
    tax_rate_percent: Money
    tax_zero_reason: TaxZeroReason | None
    net: Money
    tax: Money
    gross: Money


class InvoiceRecordData(BaseModel):
    """The frozen shape of an invoice record (see docs/subsystems/SALES_INVOICING.md)."""

    version: int
    order_number: str
    customer_order_number: str | None
    shipment: str | None
    shipment_document_id: UUID | None
    shipment_date: date
    currency: str | None
    #: Units of the organization's currency per unit of ``currency``, when they differ.
    exchange_rate: Decimal | None
    payment_terms_days: int | None
    customer: InvoiceCustomer
    lines: list[InvoiceLine]
    total_net: Money
    total_tax: Money
    total_gross: Money


class InvoiceRecordOut(BaseModel):
    """A record with where it stands."""

    id: UUID
    order_id: UUID
    state: InvoiceState
    invoice_number: str | None
    invoice_url: str | None
    invoice_id: str | None
    failure_reason: str | None
    retry_may_help: bool | None
    created_at: datetime
    updated_at: datetime
    record: InvoiceRecordData
    #: The plain copy for the clipboard.
    text: str


class InvoiceOutcomeIn(BaseModel):
    """What became of a record: the one report every route sends."""

    outcome: Literal['sent', 'invoiced', 'failed', 'settled']
    #: Required for ``invoiced`` and ``settled``.
    invoice_number: str | None = Field(default=None, max_length=100)
    invoice_url: str | None = Field(
        default=None, max_length=500, pattern=r'^https?://\S+$'
    )
    invoice_id: str | None = Field(default=None, max_length=100)
    #: Required for ``failed``: the program's own words.
    reason: str | None = Field(default=None, max_length=2000)
    #: For ``failed``: whether sending the same record again may succeed.
    retry_may_help: bool = False


class AskedOrderLine(BaseModel):
    """One line as the customer sent it."""

    line_id: UUID
    product_template_id: UUID
    name: str
    quantity: Qty
    unit: str | None
    #: Where the quantity break starts, when the line's price is one.
    price_from_quantity: Qty | None = None


class Asked(BaseModel):
    """What the customer sent, kept beside what the seller confirms."""

    wanted_date: date | None
    customer_reference: str | None
    note: str | None
    total_gross: Money
    lines: list[AskedOrderLine]
    #: The language the customer ordered in, for the mails about this order; kept out of
    #: the order's API shape.
    language: SkipJsonSchema[str | None] = Field(default=None, exclude=True)


HistoryKind = Literal['receipt_mailed', 'team_notified']


class OrderHistoryEntry(BaseModel):
    """What the submitting module did about an order, for its history."""

    at: datetime
    #: ``receipt_mailed``: the customer was mailed that the order waits.
    #: ``team_notified``: these people were told, and this address mailed.
    kind: HistoryKind
    email: str | None = None
    names: list[str] = Field(default_factory=list)


class SameOrder(BaseModel):
    """An earlier order of the same customer asking for the same on the same day."""

    order_id: UUID
    number: str
    created_at: datetime


class OfferBreak(BaseModel):
    min_quantity: Qty
    net_price: UnitMoney
    gross_price: UnitMoney


class OfferProduct(BaseModel):
    """A product one customer may order, at that customer's price."""

    product_template_id: UUID
    name: str
    uom_id: UUID | None
    unit: str | None
    net_price: UnitMoney
    gross_price: UnitMoney
    #: The least quantity that has a price; ``None`` when any quantity has one.
    min_quantity: Qty | None
    breaks: list[OfferBreak]
    tax_rate: Decimal | None
    #: Own stock free on the dispatch place's shelf.
    free_quantity: Qty
    #: With nothing free, the day a planned run or an open purchase can cover it.
    available_from: date | None = None


class CustomerOffer(BaseModel):
    currency: str | None
    #: Where the seller delivers to this customer: their terms', else the partner's.
    delivery_address: str | None = None
    products: list[OfferProduct]


class BasketLine(BaseModel):
    product_template_id: UUID
    name: str
    quantity: Qty
    unit_price: UnitMoney
    tax_rate: Decimal | None
    net: Money
    tax: Money | None
    gross: Money


class Basket(BaseModel):
    """A basket priced as the order made of it will be."""

    currency: str | None
    lines: list[BasketLine]
    total_net: Money
    total_tax: Money
    total_gross: Money


CustomerOrderState = Literal[
    'waiting',
    'confirmed',
    'partly_shipped',
    'shipped',
    'closed',
    'refused',
    'withdrawn',
    'cancelled',
]


class CustomerOrderLine(BaseModel):
    product_template_id: UUID | None
    name: str
    #: Zero for a line the seller took off.
    quantity: Qty
    #: ``None`` for a line the seller added, and on an order nobody submitted.
    asked_quantity: Qty | None
    unit_price: UnitMoney | None
    line_gross: Money | None
    #: When the last goods the line still waits for are due.
    expected_on: date | None = None


class CustomerPackingList(BaseModel):
    """The packing list of one completed shipment."""

    document_id: UUID
    number: str


class CustomerOrder(BaseModel):
    """An order as its customer may read it: no internal note, name or cost."""

    id: UUID
    number: str
    state: CustomerOrderState
    sent_at: datetime
    currency: str | None
    total_gross: Money
    asked_total_gross: Money | None
    wanted_date: date | None
    #: The day the seller has for it.
    promised_date: date | None
    confirmed_at: datetime | None = None
    #: When it was refused, withdrawn, cancelled or closed.
    ended_at: datetime | None = None
    shipped_on: date | None = None
    #: The order's money as the seller's screens show it.
    payment_state: str
    paid: Money
    owed_now: Money
    balance_to_return: Money
    due_on: date | None
    overpaid: bool
    customer_reference: str | None
    note: str | None
    #: Why it was refused, or what the customer said on withdrawing it.
    reason: str | None
    lines: list[CustomerOrderLine]
    #: Of the shipments that left packed; empty where nobody packed them.
    packing_lists: list[CustomerPackingList] = []


class CustomerLastLine(BaseModel):
    #: The order the line is read from.
    order_number: str
    #: The seller's day for that order, else the one the customer asked for.
    day: date | None
    #: The note the customer sent with that order; none for an order without one.
    note: str | None
    product_template_id: UUID
    name: str
    quantity: Qty


class ConfirmationOrder(BaseModel):
    """The order a block of the confirmation e-mail is asked about."""

    id: UUID
    number: str
    partner_id: UUID


class OrderOut(BaseModel):
    id: UUID
    number: str
    status: str
    urgent: bool
    shipping_state: str
    origin: str
    partner_id: UUID | None
    partner_name: str | None
    #: The customer's address and phone, so the screen can say how to reach them.
    partner_email: str | None = None
    partner_phone: str | None = None
    #: Whether a mail about this order can reach the customer: they have a usable
    #: address and a server sends.
    mails_customer: bool
    promised_date: date | None
    fulfillment: str = 'delivery'
    customer_reference: str | None
    delivery_address: str | None
    payment_terms_days: int | None
    note: str | None
    currency: str | None
    exchange_rate: Decimal | None
    valid_until: date | None
    dispatch_location_id: UUID | None
    version: int
    ended_by: str | None
    ended_reason: str | None
    ended_at: datetime | None
    #: Who ended it on the seller's side.
    ended_by_name: str | None = None
    #: Set on an order the customer submitted.
    asked: Asked | None = None
    history: list[OrderHistoryEntry] = Field(default_factory=list)
    #: Set while such an order waits and an earlier one asks for the same.
    same_as: SameOrder | None = None
    last_shipped_on: date | None
    external_invoice_number: str | None
    confirmed_at: datetime | None
    created_at: datetime
    late: bool
    #: Purchase orders are on, so a short line can be ordered from a supplier.
    can_order_from_supplier: bool = False
    money: MoneyOut
    lines: list[LineOut]
    documents: list[DocumentOut]
    payments: list[PaymentOut]
    invoice_records: list[InvoiceRecordOut]


class OrderRowLine(BaseModel):
    """A line of an order as the list row names it."""

    name: str
    quantity: Qty
    unit: str | None = None
    is_stock: bool = True


class OrderRow(BaseModel):
    id: UUID
    number: str
    status: str
    urgent: bool
    shipping_state: str
    payment_state: str
    origin: str
    partner_id: UUID | None
    partner_name: str | None
    promised_date: date | None
    fulfillment: str = 'delivery'
    customer_reference: str | None
    currency: str | None
    total_gross: Decimal
    owed_now: Decimal
    late: bool
    created_at: datetime
    #: The line names and quantities, so a list row says what the order is.
    lines: list[OrderRowLine] = Field(default_factory=list)


class TermsIn(BaseModel):
    price_list_id: UUID | None = None
    payment_terms_days: int | None = Field(default=None, ge=0, le=365)
    delivery_address: str | None = None
    #: The share of a product's shelf life this customer's goods must still have.
    min_shelf_life_percent: int | None = Field(default=None, ge=1, le=100)
    #: Standing orders are written as offers instead of confirmed orders.
    standing_as_offer: bool = False
    #: Absent on a first save; the stored number when it is changed.
    version: int | None = None


class TermsOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    partner_id: UUID
    price_list_id: UUID | None
    payment_terms_days: int | None
    delivery_address: str | None
    min_shelf_life_percent: int | None
    standing_as_offer: bool
    #: The currency this customer's orders are priced in: their list's, else ours.
    currency: str | None = None
    version: int


class BasePriceIn(BaseModel):
    price: Decimal = Field(ge=0, max_digits=14, decimal_places=6)
    version: int | None = None


class CustomerPriceIn(BaseModel):
    price: Decimal = Field(ge=0, max_digits=14, decimal_places=6)
    version: int | None = None


class PriceListIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    #: -100 gives the goods away; anything lower would price them below zero.
    rule_percent: Decimal | None = Field(
        default=None, ge=-100, max_digits=6, decimal_places=2
    )
    currency: str | None = Currency
    version: int | None = None


class PriceRowIn(BaseModel):
    product_template_id: UUID
    min_quantity: Decimal = Field(
        default=Decimal('1'), gt=0, max_digits=12, decimal_places=3
    )
    price: Decimal = Field(ge=0, max_digits=14, decimal_places=6)


class PriceRowOut(BaseModel):
    id: UUID
    product_template_id: UUID
    product_name: str
    #: The symbol of the unit the quantity counts and the price is for.
    unit: str | None
    min_quantity: Decimal
    price: Decimal


class PriceListOut(BaseModel):
    id: UUID
    name: str
    rule_percent: Decimal | None
    currency: str | None
    version: int
    rows: list[PriceRowOut]
    customer_ids: list[UUID]
    #: Their names, in alphabetical order.
    customer_names: list[str]


class PriceLine(BaseModel):
    """A product on the Prices screen."""

    product_template_id: UUID
    name: str
    unit: str | None
    base_price: Decimal | None
    #: The price the chosen list or customer gives and where it comes from.
    price: Decimal | None
    source: str | None
    #: The list's name for the two list sources.
    source_name: str | None = None
    tax_rate: Decimal | None
    #: The stored number of the base price (base scope) or the customer's own price
    #: (customer scope), to name on a change; None when there is none yet.
    version: int | None = None
    #: Present only with the margin permission.
    cost: Decimal | None = None
    margin_percent: Decimal | None = None
    no_cost: bool | None = None


class SettingsOut(BaseModel):
    dispatch_location_id: UUID | None
    default_dispatch_location_id: UUID | None


class SettingsIn(BaseModel):
    dispatch_location_id: UUID | None = None


class SalesProductHit(BaseModel):
    id: UUID
    name: str
    sku: str | None
    barcode: str | None
    uom_id: UUID | None
    unit: str | None
    #: The price this customer would get for one piece, when anything prices it.
    price: Decimal | None
    price_source: str | None
    tax_rate: Decimal | None


class StandingProblem(BaseModel):
    partner_id: UUID
    partner_name: str | None
    problem: str


class StartCounts(BaseModel):
    late: int
    ready_to_ship: int
    waiting_for_goods: int
    goods_arrived: int
    owed_now: Decimal
    owed_orders: int
    #: Orders customers sent that wait to be confirmed.
    to_confirm: int


class StartTodo(BaseModel):
    order_id: UUID
    number: str
    partner_name: str | None
    #: ``delivery`` or ``pickup``, so the row words its next step accordingly.
    fulfillment: str = 'delivery'
    #: ``late``, ``arrived``, ``waiting``, ``ready``, ``sent_back``, ``changed``,
    #: ``invoice_failed`` or ``confirm``.
    kind: str
    promised_date: date | None
    #: Past its promised date: the Late tile and filter count it, whatever the row's
    #: next step is.
    late: bool = False
    urgent: bool = False
    document_id: UUID | None = None
    document_number: str | None = None
    #: What the order waits for, and what changed about it.
    promises: list[PromiseOut] = Field(default_factory=list)
    #: Goods are still missing for the order: the Waiting tile and filter count it, even
    #: when part of it is reserved and ready.
    waiting: bool = False
    #: For ``confirm``, an order a customer sent: how many lines it has, when it
    #: came, the day asked for and the goods there is less of than asked.
    line_count: int | None = None
    received_at: datetime | None = None
    wanted_date: date | None = None
    short_lines: list[str] = Field(default_factory=list)


class StartOwed(BaseModel):
    order_id: UUID
    number: str
    partner_name: str | None
    owed_now: Decimal
    due_on: date | None
    currency: str | None


class StartOut(BaseModel):
    counts: StartCounts
    #: Any order or offer was ever written, whatever its state now.
    has_orders: bool
    todo: list[StartTodo]
    owed: list[StartOwed]
    #: Standing orders whose last due order needs a person.
    standing_problems: list[StandingProblem] = Field(default_factory=list)


class PartnerSalesOut(BaseModel):
    terms: TermsOut | None
    orders: list[OrderRow]
    month_sales: Decimal
    owed_now: Decimal
    last_order_id: UUID | None


class ReportTotals(BaseModel):
    """Net amounts in the organization's currency."""

    sales: Money
    #: The part of sales that is services and fees.
    services: Money
    #: The part of sales that is goods whose cost is not known.
    without_cost: Money
    #: Cost and margin of the goods whose cost is known; ``None`` when there are none.
    cost: Money | None
    margin: Money | None
    margin_percent: Decimal | None
    owed_now: Money
    owing_customers: int


class ReportProduct(BaseModel):
    product_template_id: UUID | None
    name: str
    is_service: bool
    quantity: Qty
    unit: str | None
    sales: Money
    sales_without_cost: Money
    cost: Money | None
    margin: Money | None
    margin_percent: Decimal | None


class ReportCustomer(BaseModel):
    partner_id: UUID | None
    name: str | None
    orders: int
    sales: Money
    #: The part of sales that is services and fees, so a reader can tell it apart.
    services: Money
    sales_without_cost: Money
    margin: Money | None
    margin_percent: Decimal | None


class SalesReportOut(BaseModel):
    date_from: date
    date_to: date
    currency: str | None
    totals: ReportTotals
    products: list[ReportProduct]
    customers: list[ReportCustomer]


class HeldPlace(BaseModel):
    id: UUID
    name: str


class HeldLine(BaseModel):
    """One product at the partner's place."""

    product_template_id: UUID
    name: str
    unit: str | None
    on_record: Qty
    #: Set once what is left is given.
    sold: Qty | None = None
    unit_price: Price | None = None
    value: Money | None = None


class HeldOut(BaseModel):
    places: list[HeldPlace]
    location_id: UUID | None
    last_settled_on: date | None = None
    price_list_name: str | None = None
    #: The currency the prices and total are in: the partner's list's, else ours.
    currency: str | None = None
    #: The last rate used for that currency; None until one is given.
    exchange_rate: Decimal | None = None
    lines: list[HeldLine]
    total_net: Money


class SendRequest(BaseModel):
    pass


class MessageIn(BaseModel):
    """An e-mail or a text message, as pasted."""

    text: str = Field(min_length=1, max_length=20000)


class OrderDraftLine(BaseModel):
    """One thing ordered, for the person to check."""

    #: The line as the message has it.
    written: str
    #: The goods as the message calls them.
    name: str
    #: Empty when the message gives none: the person types it.
    quantity: Qty | None
    #: Empty when no single product answers to the name.
    product_template_id: UUID | None = None
    product_name: str | None = None
    #: Today's price for this customer; saving resolves it again.
    price: Decimal | None = None
    price_source: str | None = None


class OrderDraft(BaseModel):
    """An order read from a message. Nothing of it is saved."""

    #: Empty when the message points at no single customer.
    partner_id: UUID | None
    #: Who the message says is ordering.
    customer_name: str | None
    customer_reference: str | None
    promised_date: date | None
    note: str | None
    lines: list[OrderDraftLine]


class OrderImportResult(BaseModel):
    """What an import made and what it refused."""

    created: int
    refused: int
    orders: list[str]
    #: The first refused rows with their reasons; the file has them all.
    errors: list[dict[str, Any]]
    refused_file: dict[str, str] | None
