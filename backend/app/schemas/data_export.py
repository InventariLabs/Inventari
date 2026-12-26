"""The copy of all an organization's data, as the screen follows it."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel


class DataExportResponse(BaseModel):
    """One copy being made, or made.

    While ``status`` is ``running``, ``processed`` counts records and uploaded
    files towards ``total``. A ``done`` one is at
    ``GET /organizations/data-export/{id}/file`` until ``expires_at``; a
    ``failed`` one says why in ``error``.
    """

    id: UUID
    status: Literal['running', 'done', 'failed']
    total: int
    processed: int
    size_bytes: int | None = None
    error: str | None = None
    created_at: datetime
    expires_at: datetime
