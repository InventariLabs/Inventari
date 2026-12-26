import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.database import Base


class IdempotencyKey(Base):
    """The answer a write gave, kept under the key its client sent with it.

    A client names one intent of its user with an ``Idempotency-Key`` header. The answer
    is stored in the write's own transaction, so a request sent again under that key is
    answered from this row instead of writing a second time. A refused write rolls back
    and leaves no row, so its retry runs again.

    ``fingerprint`` hashes who sent the request and what it was: the same key with any
    other request is refused. The key is never derived from the content, so two
    identical requests under two keys are two writes. The daily table retention
    (:mod:`app.services.table_retention`) deletes a row after a day;
    :mod:`app.core.idempotency` reads an older one as absent.
    """

    __tablename__ = 'idempotency_keys'
    __table_args__ = (
        UniqueConstraint(
            'organization_id', 'key', name='uq_idempotency_keys_organization_key'
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE')
    )
    key: Mapped[str] = mapped_column(String(64))
    fingerprint: Mapped[str] = mapped_column(String(64))
    status_code: Mapped[int] = mapped_column(Integer)
    response_body: Mapped[Any] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )
