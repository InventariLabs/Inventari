from __future__ import annotations

import uuid
from decimal import Decimal

from sqlalchemy import ForeignKey, Numeric
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class StockLedgerTotal(Base):
    """What the movement ledger nets to for one product on one shelf.

    The arrivals at the shelf minus the departures from it, over every done movement.
    The stock reconciliation compares the shelf with it instead of adding up a ledger
    that only grows.

    Nothing in the application writes this table: triggers on ``stock_moves`` change it
    in the statement that writes the movement, so it is never behind. A group whose
    movements cancel out keeps its row at zero. A cascade from the product, the shelf or
    the organization removes the row together with the movements it summed.
    """

    __tablename__ = 'stock_ledger_totals'

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True
    )
    product_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        primary_key=True,
        index=True,
    )
    storage_location_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='CASCADE'),
        primary_key=True,
        index=True,
    )
    quantity: Mapped[Decimal] = mapped_column(Numeric(18, 3), nullable=False)
