"""WMS pick session and pick line models."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Date, DateTime, ForeignKey, Integer, Numeric, String, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.module_sdk import CoreModelBase


class WmsPickSession(CoreModelBase):
    """Guided picking session over one warehouse document, or several.

    ``document_id`` is the first document. A picking session over several lists
    them all in ``WmsPickSessionDocument``; one with no rows there (receiving's,
    or an older one) is the session of ``document_id`` alone.
    """

    __tablename__ = 'wms_pick_sessions'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('documents.id', ondelete='CASCADE'),
        index=True,
    )
    assigned_to: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id'),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(String(20), default='active')
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    #: Last start, resume or scan; None on older rows, which read ``started_at``.
    last_activity_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    meta_data: Mapped[dict[str, Any] | None] = mapped_column(JSONB)

    lines: Mapped[list[WmsPickLine]] = relationship(
        'WmsPickLine',
        back_populates='session',
        cascade='all, delete-orphan',
        order_by='WmsPickLine.pick_order',
    )


class WmsPickSessionDocument(CoreModelBase):
    """A document picked in a session, in the order the session was asked for.

    The first also stays on ``WmsPickSession.document_id``. Lines reach their
    document through their document line.
    """

    __tablename__ = 'wms_pick_session_documents'

    session_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('wms_pick_sessions.id', ondelete='CASCADE'),
        primary_key=True,
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('documents.id', ondelete='CASCADE'),
        primary_key=True,
        index=True,
    )
    position: Mapped[int] = mapped_column(Integer, default=0)


class WmsPickLine(CoreModelBase):
    """Single pick instruction within a session."""

    __tablename__ = 'wms_pick_lines'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('wms_pick_sessions.id', ondelete='CASCADE'),
        index=True,
    )
    document_line_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('document_lines.id', ondelete='CASCADE'),
        index=True,
    )
    #: The group the line plans from (the shelf's anchor row, one per
    #: organization, product and shelf) and, below, the batch it waits for.
    anchor_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('stock_anchors.id', ondelete='SET NULL'),
        nullable=True,
    )
    lot_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('stock_lots.id', ondelete='SET NULL'),
        nullable=True,
    )
    #: A picking line's planned shelf, checked against a scanned label. Empty in
    #: receiving, whose shelf is the putaway plan and moves during the session.
    location_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='SET NULL'),
        nullable=True,
    )
    pick_order: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default='pending')
    picked_quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=0)
    #: How much of ``picked_quantity`` was confirmed by hand, not scanned.
    unscanned_quantity: Mapped[Decimal] = mapped_column(
        Numeric(12, 3), nullable=False, server_default=text('0'), default=Decimal('0')
    )
    bin_location: Mapped[str | None] = mapped_column(String(255))
    product_name: Mapped[str | None] = mapped_column(String(255))
    lot_name: Mapped[str | None] = mapped_column(String(100))
    #: The date of the stock the line plans to take: its batch's or, with no
    #: batch, the record's own.
    expiry_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    expected_quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    uom_symbol: Mapped[str | None] = mapped_column(String(10))

    session: Mapped[WmsPickSession] = relationship(
        'WmsPickSession', back_populates='lines'
    )


class WmsPickLineLot(CoreModelBase):
    """What a pick line took from one batch.

    One row per batch, so closing writes one document line per batch taken. A
    line the strategy serves, with no batch named, has no rows.
    """

    __tablename__ = 'wms_pick_line_lots'

    pick_line_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('wms_pick_lines.id', ondelete='CASCADE'),
        primary_key=True,
    )
    lot_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('stock_lots.id', ondelete='CASCADE'),
        primary_key=True,
        index=True,
    )
    lot_name: Mapped[str] = mapped_column(String(100))
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3), default=0)
    #: The order the batches were first scanned in, which is the order the
    #: document lines are written in.
    position: Mapped[int] = mapped_column(Integer, default=0)
