"""Tables of the rentals module.

A booking is a promise for a window. A line names one asset, or a model and a count that
pickup resolves to assets. A block is time an asset cannot be booked. Nothing here
stores "late": overdue is read from the window and the status.
"""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func

from app.core.module_sdk import CoreModelBase

BOOKING_STATUSES = ('RESERVED', 'PICKED_UP', 'RETURNED', 'CANCELLED')
LINE_KINDS = ('asset', 'model')
BLOCK_SOURCES = ('MANUAL', 'SERVICE')
CONDITIONS = ('GOOD', 'DAMAGED', 'NEEDS_REPAIR')


class RentalKit(CoreModelBase):
    """A named set of assets or models handed out together.

    Not a second stock register: a booking line that names a kit is stored as one line
    per member, each carrying the kit's id and name. The code is what a scanner reads to
    take the whole set at once.
    """

    __tablename__ = 'rental_kits'
    __table_args__ = (
        Index('uq_rental_kits_org_name', 'organization_id', 'name', unique=True),
        Index('uq_rental_kits_org_code', 'organization_id', 'code', unique=True),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    name: Mapped[str] = mapped_column(String(255))
    code: Mapped[str] = mapped_column(String(32))
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    members: Mapped[list['RentalKitMember']] = relationship(
        back_populates='kit',
        cascade='all, delete-orphan',
        order_by='RentalKitMember.created_at',
    )


class RentalKitMember(CoreModelBase):
    """One member of a kit: a specific asset, or a model and a count."""

    __tablename__ = 'rental_kit_members'
    __table_args__ = (
        CheckConstraint(
            '(item_id IS NOT NULL AND model IS NULL) '
            'OR (item_id IS NULL AND model IS NOT NULL)',
            name='ck_rental_kit_members_one_kind',
        ),
        CheckConstraint('quantity > 0', name='ck_rental_kit_members_quantity'),
        Index('ix_rental_kit_members_org_kit', 'organization_id', 'kit_id'),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    kit_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('rental_kits.id', ondelete='CASCADE'), index=True
    )
    item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('items.id', ondelete='CASCADE'), nullable=True
    )
    model: Mapped[str | None] = mapped_column(String(255), nullable=True)
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    kit: Mapped[RentalKit] = relationship(back_populates='members')


class RentalBooking(CoreModelBase):
    """One promise of equipment for a window."""

    __tablename__ = 'rental_bookings'
    __table_args__ = (
        CheckConstraint(
            "status IN ('RESERVED', 'PICKED_UP', 'RETURNED', 'CANCELLED')",
            name='ck_rental_bookings_status',
        ),
        Index(
            'ix_rental_bookings_org_window', 'organization_id', 'starts_at', 'ends_at'
        ),
        Index('ix_rental_bookings_org_status', 'organization_id', 'status'),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    status: Mapped[str] = mapped_column(String(20), default='RESERVED')

    # A partner, a user of this organization, or somebody outside it with a name and an
    # e-mail. The name is kept so the row still reads after a partner is removed.
    borrower_partner_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('partners.id', ondelete='SET NULL'), nullable=True, index=True
    )
    borrower_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'), nullable=True, index=True
    )
    borrower_name: Mapped[str] = mapped_column(String(255))
    borrower_email: Mapped[str | None] = mapped_column(String(255), nullable=True)

    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    note: Mapped[str | None] = mapped_column(Text, nullable=True)

    # When it actually left and came back; the window above is the promise.
    picked_up_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    returned_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # The end reminder goes out once per booking, the late one once per
    # organization-local day.
    end_reminder_sent_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    late_reminder_sent_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    # When ``rentals.overdue`` went out: it is announced once.
    overdue_announced_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    lines: Mapped[list['RentalBookingLine']] = relationship(
        back_populates='booking',
        cascade='all, delete-orphan',
        order_by='RentalBookingLine.created_at',
    )
    units: Mapped[list['RentalBookingUnit']] = relationship(
        back_populates='booking',
        cascade='all, delete-orphan',
        order_by='RentalBookingUnit.created_at, RentalBookingUnit.id',
    )

    @property
    def is_late(self) -> bool:
        """Late is read, never stored: a picked-up booking past its end."""
        return self.status == 'PICKED_UP' and self.ends_at < datetime.now(UTC)

    @property
    def held_from(self) -> datetime:
        """When the booking starts holding its units: earlier than its window after an
        early hand-out.
        """
        if self.picked_up_at is not None:
            return min(self.starts_at, self.picked_up_at)
        return self.starts_at


class RentalBookingLine(CoreModelBase):
    """A line of a booking: one asset, or a model and a count."""

    __tablename__ = 'rental_booking_lines'
    __table_args__ = (
        CheckConstraint(
            '(item_id IS NOT NULL AND model IS NULL) '
            'OR (item_id IS NULL AND model IS NOT NULL)',
            name='ck_rental_booking_lines_one_kind',
        ),
        CheckConstraint('quantity > 0', name='ck_rental_booking_lines_quantity'),
        Index('ix_rental_booking_lines_org_item', 'organization_id', 'item_id'),
        Index('ix_rental_booking_lines_org_model', 'organization_id', 'model'),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    booking_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('rental_bookings.id', ondelete='CASCADE'), index=True
    )
    item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('items.id', ondelete='CASCADE'), nullable=True
    )
    model: Mapped[str | None] = mapped_column(String(255), nullable=True)
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    # The kit this line came from; the name stays after the kit is deleted.
    kit_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('rental_kits.id', ondelete='SET NULL'), nullable=True, index=True
    )
    kit_name: Mapped[str | None] = mapped_column(String(255), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    booking: Mapped[RentalBooking] = relationship(back_populates='lines')
    units: Mapped[list['RentalBookingUnit']] = relationship(
        back_populates='line',
        cascade='all, delete-orphan',
        order_by='RentalBookingUnit.created_at, RentalBookingUnit.id',
    )

    @property
    def unresolved_count(self) -> int:
        """How many units of a model line pickup has not named yet."""
        return max(0, self.quantity - len(self.units))


class RentalBookingUnit(CoreModelBase):
    """The specific asset a line is (or was) handed out as.

    A specific line has its unit from the start; a model line gets one per scan at
    pickup. The equipment assignment the pickup opened is kept so the return closes that
    same hand-out.
    """

    __tablename__ = 'rental_booking_units'
    __table_args__ = (
        Index('ix_rental_booking_units_org_item', 'organization_id', 'item_id'),
        Index('uq_rental_booking_units_line_item', 'line_id', 'item_id', unique=True),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    booking_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('rental_bookings.id', ondelete='CASCADE'), index=True
    )
    line_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('rental_booking_lines.id', ondelete='CASCADE'), index=True
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('items.id', ondelete='CASCADE'), index=True
    )
    assignment_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('equipment_assignments.id', ondelete='SET NULL'), nullable=True
    )
    condition: Mapped[str | None] = mapped_column(String(30), nullable=True)
    return_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    returned_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    booking: Mapped[RentalBooking] = relationship(back_populates='units')
    line: Mapped[RentalBookingLine] = relationship(back_populates='units')


class RentalBlock(CoreModelBase):
    """Time an asset cannot be booked: maintenance, repair, or a manual hold."""

    __tablename__ = 'rental_blocks'
    __table_args__ = (
        CheckConstraint(
            "source IN ('MANUAL', 'SERVICE')", name='ck_rental_blocks_source'
        ),
        CheckConstraint('ends_at > starts_at', name='ck_rental_blocks_window_order'),
        Index(
            'ix_rental_blocks_org_item_window',
            'organization_id',
            'item_id',
            'starts_at',
        ),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('items.id', ondelete='CASCADE'), index=True
    )
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    reason: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(20), default='MANUAL')
    # The return that opened a service block, so the screen can say why.
    booking_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('rental_bookings.id', ondelete='SET NULL'), nullable=True
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class RentalBufferRule(CoreModelBase):
    """Hours an asset needs before and after a booking, per model or category.

    A rule names either a model or a category, never both, and an asset takes the most
    specific rule that covers it.
    """

    __tablename__ = 'rental_buffer_rules'
    __table_args__ = (
        CheckConstraint(
            '(model IS NOT NULL) <> (category_id IS NOT NULL)',
            name='ck_rental_buffer_rules_one_target',
        ),
        CheckConstraint(
            'hours_before >= 0 AND hours_after >= 0',
            name='ck_rental_buffer_rules_hours',
        ),
        Index(
            'uq_rental_buffer_rules_org_model',
            'organization_id',
            'model',
            unique=True,
            postgresql_where=text('model IS NOT NULL'),
        ),
        Index(
            'uq_rental_buffer_rules_org_category',
            'organization_id',
            'category_id',
            unique=True,
            postgresql_where=text('category_id IS NOT NULL'),
        ),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    model: Mapped[str | None] = mapped_column(String(255), nullable=True)
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('categories.id', ondelete='CASCADE'), nullable=True
    )
    hours_before: Mapped[int] = mapped_column(Integer, default=0)
    hours_after: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class RentalPriceRule(CoreModelBase):
    """What renting a model or a category costs.

    A rule names either a model or a category, and a model's rule wins over its
    category's. Every price is optional.
    """

    __tablename__ = 'rental_price_rules'
    __table_args__ = (
        CheckConstraint(
            '(model IS NOT NULL) <> (category_id IS NOT NULL)',
            name='ck_rental_price_rules_one_target',
        ),
        CheckConstraint(
            'deposit_amount IS NULL OR deposit_percent IS NULL',
            name='ck_rental_price_rules_one_deposit',
        ),
        Index(
            'uq_rental_price_rules_org_model',
            'organization_id',
            'model',
            unique=True,
            postgresql_where=text('model IS NOT NULL'),
        ),
        Index(
            'uq_rental_price_rules_org_category',
            'organization_id',
            'category_id',
            unique=True,
            postgresql_where=text('category_id IS NOT NULL'),
        ),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    model: Mapped[str | None] = mapped_column(String(255), nullable=True)
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('categories.id', ondelete='CASCADE'), nullable=True
    )
    hour: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    day: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    extra_day: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    week: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    month: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    deposit_amount: Mapped[Decimal | None] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    deposit_percent: Mapped[Decimal | None] = mapped_column(
        Numeric(5, 2), nullable=True
    )
    late_fee: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class RentalTerms(CoreModelBase):
    """The organization's own terms, printed on every agreement."""

    __tablename__ = 'rental_terms'
    __table_args__ = ({'keep_existing': True},)

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True
    )
    body: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class RentalCharge(CoreModelBase):
    """The money and papers of a priced booking.

    A booking made while nothing on it had a price has no row. ``prices`` holds each
    line's prices as they were when the booking was made, so a later change of the
    price list does not touch it.
    """

    __tablename__ = 'rental_charges'
    __table_args__ = (
        Index('uq_rental_charges_booking', 'booking_id', unique=True),
        Index(
            'uq_rental_charges_org_number',
            'organization_id',
            'number_year',
            'number_seq',
            unique=True,
        ),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    booking_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('rental_bookings.id', ondelete='CASCADE')
    )
    currency: Mapped[str | None] = mapped_column(String(3), nullable=True)
    prices: Mapped[dict] = mapped_column(JSONB, default=dict)
    number_year: Mapped[int] = mapped_column(Integer)
    number_seq: Mapped[int] = mapped_column(Integer)
    quote_number: Mapped[str] = mapped_column(String(32))
    agreement_number: Mapped[str] = mapped_column(String(32))

    manual_total: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    manual_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)

    paid_amount: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    paid_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    paid_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'), nullable=True
    )

    deposit_held: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    deposit_taken_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    deposit_taken_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'), nullable=True
    )
    deposit_returned: Mapped[Decimal | None] = mapped_column(
        Numeric(12, 2), nullable=True
    )
    deposit_returned_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    deposit_returned_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'), nullable=True
    )
    deposit_kept_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)

    late_cancel_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    late_cancelled_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    late_cancelled_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'), nullable=True
    )

    # Erased once the booking is returned and settled; never journalled.
    document_number: Mapped[str | None] = mapped_column(String(100), nullable=True)
    additional_terms: Mapped[str | None] = mapped_column(Text, nullable=True)

    link_sent_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    link_sent_to: Mapped[str | None] = mapped_column(String(255), nullable=True)
    confirmed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # The agreement as the client confirmed it.
    confirmed_content: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    problem_message: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    problem_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class RentalCatalogue(CoreModelBase):
    """What the organization's customer page says, and what it leaves out."""

    __tablename__ = 'rental_catalogues'
    __table_args__ = {'keep_existing': True}

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True
    )
    show_prices: Mapped[bool] = mapped_column(Boolean, default=True)
    delivery_offered: Mapped[bool] = mapped_column(Boolean, default=False)
    phone: Mapped[str | None] = mapped_column(String(50), nullable=True)
    opening_hours: Mapped[str | None] = mapped_column(String(200), nullable=True)


class RentalCatalogueEntry(CoreModelBase):
    """One row of the customer page: whether it shows, and how it is described.

    ``key`` names a product card, a unit without a model, or a model that has no
    card (see ``_catalogue.row_key``).
    """

    __tablename__ = 'rental_catalogue_entries'
    __table_args__ = (
        Index(
            'uq_rental_catalogue_entries_org_key',
            'organization_id',
            'key',
            unique=True,
        ),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    key: Mapped[str] = mapped_column(String(300))
    shown: Mapped[bool] = mapped_column(Boolean, default=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)


class RentalRequest(CoreModelBase):
    """What a customer asked for on the customer page. It holds no unit.

    The contact is emptied when the customer withdraws, and the whole row is
    deleted some weeks after the request is closed.
    """

    __tablename__ = 'rental_requests'
    __table_args__ = (
        CheckConstraint(
            "status IN ('WAITING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN')",
            name='ck_rental_requests_status',
        ),
        CheckConstraint('end_date >= start_date', name='ck_rental_requests_days'),
        Index(
            'uq_rental_requests_org_submission',
            'organization_id',
            'submission_id',
            unique=True,
        ),
        Index('ix_rental_requests_org_status', 'organization_id', 'status'),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    #: Made up by the customer's browser, so a repeated send finds the first one.
    submission_id: Mapped[uuid.UUID] = mapped_column()
    status: Mapped[str] = mapped_column(String(20), default='WAITING')
    is_company: Mapped[bool] = mapped_column(Boolean, default=False)
    name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    tax_id: Mapped[str | None] = mapped_column(String(50), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(50), nullable=True)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    delivery: Mapped[bool] = mapped_column(Boolean, default=False)
    delivery_address: Mapped[str | None] = mapped_column(String(500), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    #: The customer's language, for what the shop sends back.
    language: Mapped[str] = mapped_column(String(8))
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date] = mapped_column(Date)
    #: The estimate as it was computed when the request was sent.
    currency: Mapped[str | None] = mapped_column(String(3), nullable=True)
    total: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    deposit: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    #: Something asked for has no price, so the total leaves it out.
    partly_priced: Mapped[bool] = mapped_column(Boolean, default=False)
    booking_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('rental_bookings.id', ondelete='SET NULL'), nullable=True
    )
    closed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    #: When the answer left by e-mail; empty where the shop has to pass it on.
    emailed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    lines: Mapped[list['RentalRequestLine']] = relationship(
        cascade='all, delete-orphan',
        order_by='RentalRequestLine.position',
        lazy='selectin',
    )


class RentalRequestLine(CoreModelBase):
    """One thing of a request and how many of it."""

    __tablename__ = 'rental_request_lines'
    __table_args__ = (
        CheckConstraint('quantity > 0', name='ck_rental_request_lines_quantity'),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    request_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('rental_requests.id', ondelete='CASCADE'), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    key: Mapped[str] = mapped_column(String(300))
    #: The thing's name as the customer read it.
    name: Mapped[str] = mapped_column(String(255))
    quantity: Mapped[int] = mapped_column(Integer)
