"""One rule for the day a document is filed under.

``scheduled_date`` is the day a document is for. A document written without
one is filed under the day it was written — and that day is the
organization's, not the server's. A receipt typed at half past midnight in
Warsaw belongs to the month that has just begun there, although the UTC
clock still reads the previous month; the period guard, the register, the
list and the work queue all ask here, so one document cannot stand in two
months.

The same day is read in two shapes: Python reads a row through
``document_day_async``, SQL filters and groups through ``document_day_column``.
"""

from __future__ import annotations

from datetime import date, datetime, tzinfo
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import Date, cast, func
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

from .models import Document

if TYPE_CHECKING:
    from sqlalchemy.sql.elements import ColumnElement


def local_day(instant: datetime, tz: tzinfo) -> date:
    """The calendar day *instant* falls on where *tz* is the clock."""
    return instant.astimezone(tz).date()


async def document_day_async(
    db: AsyncSession,
    org_id: UUID,
    doc: Document,
) -> date:
    """The day *doc* is filed under: its own date, else its local birthday."""
    if doc.scheduled_date is not None:
        return doc.scheduled_date
    tz = await core_api.organizations.timezone_async(db, org_id)
    return local_day(doc.created_at, tz)


def zone_name(tz: tzinfo) -> str:
    """The zone's own name, which SQL's ``timezone(name, instant)`` reads."""
    return getattr(tz, 'key', None) or str(tz)


def document_day_column(zone: str) -> ColumnElement[date]:
    """The SQL twin of ``document_day_async``, for filters, sorts and groups."""
    return func.coalesce(
        Document.scheduled_date,
        cast(func.timezone(zone, Document.created_at), Date),
    )
