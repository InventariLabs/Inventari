import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.database import Base


class ItemExportJob(Base):
    """A spreadsheet export too long for one request, and how far it has got.

    The endpoint answers with this row, the workbook is written in the background and
    stored at ``file_path``, and the screen reads ``processed`` of ``total`` until
    ``status`` leaves ``running``.

    ``updated_at`` moves with every report of progress, so a job still ``running`` long
    after it last moved belongs to a worker that is gone
    (:func:`app.services.items._export_job.read_job_async`). The daily table retention
    (:mod:`app.services.table_retention`) deletes a job and its file a day after the job
    started.
    """

    __tablename__ = 'item_export_jobs'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('users.id', ondelete='CASCADE')
    )
    # "running" | "done" | "failed"
    status: Mapped[str] = mapped_column(String(20), default='running')
    total: Mapped[int] = mapped_column(Integer, default=0)
    processed: Mapped[int] = mapped_column(Integer, default=0)
    file_path: Mapped[str | None] = mapped_column(String(512))
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
