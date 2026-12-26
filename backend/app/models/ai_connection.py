"""The pool of AI connections: named provider configurations, each owned by one
organization.

Modules bind their declared *purposes* (e.g. ``vision.extract``) to one of these rows
through ``organization.settings.ai.defaults[<purpose>]``. The module-scoped
``settings.modules.<module>.ai_default_connection_id`` is still read as a fallback for
older choices; the first re-bind carries it across.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class AiConnection(Base):
    """A pooled set of provider credentials and model parameters.

    ``provider`` is a plain varchar and ``capabilities`` a JSON list, so a new
    :class:`app.core.llm.enums.LlmProvider` or capability tag needs no migration. An
    empty ``api_key_enc`` means "no key" (e.g. a local server without authentication).
    NULL in ``temperature``/``max_tokens``/``top_p`` means "use the provider's default";
    never store a sentinel like ``-1`` or ``0``.
    """

    __tablename__ = 'ai_connections'

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
        nullable=False,
    )

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    provider: Mapped[str] = mapped_column(String(50), nullable=False)

    api_key_enc: Mapped[str] = mapped_column(String, nullable=False, default='')
    api_base_url: Mapped[str] = mapped_column(String(512), nullable=False, default='')
    model_name: Mapped[str] = mapped_column(String(255), nullable=False, default='')

    temperature: Mapped[float | None] = mapped_column(Float, nullable=True)
    max_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    top_p: Mapped[float | None] = mapped_column(Float, nullable=True)

    capabilities: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)

    #: What the connection test found, per capability:
    #: ``{"vision": {"ok": false, "at": "2026-08-27T…", "purpose": "vision.extract"}}``.
    #: ``capabilities`` is only a claim; this says whether the model did the job when
    #: last asked. A capability absent here has never been tested.
    capability_checks: Mapped[dict[str, dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default='{}'
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
        nullable=False,
    )

    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'name',
            name='uq_ai_connections_org_name',
        ),
    )

    def __repr__(self) -> str:
        return (
            f'<AiConnection id={self.id} org={self.organization_id} '
            f'provider={self.provider!r} name={self.name!r}>'
        )
