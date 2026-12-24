"""Recompute received quantities and the CONFIRMED↔COMPLETED status.

The COMPLETED event is written to the outbox in the caller's transaction.
"""

from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.events import (
    PurchaseOrderCompletedPayload,
    PurchaseOrderReceivedShortPayload,
)
from app.core.public_api import core_api
from app.core.scoped_session import AsyncModuleScopedSession
from app.modules.warehouse.warehouse_api import warehouse_api

from . import _notification_labels as _labels
from ._service_crud import get_purchase_order
from .events import PurchaseOrderEvent
from .models import PurchaseOrder, PurchaseOrderLine


async def recalculate_po_quantities(
    db: AsyncSession | AsyncModuleScopedSession,
    org_id: UUID,
    po_line_ids: list[UUID],
) -> None:
    """Recalculate ``quantity_received`` on PO lines from completed receipts.

    Called when a linked receipt is completed or cancelled. Only COMPLETED
    receipts count, in each order line's own unit, the unit of
    ``quantity_ordered``. Moves CONFIRMED to COMPLETED when fully received, and
    back when quantities drop below ordered.

    An order line carries no organization and the ids come from a document
    payload, so only lines of *org_id*'s orders are read and written.
    """
    if not po_line_ids:
        return

    active_totals = await warehouse_api.get_active_received_quantities_async(
        db,  # type: ignore[arg-type]
        org_id,
        po_line_ids,
    )

    result = await db.execute(
        select(PurchaseOrderLine)
        .join(
            PurchaseOrder,
            PurchaseOrder.id == PurchaseOrderLine.purchase_order_id,
        )
        .where(
            PurchaseOrderLine.id.in_(po_line_ids),
            PurchaseOrder.organization_id == org_id,
        )
        .with_for_update(of=PurchaseOrderLine)
    )
    lines = list(result.scalars().all())
    affected_po_ids: set[UUID] = set()
    for line in lines:
        line.quantity_received = active_totals.get(line.id, Decimal('0'))
        affected_po_ids.add(line.purchase_order_id)
    await db.flush()

    for po_id in affected_po_ids:
        po = await get_purchase_order(db, org_id, po_id, for_update=True)  # type: ignore[arg-type]
        if not po:
            continue
        all_received = all(
            ln.quantity_received >= ln.quantity_ordered for ln in po.lines
        )
        if all_received and po.status == 'CONFIRMED':
            po.status = 'COMPLETED'
            await _emit_po_completed(db, org_id, po)
        elif not all_received and po.status == 'COMPLETED':
            po.status = 'CONFIRMED'
    await db.flush()


async def held_on_arrival(
    db: AsyncSession | AsyncModuleScopedSession,
    org_id: UUID,
    po: PurchaseOrder,
) -> dict[UUID, Decimal]:
    """How much of each order line arrived damaged or on a quality hold.

    Capped at the received quantity: a correction may take back part of a
    delivery after it was held.
    """
    held = await warehouse_api.get_held_received_quantities_async(
        db,  # type: ignore[arg-type]
        org_id,
        [line.id for line in po.lines],
    )
    return {
        line.id: max(Decimal('0'), min(held[line.id], line.quantity_received))
        for line in po.lines
        if line.id in held
    }


async def announce_short_receipts(
    db: AsyncSession | AsyncModuleScopedSession,
    org_id: UUID,
    po_line_ids: list[UUID],
) -> None:
    """Announce the orders a completed receipt left still waiting for goods.

    Run after the count by this module's ``document.completed`` handler: the
    count inside the receipt's transaction runs as the warehouse's, and this
    event is this module's.
    """
    session = db.raw_session if hasattr(db, 'raw_session') else db
    orders = await session.execute(
        select(PurchaseOrder.id, PurchaseOrder.number)
        .join(
            PurchaseOrderLine,
            PurchaseOrderLine.purchase_order_id == PurchaseOrder.id,
        )
        .where(
            PurchaseOrderLine.id.in_(po_line_ids),
            PurchaseOrder.organization_id == org_id,
            # Confirmed after the count: some line is still short.
            PurchaseOrder.status == 'CONFIRMED',
        )
        .distinct()
    )
    for po_id, number in orders.all():
        await core_api.events.emit_transactional_async(
            session,
            PurchaseOrderEvent.RECEIVED_SHORT,
            PurchaseOrderReceivedShortPayload(
                po_id=str(po_id), po_number=number, organization_id=str(org_id)
            ),
        )


async def _emit_po_completed(
    db: AsyncSession | AsyncModuleScopedSession,
    org_id: UUID,
    po: PurchaseOrder,
) -> None:
    """Record PURCHASE_ORDER_COMPLETED in the outbox and notify stakeholders."""
    payload_obj = PurchaseOrderCompletedPayload(
        po_id=str(po.id),
        po_number=po.number,
        organization_id=str(org_id),
    )
    session = db.raw_session if hasattr(db, 'raw_session') else db
    await core_api.events.emit_transactional_async(
        session, PurchaseOrderEvent.COMPLETED, payload_obj
    )

    try:
        # A savepoint, so that a database error undoes the notices alone and
        # leaves the caller's transaction usable.
        async with session.begin_nested():
            admin_notifications = await core_api.notifications.notify_org_admins_async(
                session,
                organization_id=org_id,
                title=core_api.notifications.localize(
                    _labels.PO_COMPLETED_TITLE, po=po.number
                ),
                content=core_api.notifications.localize(
                    _labels.PO_COMPLETED_CONTENT, po=po.number
                ),
                notification_type='success',
                link=f'/purchase-orders/{po.id}',
            )
            creator_notification = None
            # An admin who raised the order already has the admins' notice.
            told_already = {n.user_id for n in admin_notifications}
            if po.created_by and po.created_by not in told_already:
                creator_notification = await core_api.notifications.create_async(
                    session,
                    user_id=po.created_by,
                    title=core_api.notifications.localize(
                        _labels.PO_COMPLETED_OWN_TITLE, po=po.number
                    ),
                    content=core_api.notifications.localize(
                        _labels.PO_COMPLETED_OWN_CONTENT, po=po.number
                    ),
                    notification_type='success',
                    link=f'/purchase-orders/{po.id}',
                )
            await core_api.notifications.publish_async(
                session,
                [
                    n
                    for n in [*admin_notifications, creator_notification]
                    if n is not None
                ],
            )
    except Exception:  # noqa: BLE001 — notices are best-effort; the completion stands
        from app.core.logging import get_logger

        get_logger(__name__).warning('Failed to send PO completion notifications')
