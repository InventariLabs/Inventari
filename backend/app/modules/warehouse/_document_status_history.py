"""Keep every document status transition as its own dated, attributed step."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .models import Document, DocumentStatusChange

#: The step recorded when a refusal sends a document back to a draft.
#: It is not a status the row holds — the row is DRAFT again — but it is
#: the fact the timeline shows between the submission and the rework.
REJECTED = 'REJECTED'


def record_status_change(
    db: AsyncSession,
    doc: Document,
    status: str,
    *,
    old_status: str | None = None,
    changed_by: UUID | None = None,
    changed_at: datetime | None = None,
) -> DocumentStatusChange:
    """Write *status* to the document's timeline with its time and actor."""
    change = DocumentStatusChange(
        organization_id=doc.organization_id,
        document_id=doc.id,
        status=status,
        old_status=old_status,
        changed_by=changed_by,
        changed_at=changed_at or datetime.now(UTC),
    )
    db.add(change)
    return change


async def attach_status_history_async(
    db: AsyncSession, org_id: UUID, doc: Document
) -> None:
    """Read the document's timeline onto *doc* as ``status_history``.

    The document row itself stays free of the collection: a list page or a
    transition answer must not pay for another query, and a merely flushed
    row would try to lazy-load inside validation. Only a caller that shows
    the document's timeline attaches it here.
    """
    rows = (
        await db.scalars(
            select(DocumentStatusChange)
            .where(
                DocumentStatusChange.organization_id == org_id,
                DocumentStatusChange.document_id == doc.id,
            )
            .order_by(
                DocumentStatusChange.position,
                DocumentStatusChange.id,
            )
        )
    ).all()
    doc.status_history = list(rows)  # type: ignore[attr-defined]
