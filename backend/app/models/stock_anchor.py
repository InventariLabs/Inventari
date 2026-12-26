from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class StockAnchor(Base):
    """The row a change to one group of stock locks: a product on a shelf.

    Stock is counted on the records, one per batch and owner, so no record can be locked
    for the whole group, and a group nobody has stocked yet has none.
    ``core_api.stock.lock_async`` creates the anchors of the keys it is given and locks
    them, so every write to a group, the first one included, waits for the one before
    it.

    An anchor carries no quantity. The code never deletes one; only a cascade from the
    product, the shelf or the organization does.
    """

    __tablename__ = 'stock_anchors'
    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'product_template_id',
            'storage_location_id',
            name='uq_stock_anchor_group',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
    )
    product_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        index=True,
    )
    storage_location_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='CASCADE'),
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
