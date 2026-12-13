"""Reading an order back when one of its WZs completes or is cancelled."""

from __future__ import annotations

from uuid import UUID

from app.core.contracts.events import EventPayload
from app.core.module_sdk import ModuleContext, get_logger
from app.core.public_api import core_api

from ._workflow import on_document_change

logger = get_logger(__name__)


async def read_back_document(payload: EventPayload, context: ModuleContext) -> None:
    """Recompute the order a completed or cancelled WZ belongs to, from all its WZs."""

    org_id_text = getattr(payload, 'organization_id', None)
    document_id = getattr(payload, 'document_id', None)
    if not org_id_text or not document_id:
        return
    try:
        async with context.tenant_session(org_id_text) as db:
            if await on_document_change(
                db.raw_session, UUID(org_id_text), UUID(str(document_id))
            ):
                await db.commit()
                await core_api.events.flush_pending_async(db.raw_session)
    except Exception:  # EventBus swallows handler errors by design
        logger.exception('[sales] could not read an order back after its WZ changed')
