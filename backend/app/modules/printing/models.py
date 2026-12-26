"""The print queue: the printers an organization has, and what they print.

A print agent next to the printer, outside the server's reach, asks the server for work;
the server never calls it.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.schema import UniqueConstraint
from sqlalchemy.sql import func

from app.database import Base

#: A double, spelled as Postgres reads it back: a bare ``Float`` has no
#: precision and the migrated ``double precision`` column has 53 bits.
_DOUBLE = Float(precision=53)


class PrintAgent(Base):
    """A printer, as its local agent announced it."""

    __tablename__ = 'print_agents'
    __table_args__ = (
        UniqueConstraint('organization_id', 'name', name='uq_print_agents_org_name'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    #: Chosen on the agent's machine ("office", "garage"); the agent registers
    #: under it again on every start, which is how a restart finds its jobs.
    name: Mapped[str] = mapped_column(String(100))
    #: What the agent says it drives (``brother-p710bt``, ``cups``…). Only shown:
    #: fitting the one label file to its printer is the agent's job.
    printer_type: Mapped[str] = mapped_column(String(50))
    #: The agent's own release and the printing protocol it speaks, as given at
    #: registration. An agent that names no protocol is refused and gets no row.
    agent_version: Mapped[str | None] = mapped_column(String(50))
    protocol_version: Mapped[int | None] = mapped_column(Integer)
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class PrintJob(Base):
    """Labels sent to one printer, and how that went."""

    __tablename__ = 'print_jobs'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    agent_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('print_agents.id', ondelete='CASCADE'), index=True
    )
    #: ``queued`` → ``printing`` (claimed, under a lease) → ``printed`` or
    #: ``failed``. A lease that runs out puts the job back in line.
    status: Mapped[str] = mapped_column(String(20), default='queued', index=True)
    #: What to print, frozen when the job was queued: per label its ``short_code``,
    #: ``caption``, ``qr_only`` and, for a pool label, its ``label_id``, marked printed
    #: when the agent reports success.
    labels: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    #: The reads, any one of which lets a caller see this job or send it again, because
    #: its labels repeat what their records say. They are the reads of the screens that
    #: send its kind of label: ``items:read`` for a product's, also ``equipment:read``
    #: for pool labels, ``locations:read`` and ``warehouse:read`` for shelves, the
    #: queueing module's own for a label it drew.
    read_permissions: Mapped[list[str]] = mapped_column(JSONB)
    #: The size of every label in the job, kept to the last digit: 50.06 stored as 50.1
    #: would draw a label a pixel wider than the preview it was sent from.
    width_mm: Mapped[float] = mapped_column(_DOUBLE, server_default='50.0')
    height_mm: Mapped[float] = mapped_column(_DOUBLE, server_default='24.0')
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error: Mapped[str | None] = mapped_column(Text)
    #: The share of their size the labels were printed at when the printer could not
    #: hold them whole; None when they printed at their size.
    scale: Mapped[float | None] = mapped_column(_DOUBLE)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
