"""The item's own movement ledger: what happened to this item.

Quantity, location and lifecycle changes land here with their details
(document links, lot breakdowns, a no-op a caller asked for), whether or not
the act also reached the organization's journal in
``services/audit_service.py``.
"""

import uuid
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit_actor import current_api_key_name
from app.core.import_run import current_import
from app.core.logging import get_logger
from app.core.posting_batch import current_batch
from app.models.item import Item
from app.models.item_history import ItemAction, ItemHistory

logger = get_logger(__name__)


def _naming_the_source(changes: dict[str, object]) -> dict[str, object]:
    """*changes*, naming the API key and the imported file behind them.

    The row's ``user_id`` is the key's owner, so without this a machine's or a
    file's change reads as typed by that person.
    """
    source: dict[str, object] = {}
    if (key_name := current_api_key_name()) is not None:
        source['api_key_name'] = key_name
    if (run := current_import()) is not None:
        source['import_file'] = run.filename
    return {**changes, **source} if source else changes


async def log_async(
    db: AsyncSession,
    item_id: UUID,
    organization_id: UUID,
    user_id: UUID,
    action: str,
    changes: dict[str, Any],
) -> None:
    """Create an ItemHistory record and flush (caller commits)."""
    entry = ItemHistory(
        item_id=item_id,
        organization_id=organization_id,
        user_id=user_id,
        action=action,
        changes=_naming_the_source(changes),
    )
    db.add(entry)
    await db.flush()


async def log_history_async(
    db: AsyncSession,
    item: Item,
    action: ItemAction,
    changes: dict[str, Any],
    user_id: UUID | None = None,
    source_document_id: UUID | None = None,
) -> None:
    """Record an item history entry in the caller's transaction; it commits.

    Flushed at once, except inside a posting batch, which writes it with its
    other rows.
    """
    from fastapi.encoders import jsonable_encoder

    history = ItemHistory(
        item_id=item.id,
        organization_id=item.organization_id,
        action=action.value,
        changes=jsonable_encoder(_naming_the_source(changes)),
        user_id=user_id,
        source_document_id=source_document_id,
    )
    batch = current_batch(db)
    if batch is not None:
        history.id = uuid.uuid4()
        batch.add(history)
        return
    db.add(history)
    await db.flush()
