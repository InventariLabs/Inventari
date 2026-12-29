"""StockMove — the stock ledger: one row for every change to physical stock.

The authoritative record for analytics (aging, FIFO/FEFO history, lot traceability). Not
ItemHistory, a free-text audit log keyed by item_id that has no lots, does not tell
receipts from deliveries and is not indexed for movement queries.

The ledger is append-only and every row lands at ``state='done'``. No code transitions
the column; it is kept for a future workflow.

The ``state`` and ``reference_type`` vocabularies are contracts (``app.core.contracts``)
re-exported here: a module names their values without importing this file.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.contracts._stock_dtos import (
    StockMoveReferenceType,
    StockMoveState,
)
from app.database import Base

__all__ = ['StockMove', 'StockMoveReferenceType', 'StockMoveState']


class StockMove(Base):
    """Explicit WMS stock movement record.

    Direction is conveyed by ``from_location_id`` / ``to_location_id``:
      - both set        → internal transfer
      - ``from`` None   → external receipt
      - ``to`` None     → external dispatch
      - both None       → invalid (CHECK constraint enforces ≥1 set)
    """

    __tablename__ = 'stock_moves'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    product_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        index=True,
    )
    from_location_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='SET NULL'),
        nullable=True,
    )
    to_location_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='SET NULL'),
        nullable=True,
    )
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    lot_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('stock_lots.id', ondelete='SET NULL'),
        index=True,
        nullable=True,
    )
    # Whose goods the movement is about, the organization's own when NULL. The owner
    # comes from the document line (docs/subsystems/STOCK.md).
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('partners.id', ondelete='SET NULL'),
        index=True,
        nullable=True,
    )
    # The date of the goods that left, as the draw ranked them: the batch's,
    # or -- for stock with no batch -- the record's own. NULL when undated.
    expiry_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    # Why the stock left, on a removal: USED or DISPOSED, as on the valuation
    # layer, or OTHER where the person chose that. NULL on arrivals and on
    # changes nobody explained.
    reason: Mapped[str | None] = mapped_column(String(30), nullable=True)
    # The API key that made the change, by name: ``created_by`` is the key's
    # owner. NULL for a person's own change.
    api_key_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # What the caller wrote about why, in their own words.
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    state: Mapped[str] = mapped_column(
        String(20), default=StockMoveState.DONE, nullable=False
    )
    reference_type: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # Polymorphic — no FK constraint; target table depends on reference_type.
    reference_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True), nullable=True
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    #: The day of the document the movement was posted from, on the organization's
    #: calendar. NULL where no document stands behind it: the movement then counts
    #: from the moment it was recorded. A report about a day reads this one first.
    document_date: Mapped[date | None] = mapped_column(Date, nullable=True)

    __table_args__ = (
        Index('ix_stock_moves_org_template', 'organization_id', 'product_template_id'),
        # The ledger's own sort order, on the date a movement is *about*. No index on
        # either column can serve the coalesce, and without this one a page sorts the
        # organization's whole ledger. The trailing id is the tiebreak the list pages
        # on; DESC has to be written down, because a backward scan of an ascending index
        # would order the id the wrong way.
        Index(
            'ix_stock_moves_org_moved_at',
            'organization_id',
            text('coalesce(completed_at, created_at) DESC'),
            'id',
        ),
        Index(
            'ix_stock_moves_org_document_date',
            'organization_id',
            'document_date',
            postgresql_where=text('document_date IS NOT NULL'),
        ),
        Index('ix_stock_moves_from_loc', 'from_location_id'),
        Index('ix_stock_moves_to_loc', 'to_location_id'),
        Index('ix_stock_moves_reference', 'reference_type', 'reference_id'),
        Index('ix_stock_moves_completed_at', 'completed_at'),
        Index('ix_stock_moves_created_at', 'created_at'),
        CheckConstraint('quantity > 0', name='ck_stock_moves_qty_positive'),
        CheckConstraint(
            'from_location_id IS NOT NULL OR to_location_id IS NOT NULL',
            name='ck_stock_moves_at_least_one_location',
        ),
        # Idempotency for the backfill script: rows translated from ItemHistory use
        # (reference_type, reference_id) as a natural key. New moves from
        # _post_the_change_async have reference_type='item' and are not covered.
        Index(
            'uq_stock_moves_backfill_ref',
            'reference_type',
            'reference_id',
            unique=True,
            postgresql_where=text("reference_type = 'item_history'"),
        ),
    )
