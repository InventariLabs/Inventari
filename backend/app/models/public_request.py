import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import Date, DateTime, ForeignKey, Index, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class PublicRequest(Base):
    """What a person without an account asked of one record of a module.

    ``record_id`` and ``item_id`` are the module's own ids, which no constraint
    here can follow.
    """

    __tablename__ = 'public_requests'
    __table_args__ = (
        Index('ix_public_requests_record', 'organization_id', 'module', 'record_id'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE')
    )
    module: Mapped[str] = mapped_column(String(100))
    record_id: Mapped[uuid.UUID]
    #: Which thing of the record it is about.
    item_id: Mapped[uuid.UUID]
    name: Mapped[str] = mapped_column(String(100))
    #: What the sender said.
    asked: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    #: What is left of it: it goes down as the goods arrive.
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    #: Of the secret the sender's browser made, which alone withdraws the request.
    secret_sha256: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    delete_after: Mapped[date] = mapped_column(Date, index=True)
