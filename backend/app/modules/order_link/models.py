"""Order link: a customer's standing link and the orders that came through it.

The link's token is the only key a customer holds. Its hash finds the row; the
token itself is kept sealed to this module, because "copy link" and the order
confirmation have to show it again.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.core.module_sdk import CoreModelBase

#: ``ACTIVE`` opens the page; ``REPLACED`` gave way to a newer link and ``OFF``
#: was switched off by the seller.
LINK_STATUSES = ('ACTIVE', 'REPLACED', 'OFF')


class OrderLink(CoreModelBase):
    __tablename__ = 'order_links'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    partner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('partners.id', ondelete='CASCADE'), index=True
    )
    token_sha256: Mapped[str] = mapped_column(String(64), unique=True)
    token_sealed: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), default='ACTIVE')
    #: The link this one took the place of, while that one could still send the
    #: customer here.
    replaces_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('order_links.id', ondelete='SET NULL')
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    last_opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sent_to: Mapped[str | None] = mapped_column(String(320))
    #: When the customer last asked for this link to be mailed to them.
    resent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(
            "status IN ('ACTIVE', 'REPLACED', 'OFF')", name='ck_order_links_status'
        ),
        Index(
            'uq_order_links_one_active',
            'organization_id',
            'partner_id',
            unique=True,
            postgresql_where=text("status = 'ACTIVE'"),
        ),
    )


class OrderLinkOrder(CoreModelBase):
    """An order a customer sent through a link. The order itself is Sales'."""

    __tablename__ = 'order_link_orders'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    partner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('partners.id', ondelete='CASCADE')
    )
    link_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('order_links.id', ondelete='CASCADE'), index=True
    )
    #: No foreign key: the order's table is another module's.
    order_id: Mapped[uuid.UUID] = mapped_column()
    number: Mapped[str] = mapped_column(String(50))
    #: The page's key of this send, so the same send twice is one order.
    submit_key: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        Index(
            'uq_order_link_orders_key',
            'organization_id',
            'partner_id',
            'submit_key',
            unique=True,
        ),
    )
