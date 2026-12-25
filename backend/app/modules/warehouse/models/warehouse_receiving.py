"""How a warehouse receives: in one step, or into a receiving area first.

The choice is per warehouse (a top-level location); no row means one step. In
two steps a receipt lands in the warehouse's receiving area, made when first
used, and goods standing there are To do's putaway tasks until moved. The same
row says whether the warehouse keeps fixed places (the default) or stores
wherever there is room (``free_placement``); only the first asks whether a used
shelf is now a product's home.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.module_sdk import CoreModelBase


class WarehouseReceiving(CoreModelBase):
    """One warehouse's receiving mode and the area two-step receipts land in."""

    __tablename__ = 'document_warehouse_receiving'
    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'warehouse_id',
            name='uq_document_warehouse_receiving_org_warehouse',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
        index=True,
    )
    #: The top-level location the choice is made for.
    warehouse_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='CASCADE'),
        nullable=False,
    )
    two_step: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default='false'
    )
    #: Stores wherever there is room (pallet stores, logistics): no home shelves,
    #: so put-away never asks. Off by default.
    free_placement: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default='false'
    )
    #: Where two-step receipts land. Kept when the mode is switched back, so
    #: waiting goods stay tasks; empty once the location is gone, and made again
    #: when a receipt next needs it.
    receiving_location_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='SET NULL'),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
