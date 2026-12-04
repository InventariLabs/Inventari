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

    A client names one intent of its user (a form saved, a scan) with an
    ``Idempotency-Key`` header. The write stores its answer here in the same
    transaction as the write itself, so a request sent again under that key
    (a retry after the answer was lost on a weak connection) is answered with
    this row instead of writing a second time. A refused write rolls back and
    leaves no row, so its retry runs again.

    ``fingerprint`` is a hash of who sent the request and what it was: the
    same key with any other request is refused rather than answered.
    The key is the client's, never derived from the content: two identical
    requests under two keys are two writes. Rows are deleted a day after they
    were written, by the daily table retention
    (:mod:`app.services.table_retention`); :mod:`app.core.idempotency` reads
    an older row as absent.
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
