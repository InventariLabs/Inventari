"""DocumentRelation and InventoryPeriod models."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.module_sdk import CoreModelBase


class DocumentRelation(CoreModelBase):
    """Tracks relationships between documents (corrections, splits, fulfillments)."""

    __tablename__ = 'document_relations'
    __table_args__ = (
        Index('ix_doc_relation_source', 'source_document_id'),
        Index('ix_doc_relation_target', 'target_document_id'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    source_document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('documents.id', ondelete='CASCADE'),
        nullable=False,
    )
    target_document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('documents.id', ondelete='CASCADE'),
        nullable=False,
    )
    relation_type: Mapped[str] = mapped_column(String(30), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class InventoryPeriod(CoreModelBase):
    """Inventory period closure for month-end document locking."""

    __tablename__ = 'inventory_periods'
    __table_args__ = (
        # Enforced by the database, not only an advisory lock: a race or a
        # bypassing code path must not create duplicate closure rows.
        UniqueConstraint(
            'organization_id',
            'year',
            'month',
            name='uq_inventory_period_org_year_month',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    month: Mapped[int] = mapped_column(Integer, nullable=False)
    closed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    closed_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'),
        nullable=True,
    )
    reopened_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reopened_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'),
        nullable=True,
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class ExtraCostKind(StrEnum):
    """What the extra invoice was for; anything else is OTHER, with a note."""

    FREIGHT = 'freight'
    DUTY = 'duty'
    INSURANCE = 'insurance'
    OTHER = 'other'


class ExtraCostAllocation(StrEnum):
    """How one invoice is spread over the goods it arrived with.

    ``VALUE`` is the default, ``WEIGHT`` is what a haulier bills by, and
    ``QUANTITY`` works even when nobody typed a price.
    """

    VALUE = 'value'
    QUANTITY = 'quantity'
    WEIGHT = 'weight'


class DocumentExtraCost(CoreModelBase):
    """Freight, duty or insurance that belongs in the value of a receipt.

    Accepted only while the receipt is unposted: afterwards the goods may have
    left, and absorbing the rest would need a general ledger, which this product
    deliberately lacks.
    """

    __tablename__ = 'document_extra_costs'
    __table_args__ = (
        Index('ix_document_extra_costs_document', 'document_id'),
        CheckConstraint('amount > 0', name='ck_document_extra_costs_amount'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
        index=True,
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('documents.id', ondelete='CASCADE'),
        nullable=False,
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    #: NULL means the document's own currency. A cost in any other currency
    #: is refused rather than converted at a rate nobody recorded.
    currency: Mapped[str | None] = mapped_column(String(3), nullable=True)
    allocation_method: Mapped[str] = mapped_column(
        String(10), nullable=False, default=ExtraCostAllocation.VALUE
    )
    note: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'), nullable=True
    )


class DocumentCostVariance(CoreModelBase):
    """A cost of a delivery that reached no product, such as a late freight bill.

    Kept with its reason and reported, but part of no stock value: there is no
    ledger to book it to.
    """

    __tablename__ = 'document_cost_variances'
    __table_args__ = (
        Index('ix_document_cost_variances_document', 'document_id'),
        Index('ix_document_cost_variances_org_date', 'organization_id', 'occurred_on'),
        CheckConstraint('amount > 0', name='ck_document_cost_variances_amount'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('documents.id', ondelete='CASCADE'),
        nullable=False,
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    #: NULL means the document's own currency; any other is refused, as it is
    #: for an extra cost.
    currency: Mapped[str | None] = mapped_column(String(3), nullable=True)
    #: Why the cost is not part of the value of the goods.
    reason: Mapped[str] = mapped_column(String(255), nullable=False)
    #: The day the cost belongs to, which the person states: the invoice may
    #: have been entered a week after it arrived.
    occurred_on: Mapped[date] = mapped_column(Date, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'), nullable=True
    )


class DocumentNumberSequence(CoreModelBase):
    """The counter behind one numbering prefix, which only ever goes up.

    Not the maximum of the numbers taken: a deleted draft's number would be given
    again. The prefix carries type and period, so a new year starts its own
    count. ``next_value`` is the number the next document gets.
    """

    __tablename__ = 'document_number_sequences'

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        primary_key=True,
    )
    #: The literal text every number under this counter starts with, after
    #: the placeholders are resolved — e.g. ``IN/2026/``.
    prefix: Mapped[str] = mapped_column(String(120), primary_key=True)
    next_value: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
