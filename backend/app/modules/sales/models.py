"""Sales module models: orders and their lines, payments, invoice records and prices.

Money on an order is written from its inputs on every save (``_totals``): a line's net,
tax and gross are never read back as input. Quantities and amounts are ``Numeric``.
"""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.module_sdk import PRICE_MAX_DIGITS, PRICE_SCALE, CoreModelBase, utc_now

#: What an order is. ``OFFER`` reserves nothing; ``AWAITING`` is an order a
#: customer sent that the seller has not confirmed; ``CONFIRMED`` holds stock
#: through its WZs; ``CLOSED`` and ``CANCELLED`` are ends. Shipping progress is
#: derived from the lines, never stored here.
ORDER_STATUSES = ('OFFER', 'AWAITING', 'CONFIRMED', 'CLOSED', 'CANCELLED')
#: Where an order came from.
ORDER_ORIGINS = ('typed', 'imported', 'message', 'link', 'standing')
#: How the ordered goods reach the customer: delivered or collected in person.
ORDER_FULFILLMENTS = ('delivery', 'pickup')
#: Who ended an order.
ENDED_BY = ('seller', 'customer')
#: Where an invoice record stands. ``READY`` waits for an invoice, ``SENT`` was
#: taken by a program that has not answered yet, ``INVOICED`` carries what the
#: program answered, ``FAILED`` why it could not, and ``SETTLED`` the number a
#: person typed.
INVOICE_STATES = ('ready', 'sent', 'invoiced', 'failed', 'settled')


def _org_fk() -> 'Mapped[uuid.UUID]':
    return mapped_column(ForeignKey('organizations.id', ondelete='CASCADE'), index=True)


class SalesOrder(CoreModelBase):
    """An offer or an order of one customer."""

    __tablename__ = 'sales_orders'
    __table_args__ = (
        UniqueConstraint(
            'organization_id', 'number', name='uq_sales_orders_org_number'
        ),
        Index(
            'uq_sales_orders_submit_key',
            'organization_id',
            'partner_id',
            'submit_key',
            unique=True,
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = _org_fk()
    number: Mapped[str] = mapped_column(String(50), index=True)
    status: Mapped[str] = mapped_column(String(12), default='OFFER', index=True)
    #: Served before the others when awaited goods arrive.
    urgent: Mapped[bool] = mapped_column(Boolean, default=False)
    origin: Mapped[str] = mapped_column(String(10), default='typed')
    #: What the customer sent (``_customer.Asked``), written once with an order
    #: the customer submitted and never rewritten: what the seller changes and
    #: confirms stands on the order and its lines beside it.
    asked: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    #: The submitting page's key: one key of one customer writes one order.
    submit_key: Mapped[str | None] = mapped_column(String(64))
    #: What the submitting module told the order's history, oldest first.
    history: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)
    partner_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('partners.id', ondelete='SET NULL'), index=True
    )
    promised_date: Mapped[date | None] = mapped_column(Date)
    #: ``delivery`` or ``pickup``; the screens word the state accordingly.
    fulfillment: Mapped[str] = mapped_column(
        String(10), default='delivery', server_default='delivery'
    )
    customer_reference: Mapped[str | None] = mapped_column(String(100))
    delivery_address: Mapped[str | None] = mapped_column(Text)
    payment_terms_days: Mapped[int | None] = mapped_column(Integer)
    note: Mapped[str | None] = mapped_column(Text)
    currency: Mapped[str | None] = mapped_column(String(3))
    #: Units of the organization's currency per unit of ``currency``; typed.
    exchange_rate: Mapped[Decimal | None] = mapped_column(Numeric(18, 8))
    valid_until: Mapped[date | None] = mapped_column(Date)
    dispatch_location_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='SET NULL')
    )
    #: Bumped by every write under the order's row lock; a save against an
    #: older number is refused with 409.
    version: Mapped[int] = mapped_column(Integer, default=1)
    ended_by: Mapped[str | None] = mapped_column(String(10))
    ended_reason: Mapped[str | None] = mapped_column(Text)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_by_user: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    #: Day of the latest completed shipment; the payment term counts from it.
    last_shipped_on: Mapped[date | None] = mapped_column(Date)
    #: Day the latest returned goods came back in.
    last_returned_on: Mapped[date | None] = mapped_column(Date)
    external_invoice_number: Mapped[str | None] = mapped_column(String(100))
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    lines: Mapped[list['SalesOrderLine']] = relationship(
        back_populates='order',
        cascade='all, delete-orphan',
        order_by='SalesOrderLine.line_number',
        lazy='selectin',
    )
    payments: Mapped[list['SalesPayment']] = relationship(
        back_populates='order',
        cascade='all, delete-orphan',
        order_by='SalesPayment.paid_on',
        lazy='selectin',
    )
    documents: Mapped[list['SalesOrderDocument']] = relationship(
        back_populates='order',
        cascade='all, delete-orphan',
        order_by='SalesOrderDocument.created_at',
        lazy='selectin',
    )
    promises: Mapped[list['SalesPromise']] = relationship(
        back_populates='order',
        cascade='all, delete-orphan',
        order_by='SalesPromise.created_at',
        lazy='selectin',
    )
    invoice_records: Mapped[list['SalesInvoiceRecord']] = relationship(
        back_populates='order',
        cascade='all, delete-orphan',
        order_by='SalesInvoiceRecord.created_at',
        lazy='selectin',
    )


class SalesOrderLine(CoreModelBase):
    """A stock or non-stock line; the price is copied here with its source."""

    __tablename__ = 'sales_order_lines'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('sales_orders.id', ondelete='CASCADE'), index=True
    )
    line_number: Mapped[int] = mapped_column(Integer, default=1)
    product_template_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('product_templates.id', ondelete='SET NULL')
    )
    name: Mapped[str] = mapped_column(String(255))
    #: False for a delivery fee or a service: it never reaches the WZ.
    is_stock: Mapped[bool] = mapped_column(Boolean, default=True)
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    uom_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey('uoms.id'))
    #: The resolved net price before the discount, copied once.
    list_price: Mapped[Decimal | None] = mapped_column(
        Numeric(PRICE_MAX_DIGITS, PRICE_SCALE)
    )
    #: ``customer``, ``list_row``, ``list_rule``, ``base`` or ``typed``.
    price_source: Mapped[str | None] = mapped_column(String(12))
    price_source_name: Mapped[str | None] = mapped_column(String(120))
    discount_percent: Mapped[Decimal] = mapped_column(
        Numeric(5, 2), default=Decimal('0')
    )
    #: The discounted net unit price rounded to the cent: what the WZ gets.
    unit_price: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    tax_rate: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    promised_date: Mapped[date | None] = mapped_column(Date)
    line_net: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))
    line_tax: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))
    line_gross: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))
    #: Recomputed from every WZ and return of the order, from scratch, under its
    #: lock. Shipped is what the customer keeps: the returns are taken off it.
    quantity_shipped: Mapped[Decimal] = mapped_column(
        Numeric(12, 3), default=Decimal('0.000')
    )
    quantity_returned: Mapped[Decimal] = mapped_column(
        Numeric(12, 3), default=Decimal('0.000')
    )
    quantity_reserved: Mapped[Decimal] = mapped_column(
        Numeric(12, 3), default=Decimal('0.000')
    )
    note: Mapped[str | None] = mapped_column(Text)

    order: Mapped[SalesOrder] = relationship(back_populates='lines')

    @property
    def quantity_delivered(self) -> Decimal:
        """What has left for this line, whether or not it came back.

        The order does not owe returned goods a second time.
        """

        return self.quantity_shipped + self.quantity_returned


class SalesOrderDocument(CoreModelBase):
    """A WZ the order created; the order reads its state whenever it is shown."""

    __tablename__ = 'sales_order_documents'
    __table_args__ = (
        UniqueConstraint('document_id', name='uq_sales_order_documents_document'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('sales_orders.id', ondelete='CASCADE'), index=True
    )
    #: No foreign key: the document is the warehouse's table.
    document_id: Mapped[uuid.UUID] = mapped_column(index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now
    )

    order: Mapped[SalesOrder] = relationship(back_populates='documents')


class SalesPromise(CoreModelBase):
    """Goods an order line waits for from one source: a planned run or a purchase line.

    ``quantity`` is what is still awaited. An ``open`` promise gets its WZ when
    the source's goods arrive; a ``filled`` one has it; a ``lost`` one will get
    nothing more from this source. ``change`` says what last happened to the
    source, for the order and Start to show.
    """

    __tablename__ = 'sales_promises'
    __table_args__ = (Index('ix_sales_promises_source', 'source_group_id'),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = _org_fk()
    order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('sales_orders.id', ondelete='CASCADE'), index=True
    )
    line_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('sales_order_lines.id', ondelete='CASCADE'), index=True
    )
    #: ``run`` or ``purchase``. No foreign keys: the sources are other modules'.
    source_type: Mapped[str] = mapped_column(String(10))
    source_id: Mapped[uuid.UUID] = mapped_column()
    #: The run, or the purchase order: what the source's events name.
    source_group_id: Mapped[uuid.UUID] = mapped_column()
    source_number: Mapped[str | None] = mapped_column(String(50))
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    #: The source's day as last read.
    expected_date: Mapped[date | None] = mapped_column(Date)
    #: What had arrived at the source when this promise last looked.
    arrived_seen: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal('0'))
    status: Mapped[str] = mapped_column(String(10), default='open')
    #: ``moved``, ``short`` or ``cancelled``.
    change: Mapped[str | None] = mapped_column(String(10))
    previous_date: Mapped[date | None] = mapped_column(Date)
    #: How much of it a short source will not bring, or has not brought yet.
    missing: Mapped[Decimal | None] = mapped_column(Numeric(12, 3))
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now
    )

    order: Mapped[SalesOrder] = relationship(back_populates='promises')


class SalesPayment(CoreModelBase):
    """One payment (or, negative, a refund)."""

    __tablename__ = 'sales_payments'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = _org_fk()
    order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('sales_orders.id', ondelete='CASCADE'), index=True
    )
    paid_on: Mapped[date] = mapped_column(Date)
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    method: Mapped[str | None] = mapped_column(String(40))
    note: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now
    )

    order: Mapped[SalesOrder] = relationship(back_populates='payments')


class SalesInvoiceRecord(CoreModelBase):
    """What one shipment makes ready to invoice, and what became of it.

    ``data`` is written once, from the order, and never rewritten: its shape is
    ``InvoiceRecordData`` and carries its own version. Only the state and what
    the invoicing program or the person answered change afterwards.
    """

    __tablename__ = 'sales_invoice_records'
    __table_args__ = (
        UniqueConstraint('document_id', name='uq_sales_invoice_records_document'),
        Index(
            'ix_sales_invoice_records_state', 'organization_id', 'state', 'created_at'
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = _org_fk()
    order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('sales_orders.id', ondelete='CASCADE'), index=True
    )
    #: The WZ that shipped it, with no foreign key: the document is the
    #: warehouse's table. Empty for the services of an order ended by hand.
    document_id: Mapped[uuid.UUID | None] = mapped_column()
    data: Mapped[dict[str, Any]] = mapped_column(JSONB)
    state: Mapped[str] = mapped_column(String(10), default='ready')
    invoice_number: Mapped[str | None] = mapped_column(String(100))
    invoice_url: Mapped[str | None] = mapped_column(String(500))
    invoice_id: Mapped[str | None] = mapped_column(String(100))
    failure_reason: Mapped[str | None] = mapped_column(Text)
    retry_may_help: Mapped[bool | None] = mapped_column(Boolean)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )
    order: Mapped[SalesOrder] = relationship(back_populates='invoice_records')


class SalesBasePrice(CoreModelBase):
    """A product's base net price, in the organization's currency."""

    __tablename__ = 'sales_base_prices'
    __table_args__ = (
        UniqueConstraint(
            'organization_id', 'product_template_id', name='uq_sales_base_price'
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = _org_fk()
    product_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE')
    )
    price: Mapped[Decimal] = mapped_column(Numeric(PRICE_MAX_DIGITS, PRICE_SCALE))
    version: Mapped[int] = mapped_column(Integer, default=1)


class SalesPriceList(CoreModelBase):
    """A named list: a rule on the base price and rows with minimum quantities."""

    __tablename__ = 'sales_price_lists'
    __table_args__ = (
        UniqueConstraint('organization_id', 'name', name='uq_sales_price_list_name'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = _org_fk()
    name: Mapped[str] = mapped_column(String(120))
    #: Percent added to the base price: -20 is "20% below the base"; empty means
    #: the list has no rule and only its rows apply.
    rule_percent: Mapped[Decimal | None] = mapped_column(Numeric(6, 2))
    currency: Mapped[str | None] = mapped_column(String(3))
    version: Mapped[int] = mapped_column(Integer, default=1)

    rows: Mapped[list['SalesPriceListRow']] = relationship(
        cascade='all, delete-orphan',
        lazy='selectin',
        order_by='SalesPriceListRow.min_quantity',
    )


class SalesPriceListRow(CoreModelBase):
    """A fixed price for a product in a list, from a minimum quantity."""

    __tablename__ = 'sales_price_list_rows'
    __table_args__ = (
        UniqueConstraint(
            'price_list_id',
            'product_template_id',
            'min_quantity',
            name='uq_sales_price_list_row',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = _org_fk()
    price_list_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('sales_price_lists.id', ondelete='CASCADE'), index=True
    )
    product_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE')
    )
    min_quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=Decimal('1'))
    price: Mapped[Decimal] = mapped_column(Numeric(PRICE_MAX_DIGITS, PRICE_SCALE))


class SalesCustomerTerms(CoreModelBase):
    """What the module knows of a customer: list, payment terms, address."""

    __tablename__ = 'sales_customer_terms'
    __table_args__ = (
        UniqueConstraint(
            'organization_id', 'partner_id', name='uq_sales_terms_partner'
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = _org_fk()
    partner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('partners.id', ondelete='CASCADE')
    )
    price_list_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('sales_price_lists.id', ondelete='SET NULL')
    )
    payment_terms_days: Mapped[int | None] = mapped_column(Integer)
    delivery_address: Mapped[str | None] = mapped_column(Text)
    #: The share of a product's shelf life that must be left when its goods
    #: reach this customer, in percent; empty asks for none.
    min_shelf_life_percent: Mapped[int | None] = mapped_column(Integer)
    #: The customer's standing orders are written as offers, not confirmed.
    standing_as_offer: Mapped[bool] = mapped_column(Boolean, default=False)
    version: Mapped[int] = mapped_column(Integer, default=1)


class SalesStandingOrder(CoreModelBase):
    """The same goods for one customer every so many days."""

    __tablename__ = 'sales_standing_orders'
    __table_args__ = (Index('ix_sales_standing_orders_due', 'next_date'),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = _org_fk()
    partner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('partners.id', ondelete='CASCADE'), index=True
    )
    every_days: Mapped[int] = mapped_column(Integer)
    #: The day the next order is written; it moves on by ``every_days``.
    next_date: Mapped[date] = mapped_column(Date)
    #: The last day an order may be written on; empty never ends.
    end_date: Mapped[date | None] = mapped_column(Date)
    #: Why the last due order was not written, or not confirmed, as told then.
    problem: Mapped[str | None] = mapped_column(Text)
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now
    )

    lines: Mapped[list['SalesStandingLine']] = relationship(
        cascade='all, delete-orphan',
        lazy='selectin',
        order_by='SalesStandingLine.line_number',
    )


class SalesStandingLine(CoreModelBase):
    """A product, or a fee with its price, of a standing order."""

    __tablename__ = 'sales_standing_lines'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = _org_fk()
    standing_order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('sales_standing_orders.id', ondelete='CASCADE'), index=True
    )
    line_number: Mapped[int] = mapped_column(Integer, default=1)
    product_template_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE')
    )
    name: Mapped[str | None] = mapped_column(String(255))
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    #: Only for a fee, which no price list prices; a product takes the day's price.
    unit_price: Mapped[Decimal | None] = mapped_column(
        Numeric(PRICE_MAX_DIGITS, PRICE_SCALE)
    )


class SalesCustomerPrice(CoreModelBase):
    """One customer's own fixed price for a product; it wins over any list."""

    __tablename__ = 'sales_customer_prices'
    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'partner_id',
            'product_template_id',
            name='uq_sales_customer_price',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = _org_fk()
    partner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('partners.id', ondelete='CASCADE'), index=True
    )
    product_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE')
    )
    price: Mapped[Decimal] = mapped_column(Numeric(PRICE_MAX_DIGITS, PRICE_SCALE))
    version: Mapped[int] = mapped_column(Integer, default=1)


class SalesSettings(CoreModelBase):
    """The organization's module settings."""

    __tablename__ = 'sales_settings'
    __table_args__ = (
        UniqueConstraint('organization_id', name='uq_sales_settings_org'),
        Index('ix_sales_settings_org', 'organization_id'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE')
    )
    #: Where a WZ takes its goods from; empty follows the warehouse's default.
    dispatch_location_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='SET NULL')
    )
