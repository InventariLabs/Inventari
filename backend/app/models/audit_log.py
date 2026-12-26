import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, Index, String, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.contracts._system_dtos import AuditAction, AuditTargetType
from app.database import Base

#: Re-exported for the core services, which import them from here.
__all__ = ['AuditAction', 'AuditLog', 'AuditTargetType']


class AuditLog(Base):
    __tablename__ = 'audit_log'
    __table_args__ = (
        Index('ix_audit_log_target', 'target_type', 'target_id'),
        # The journal's own sort order, so a page is a seek: neither single-column index
        # serves both the filter and the order, and the table is append-only and never
        # pruned. The id is last because the journal pages by the last entry seen, which
        # may stand inside a batch written at one instant.
        Index(
            'ix_audit_log_org_created_at_id',
            'organization_id',
            text('created_at DESC'),
            'id',
        ),
        # The journal narrowed to one kind of thing, for three reads: the page filtered
        # by type, its count (an index-only scan), and the list of types the screen
        # offers (a loose scan). See docs/subsystems/AUDIT.md.
        Index(
            'ix_audit_log_org_type_created_at',
            'organization_id',
            'target_type',
            text('created_at DESC'),
            'id',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    # No index of its own: it leads both composites in ``__table_args__``.
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'),
        index=True,
    )
    action: Mapped[str] = mapped_column(String(50))
    target_type: Mapped[str] = mapped_column(String(50))
    target_id: Mapped[uuid.UUID] = mapped_column()
    snapshot: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    reason: Mapped[str | None] = mapped_column(String(500))
    meta_data: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        server_default=text('now()'),
    )


# The immutability trigger lives only in the core baseline migration: a copy of its SQL
# here would claim a rule that no migration runs.
