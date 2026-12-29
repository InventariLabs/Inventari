import uuid
from datetime import UTC, datetime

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

from app.database import Base


class PublicLink(Base):
    """A link that opens one record of a module without an account.

    The token's hash finds the row; the token itself is kept sealed, because the
    address is shown again. ``record_id`` is the module's own id, which no
    constraint here can follow: the module says whether the record is there.
    """

    __tablename__ = 'public_links'
    __table_args__ = (
        CheckConstraint(
            "status IN ('ACTIVE', 'REPLACED', 'OFF')", name='ck_public_links_status'
        ),
        Index(
            'uq_public_links_one_active',
            'organization_id',
            'module',
            'record_id',
            unique=True,
            postgresql_where=text("status = 'ACTIVE'"),
        ),
        Index('ix_public_links_record', 'organization_id', 'module', 'record_id'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE')
    )
    module: Mapped[str] = mapped_column(String(100))
    record_id: Mapped[uuid.UUID]
    token_sha256: Mapped[str] = mapped_column(String(64), unique=True)
    token_sealed: Mapped[str] = mapped_column(Text)
    #: ``REPLACED`` gave way to a newer link, ``OFF`` was switched off.
    status: Mapped[str] = mapped_column(String(10), default='ACTIVE')
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
