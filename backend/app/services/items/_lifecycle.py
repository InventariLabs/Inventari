from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.context import build_module_context
from app.core.contracts import UserContextDTO
from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.money import quantise
from app.i18n.service import get_current_lang, get_error_message
from app.models.audit_log import AuditAction, AuditTargetType
from app.models.item import Item
from app.models.item_history import ItemAction
from app.models.stock_move import StockMoveReferenceType
from app.services.audit_service import log_action_async

from ._archived_cost import post_deletion_cost_async, post_restored_cost_async
from ._stock_quant import apply_quantity_change_async as apply_quantity_change
from ._stock_quant import stock_figures
from .history import log_history_async

logger = get_logger(__name__)


async def delete_item(
    db: AsyncSession,
    item: Item,
    user: UserContextDTO,
    reason: str | None = None,
    notes: str | None = None,
) -> None:
    """Soft-delete item: sets is_deleted=True, zeros quantity, posts its movement.

    The item row persists for audit. Use purge_item() for permanent removal.
    """
    from app.core.events import SystemEvent, TenantEventPayload, event_bus
    from app.core.interceptors import interceptor_pipeline

    if item.is_deleted:
        raise ServiceRejectionError('item_already_deleted')

    context = build_module_context(db, user.organization_id, user)

    await interceptor_pipeline.run_before_item_delete(item.id, context)

    old_quantity = item.quantity

    # The shelf's stock is shared with other records of the same product, and
    # the reservations on it belong to documents. So only the part left
    # without stock behind it is released, not this record's whole quantity.
    # Zeroing the record is refused while more is held than remains, hence the
    # release first.
    if item.template_id and item.storage_location_id and old_quantity:
        from sqlalchemy import func, select

        from app.models.stock_quants_from_records import stock_quants_from_records
        from app.services._stock_reservation import release_unbacked_async

        # An indexed SELECT that skips the locking read in the common case,
        # where nothing on this shelf is reserved.
        reserved_total = await db.scalar(
            select(
                func.coalesce(
                    func.sum(stock_quants_from_records.c.reserved_quantity), 0
                )
            ).where(
                stock_quants_from_records.c.organization_id == item.organization_id,
                stock_quants_from_records.c.product_template_id == item.template_id,
                stock_quants_from_records.c.storage_location_id
                == item.storage_location_id,
                stock_quants_from_records.c.reserved_quantity > 0,
            )
        )
        if reserved_total and reserved_total > 0:
            await release_unbacked_async(
                db,
                organization_id=item.organization_id,
                product_template_id=item.template_id,
                location_id=item.storage_location_id,
                leaving_quantity=old_quantity,
            )

    # The label stays bound: scanning the sticker of an archived item opens
    # its sheet, which shows the history and can free the slot
    # (unassign_label_async clears both sides).
    #
    # The movement names the user and that this is a deletion, so the journal
    # shows its author and does not read it as goods used or issued. The cost
    # is posted beside it, because the history below keeps what a restore needs
    # to bring the same cost back.
    without_a_card = item.template_id is None
    old_quantity = await apply_quantity_change(
        db,
        item,
        Decimal('0'),
        user_id=user.id,
        move_reference_type=StockMoveReferenceType.ITEM_DELETION,
        sync_valuation=False,
    )
    drained = await post_deletion_cost_async(
        db, item, old_quantity, joined_the_register=without_a_card
    )

    item.is_deleted = True
    item.deleted_at = datetime.now(UTC)
    item.deleted_by = user.id
    item.deletion_reason = reason

    await db.flush()

    await log_history_async(
        db,
        item,
        ItemAction.DELETED,
        {
            'reason': reason,
            'notes': notes,
            # The exact digits, as every quantity in the history (AUDIT.md);
            # the restore below reads them back.
            'old_quantity': str(old_quantity) if old_quantity else '0',
            **({'drained_layers': drained} if drained is not None else {}),
        },
        user_id=user.id,
    )
    await log_action_async(
        db,
        organization_id=item.organization_id,
        user_id=user.id,
        action=AuditAction.SOFT_DELETE,
        target_type=AuditTargetType.ITEM,
        target_id=item.id,
        snapshot={
            'name': item.name,
            'barcode': item.barcode,
            'old_quantity': quantise(Decimal(str(old_quantity or 0)), 3),
        },
        reason=reason,
        meta_data={'notes': notes} if notes else None,
    )

    await event_bus.emit_transactional(
        db,
        SystemEvent.ITEM_DELETED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(item.organization_id),
                'item_id': str(item.id),
                'user_id': str(user.id),
                **stock_figures(old_quantity, item.quantity),
            }
        ),
    )
    await interceptor_pipeline.run_after_item_delete(item.id, context)


async def restore_item(
    db: AsyncSession,
    item: Item,
    user: UserContextDTO,
) -> Item:
    """Restore a soft-deleted item back to active state."""
    from sqlalchemy import select

    from app.core.events import SystemEvent, TenantEventPayload, event_bus
    from app.models.item_history import ItemHistory

    if not item.is_deleted:
        raise ServiceRejectionError('item_not_deleted')

    if item.deleted_at:
        await log_history_async(
            db,
            item,
            ItemAction.RESTORED,
            {
                'restored': True,
                'previous_deletion_reason': item.deletion_reason,
                'deleted_at': item.deleted_at.isoformat(),
            },
            user_id=user.id,
        )

    # delete_item stores the pre-deletion quantity in the DELETED entry.
    deleted_entry = await db.execute(
        select(ItemHistory.changes)
        .where(
            ItemHistory.item_id == item.id,
            ItemHistory.action == ItemAction.DELETED.value,
        )
        .order_by(ItemHistory.created_at.desc())
        .limit(1)
    )
    changes_row = deleted_entry.first()
    changes = changes_row[0] if changes_row else None

    # Older rows hold a number, newer ones a string; Decimal reads both alike.
    # Zero is a valid quantity (a used-up record comes back as one); only a
    # history that names none is refused.
    old_qty = changes.get('old_quantity') if changes else None
    if old_qty is None:
        raise ServiceRejectionError('item_restore_quantity_unknown')
    restore_qty = Decimal(str(old_qty))

    deleted_reason = item.deletion_reason
    deleted_at = item.deleted_at
    item.is_deleted = False
    item.deleted_at = None
    item.deleted_by = None
    item.deletion_reason = None

    archived_quantity = await apply_quantity_change(
        db,
        item,
        restore_qty,
        user_id=user.id,
        move_reference_type=StockMoveReferenceType.ITEM_RESTORE,
        sync_valuation=False,
    )
    await post_restored_cost_async(
        db,
        item,
        restore_qty - archived_quantity,
        drained=changes.get('drained_layers') if changes else None,
        deleted_at=deleted_at,
    )
    await db.flush()

    # Pairs with the SOFT_DELETE entry, which alone would say the product is
    # gone.
    await log_action_async(
        db,
        organization_id=item.organization_id,
        user_id=user.id,
        action=AuditAction.RESTORE,
        target_type=AuditTargetType.ITEM,
        target_id=item.id,
        snapshot={
            'name': item.name,
            'before': {'is_deleted': True, 'deletion_reason': deleted_reason},
            'after': {
                'is_deleted': False,
                # The digits the column keeps, not the history's.
                'quantity': quantise(item.quantity, 3),
            },
        },
    )

    await event_bus.emit_transactional(
        db,
        SystemEvent.ITEM_UPDATED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(user.organization_id),
                'item': item,
                'changes': {'restored': True},
                'user_id': str(user.id),
                **stock_figures(archived_quantity, item.quantity),
            }
        ),
    )

    await db.refresh(item, ['category', 'template'])
    return item


async def purge_item(
    db: AsyncSession,
    item: Item,
    user: UserContextDTO | None,
    reason: str | None = None,
) -> None:
    """Permanently remove a soft-deleted item from the database.

    Only items with is_deleted=True can be purged, and only when the
    organization allows permanent deletion. Outside DEBUG and TESTING a reason
    of at least three characters is required. The ``before_purge`` interceptor
    hook lets modules veto first (e.g. posted document lines, stock-take
    evidence).

    The item snapshot and its full ``ItemHistory``, which the FK CASCADE
    wipes, are written to the immutable audit_log before the deletion.

    ``user`` is ``None`` for system purges (archive retention): the entry then
    has a null ``user_id`` and the reason marks the actor (``RETENTION``).
    """
    from app.config import settings
    from app.core.events import SystemEvent, TenantEventPayload, event_bus
    from app.core.interceptors import interceptor_pipeline
    from app.services.audit_service import item_to_snapshot, log_purge_async

    from ._update import _reference_names

    if not item.is_deleted:
        raise ServiceRejectionError('item_purge_requires_archived')

    if not await _org_allows_permanent_delete(db, item.organization_id):
        raise PermissionError(
            get_error_message('permanent_delete_disabled', get_current_lang())
        )

    if (
        not settings.DEBUG
        and not settings.TESTING
        and (not reason or len(reason.strip()) < 3)
    ):
        raise ServiceRejectionError('item_purge_reason_required')

    item_id = item.id
    organization_id = str(item.organization_id)

    context = build_module_context(db, organization_id, user)

    # Modules may veto the purge before anything is written or deleted.
    await interceptor_pipeline.run_before_item_purge(item_id, context)

    # This entry is the only place the row's references survive, so they are
    # stored by name: an id alone would mean nothing later.
    snapshot = item_to_snapshot(item) | await _reference_names(
        db,
        {
            'organization_id': item.organization_id,
            'storage_location_id': item.storage_location_id,
            'category_id': item.category_id,
            'template_id': item.template_id,
        },
    )
    history = await _capture_item_history(db, item_id)

    await log_purge_async(
        db,
        organization_id=item.organization_id,
        user_id=user.id if user else None,
        target_type='item',
        target_id=item_id,
        snapshot=snapshot,
        reason=reason,
        meta_data={
            'environment': 'development' if settings.DEBUG else 'production',
            'item_history': history,
        },
    )

    purged_quantity = item.quantity
    await db.delete(item)
    await db.flush()

    await event_bus.emit_transactional(
        db,
        SystemEvent.ITEM_DELETED,
        TenantEventPayload.model_validate(
            {
                'organization_id': organization_id,
                'item_id': str(item_id),
                'user_id': str(user.id) if user is not None else None,
                **stock_figures(purged_quantity, Decimal('0')),
            }
        ),
    )
    await interceptor_pipeline.run_after_item_delete(item_id, context)


async def _capture_item_history(
    db: AsyncSession, item_id: UUID
) -> list[dict[str, Any]]:
    """Serialise the item's full history before purge destroys it.

    ``item_history.item_id`` has ``ondelete='CASCADE'``; the PURGE entry of
    the immutable ``audit_log`` keeps the rows readable.
    """
    from sqlalchemy import select

    from app.models.item_history import ItemHistory

    result = await db.execute(
        select(ItemHistory)
        .where(ItemHistory.item_id == item_id)
        .order_by(ItemHistory.created_at)
    )
    rows = result.scalars().all()
    return [
        {
            'id': str(h.id),
            'action': h.action,
            'changes': h.changes,
            'source_document_id': str(h.source_document_id)
            if h.source_document_id
            else None,
            'user_id': str(h.user_id) if h.user_id else None,
            'created_at': h.created_at.isoformat() if h.created_at else None,
        }
        for h in rows
    ]


# Business profiles that start with permanent deletion locked; the org can
# still switch the setting on.
_PURGE_LOCKED_PROFILES = frozenset({'equipment_wms', 'clean_core'})


def resolve_allow_permanent_delete(
    settings: dict[str, Any] | None, active_profile_id: str | None
) -> bool:
    """Effective ``allow_permanent_delete`` value for an organization.

    The explicit setting wins. When unset, the product profile decides:
    audited business profiles start locked; home profiles and orgs without a
    profile are allowed.
    """
    if settings and 'allow_permanent_delete' in settings:
        return bool(settings['allow_permanent_delete'])
    return active_profile_id not in _PURGE_LOCKED_PROFILES


async def _org_allows_permanent_delete(db: AsyncSession, organization_id: UUID) -> bool:
    """Load the org and resolve the purge flag.

    The two columns are selected explicitly because ``active_profile_id`` is
    deferred: for an org already in the identity map (the retention run),
    ``db.get`` ignores ``undefer``, and touching the attribute would lazy-load
    on an async session.
    """
    from sqlalchemy import select

    from app.models.organization import Organization

    row = (
        await db.execute(
            select(Organization.settings, Organization.active_profile_id).where(
                Organization.id == organization_id
            )
        )
    ).one_or_none()
    if row is None:
        return False
    return resolve_allow_permanent_delete(row.settings, row.active_profile_id)
