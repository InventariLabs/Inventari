"""Reading orders back when a WZ of theirs, or a source they wait on, changes."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from uuid import UUID

from app.core.contracts.events import EventPayload
from app.core.module_sdk import ModuleContext, get_logger
from app.core.public_api import core_api

from ._promises import reread_order_promises, reread_source
from ._workflow import on_document_change, on_document_returned

logger = get_logger(__name__)

#: A WZ's own events that change what its order holds or has shipped.
DOCUMENT_EVENTS = (
    'document.confirmed',
    'document.completed',
    'document.cancelled',
)

#: By their wire names, which are the neighbours' contract: the source each
#: event speaks of, and the field of its payload that names it.
SOURCE_EVENTS = {
    'maker.batch_finished': ('run', 'batch_id'),
    'maker.batch_moved': ('run', 'batch_id'),
    'maker.batch_cancelled': ('run', 'batch_id'),
    'purchase_order.confirmed': ('purchase', 'po_id'),
    'purchase_order.cancelled': ('purchase', 'po_id'),
    'purchase_order.completed': ('purchase', 'po_id'),
    'purchase_order.received_short': ('purchase', 'po_id'),
}


def source_reader(
    event: str, context: ModuleContext
) -> Callable[[EventPayload], Awaitable[None]]:
    """The handler that brings promises up to date when ``event`` is heard."""

    source_type, field = SOURCE_EVENTS[event]

    async def _read(payload: EventPayload) -> None:
        org_id_text = getattr(payload, 'organization_id', None)
        group_id = getattr(payload, field, None)
        if not org_id_text or not group_id:
            return
        try:
            async with context.tenant_session(org_id_text) as db:
                await reread_source(
                    db.raw_session,
                    UUID(org_id_text),
                    source_type,
                    UUID(str(group_id)),
                )
                await db.commit()
                await core_api.events.flush_pending_async(db.raw_session)
        except Exception:  # EventBus swallows handler errors by design
            logger.exception(
                '[sales] could not update promises after %s of %s', event, group_id
            )

    return _read


async def read_returned_document(payload: EventPayload, context: ModuleContext) -> None:
    """Put a return of a WZ on the order the WZ belongs to."""

    org_id_text = getattr(payload, 'organization_id', None)
    document_id = getattr(payload, 'document_id', None)
    original_id = getattr(payload, 'original_document_id', None)
    if not org_id_text or not document_id or not original_id:
        return
    try:
        async with context.tenant_session(org_id_text) as db:
            if await on_document_returned(
                db.raw_session,
                UUID(org_id_text),
                UUID(str(document_id)),
                UUID(str(original_id)),
            ):
                await db.commit()
                await core_api.events.flush_pending_async(db.raw_session)
    except Exception:  # EventBus swallows handler errors by design
        logger.exception('[sales] could not put a return on its order')


async def read_back_document(payload: EventPayload, context: ModuleContext) -> None:
    """Recompute the order a confirmed, completed or cancelled WZ belongs to,
    from all its WZs."""

    org_id_text = getattr(payload, 'organization_id', None)
    document_id = getattr(payload, 'document_id', None)
    if not org_id_text or not document_id:
        return
    try:
        async with context.tenant_session(org_id_text) as db:
            org_id = UUID(org_id_text)
            order_id = await on_document_change(
                db.raw_session, org_id, UUID(str(document_id))
            )
            if order_id is not None:
                await db.commit()
                await core_api.events.flush_pending_async(db.raw_session)
                # A separate transaction: rereading a source takes its lock
                # before the orders' rows, the order readback took one first.
                await reread_order_promises(db.raw_session, org_id, order_id)
                await db.commit()
                await core_api.events.flush_pending_async(db.raw_session)
    except Exception:  # EventBus swallows handler errors by design
        logger.exception('[sales] could not read an order back after its WZ changed')
