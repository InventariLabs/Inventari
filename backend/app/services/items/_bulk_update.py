"""Bulk item update: multi-item field updates with per-row savepoints."""

from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cache import cache_invalidate_org_queries
from app.core.context import ModuleContext
from app.core.contracts import AuditAction, AuditTargetType, UserContextDTO
from app.core.db_utils import in_ids
from app.core.exceptions import ServiceRejectionError
from app.models.item import Item
from app.models.item_history import ItemAction
from app.models.stock_move import StockMoveReferenceType
from app.models.storage_location import LocationUsage, StorageLocation
from app.schemas._common import keyed_by_column
from app.schemas.item import ItemBulkUpdate, _take_unit_confirmation
from app.services._stock_quant_ops import lock_stock_async
from app.services.audit_service import log_action_async

from ._consumed_place import clear_emptied_from
from ._date_meta import LEGACY_DATE_FIELDS, legacy_date_in_meta
from ._module_owner import resolve_module_owner
from ._stock_quant import apply_quantity_change_async, lock_record_stock_async
from ._stock_relocation import carry_record_stock_async, shelf_change_keys
from ._unit_choice import log_unit_chosen_over_template_async
from ._update import (
    _announce_update_async,
    _apply_field_updates,
    _build_context,
    _capture_old_values,
    _changed_fields,
    _prepare_update_async,
    _price_terms,
    _reference_names,
    _restate_the_batch_date_async,
    _sync_extra_barcodes_async,
    _sync_template_fields,
    _validate_quantity_and_currency,
    keep_record_in_card_unit_async,
    restate_stock_cost_for_price_change_async,
    stamp_card_change_async,
)
from .history import log_history_async


async def _get_storage_ids(
    db: AsyncSession, organization_id: UUID | None
) -> list[UUID]:
    if organization_id is None:
        return []
    result = await db.scalars(
        select(StorageLocation.id).where(
            StorageLocation.organization_id == organization_id
        )
    )
    return list(result.all())


async def _ensure_referenced_ids_are_own(
    db: AsyncSession, update_dict: dict[str, Any], org_id: UUID | None
) -> None:
    """Refuse ids in the payload that belong to another organization.

    The batch needs the single update's guards on the category, the shelf
    (records parked on another organization's would be handed over to it) and
    the units. Checked once before the per-item loop: each id is one value for
    the whole batch, and callers expect all-or-nothing.
    """
    if org_id is None:
        return

    from ._create import (
        _ensure_category_async,
        _ensure_storage_location_async,
        _ensure_uom_async,
    )

    if 'category_id' in update_dict:
        await _ensure_category_async(db, update_dict['category_id'], org_id)

    if 'storage_location_id' in update_dict:
        await _ensure_storage_location_async(
            db, update_dict['storage_location_id'], org_id
        )

    for field in ('uom_id', 'weight_uom_id'):
        if update_dict.get(field):
            await _ensure_uom_async(db, update_dict[field], org_id)


async def _ensure_barcode_names_one_record_async(
    db: AsyncSession,
    update_dict: dict[str, Any],
    items: list[Item],
    org_id: UUID | None,
) -> None:
    """The single edit's barcode rule, stated for a whole batch.

    One code names one record, so a batch of several asking for one code is
    refused before anything is written, whatever the database holds. A batch
    of one runs the single edit's own check, and gets its refusal rather than
    a 500 from the unique index.
    """
    barcode = update_dict.get('barcode')
    if not barcode or not items:
        return
    if len(items) > 1:
        raise ServiceRejectionError(
            'barcode_names_one_record', count=len(items), barcode=barcode
        )
    if org_id is None:
        return

    from ._create import _ensure_barcode_unique_async

    await _ensure_barcode_unique_async(db, org_id, barcode, exclude_item_id=items[0].id)


async def _ensure_serial_names_one_record_async(
    db: AsyncSession,
    update_dict: dict[str, Any],
    items: list[Item],
    org_id: UUID | None,
) -> None:
    """The single edit's serial rule, stated for a whole batch.

    Works as :func:`_ensure_barcode_names_one_record_async` does for a code.
    """
    serial = update_dict.get('serial_number')
    if not serial or not serial.strip() or not items:
        return
    serial = serial.strip()
    if len(items) > 1:
        raise ServiceRejectionError(
            'serial_names_one_record', count=len(items), serial_number=serial
        )
    if org_id is None:
        return

    from ._create import _ensure_serial_unique_async

    await _ensure_serial_unique_async(db, org_id, serial, exclude_item_id=items[0].id)


async def _lock_the_batch_stock_async(
    db: AsyncSession, items: list[Item], update_dict: dict[str, Any]
) -> None:
    """Lock every group this batch writes, in one call, before the loop.

    The groups are the shelf every record stands on when its number moves, and
    the shelves each relocated record leaves and joins. ``lock_stock_async``
    orders them, so batches crossing the same shelves queue instead of
    deadlocking.

    Each record's number, grain and shelf are then read again under the lock:
    the values read before the wait may be stale, and two batches of one
    selection would both post the difference from the same old number, or carry
    the same holding off one shelf twice. The read goes in ``id`` order, so
    batches also meet in one order on records that have no card and so no
    group to queue on.
    """
    quantity_changed = 'quantity' in update_dict
    location_changed = 'storage_location_id' in update_dict
    keys: list[tuple[UUID, UUID]] = []
    if quantity_changed:
        keys += [
            (item.template_id, item.storage_location_id)
            for item in items
            if item.template_id is not None and item.storage_location_id is not None
        ]
    if location_changed:
        keys += shelf_change_keys(items, update_dict['storage_location_id'])
    if keys:
        await lock_stock_async(db, items[0].organization_id, keys=keys)
    if quantity_changed or location_changed:
        for item in sorted(items, key=lambda record: record.id):
            await lock_record_stock_async(db, item)


async def bulk_update_items(
    db: AsyncSession, bulk_data: ItemBulkUpdate, user: UserContextDTO
) -> int:
    user_storage_ids = await _get_storage_ids(db, user.organization_id)
    result = await db.execute(
        select(Item).where(
            Item.id.in_(bulk_data.item_ids),
            in_ids(Item.storage_location_id, user_storage_ids),
            Item.is_deleted.is_(False),
        )
    )
    items = list(result.scalars().all())

    update_dict = keyed_by_column(bulk_data.update_data.model_dump(exclude_unset=True))
    if 'metadata' in update_dict:
        update_dict['meta_data'] = update_dict.pop('metadata')
    # The confirmation has no column to land in; the unit guard below spends
    # it. Read from a copy, so each record keeps it for its own opening steps.
    confirmed_unit = _take_unit_confirmation(dict(update_dict))
    # The quantity as typed, before the schema cuts it to the store's three
    # places: the unit's precision gate measures this number, so 2.5 of a
    # counted unit is refused rather than rounded.
    quantity_as_named = bulk_data.update_data.quantity_as_named

    if not update_dict:
        return 0

    await _ensure_referenced_ids_are_own(db, update_dict, user.organization_id)

    # Before the loop, as for the ids above.
    await _ensure_barcode_names_one_record_async(
        db, update_dict, items, user.organization_id
    )
    await _ensure_serial_names_one_record_async(
        db, update_dict, items, user.organization_id
    )

    # The single update's rules: no unit swap on a record holding stock, a
    # quantity that fits its unit's precision, the organization's currency.
    # Before the loop, because the payload is one value for the whole batch
    # and callers expect all-or-nothing.
    for item in items:
        await _validate_quantity_and_currency(
            db,
            item,
            dict(update_dict),
            user,
            confirmed=confirmed_unit,
            quantity_as_named=quantity_as_named,
        )

    quantity_changed = 'quantity' in update_dict
    location_changed = 'storage_location_id' in update_dict

    # A closed period, decided on the organization's day and not the server's,
    # blocks the whole batch.
    if (quantity_changed or location_changed) and items:
        from app.core.period_guard import check_period_not_closed
        from app.services.analytics._common import org_today_async

        org_id: UUID | None = items[0].organization_id
        if org_id is not None:
            await check_period_not_closed(db, org_id, await org_today_async(db, org_id))

    if items and (location_changed or quantity_changed):
        await _lock_the_batch_stock_async(db, items, update_dict)

    context = _build_context(db, user)
    updated_count = 0
    for item in items:
        # A savepoint, so a bad row takes back only its own writes.
        async with db.begin_nested():
            await _update_one_async(
                db,
                item,
                dict(update_dict),
                user,
                context,
                quantity_as_named=quantity_as_named,
            )
            updated_count += 1

    await db.flush()
    # Unconditional: log_action_async invalidates the analytics read-models
    # per entry, but a batch may move stock without writing one.
    if user.organization_id is not None:
        await cache_invalidate_org_queries(user.organization_id)
    return updated_count


async def _update_one_async(
    db: AsyncSession,
    item: Item,
    data: dict[str, Any],
    user: UserContextDTO,
    context: ModuleContext,
    *,
    quantity_as_named: Decimal | None = None,
) -> None:
    """One record of the batch, taken through the single edit's own steps.

    ``_prepare_update_async`` runs the opening steps (the before hooks, the
    metadata, the custom fields, the unit and currency rules) for both doors.
    *quantity_as_named* is the number the caller typed, before the schema
    rounded it, for the precision gate. Schema fields that are not the
    record's columns (the low-stock threshold, the unit weight, the further
    barcodes, a freeze date) are routed by the single edit's helpers, which take them off *data*, this
    record's own copy of the payload.
    """
    version_read = item.version
    dates_before = {
        field: legacy_date_in_meta(item.meta_data, field)
        for field in LEGACY_DATE_FIELDS
        if field in data
    }
    data, confirmed_unit, template_uom_id = await _prepare_update_async(
        db, item, data, user, context, quantity_as_named=quantity_as_named
    )
    chosen_uom_id = data.get('uom_id')
    entered_quantity = data.get('quantity')
    await keep_record_in_card_unit_async(db, item, data, template_uom_id)
    old_values = _capture_old_values(item, data)
    old_location, old_quantity = item.storage_location_id, item.quantity
    if 'expiry_date' in data:
        await _restate_the_batch_date_async(db, item, data['expiry_date'], user)
    _apply_field_updates(item, data)
    if item.storage_location_id != old_location:
        target = await db.get(StorageLocation, item.storage_location_id)
        if target is not None and target.usage == LocationUsage.INTERNAL:
            clear_emptied_from(item)
    # The stock follows the record to its new shelf. Apart from the quantity
    # change below, so a batch that changes both takes the stock off the old
    # shelf as well.
    if 'storage_location_id' in data:
        await carry_record_stock_async(
            db,
            item,
            from_location_id=old_location,
            quantity=old_quantity,
            user_id=user.id,
        )
    await restate_stock_cost_for_price_change_async(
        db,
        item,
        old_values.get('purchase_price'),
        data.get('purchase_price'),
        held=old_quantity,
        organization_id=user.organization_id,
    )
    if 'quantity' in data:
        await apply_quantity_change_async(
            db,
            item,
            item.quantity,
            old_quantity=old_values.get('quantity'),
            user_id=user.id,
            internal=True,
            move_reference_type=StockMoveReferenceType.CORRECTION,
        )
    # Ownership follows the namespaces the record carries now, so one added
    # through the batch is reflected.
    item.module_name = resolve_module_owner(item.meta_data)
    if confirmed_unit:
        await log_unit_chosen_over_template_async(
            db,
            item,
            ItemAction.UPDATED,
            template_uom_id=template_uom_id,
            chosen_uom_id=chosen_uom_id,
            entered_quantity=entered_quantity,
            user_id=user.id,
        )
    template_changes = await _sync_template_fields(
        db, item, data, user
    ) | await _sync_extra_barcodes_async(db, item, data, user)
    await stamp_card_change_async(db, item, template_changes, version_read=version_read)
    date_changes = {
        field: (before, legacy_date_in_meta(item.meta_data, field))
        for field, before in dates_before.items()
        if before != legacy_date_in_meta(item.meta_data, field)
    }
    changed = _changed_fields(old_values, data) | date_changes | template_changes
    if changed:
        await _trace_async(db, item, changed, old_values, data, user)
        await _announce_update_async(
            db, item, data, user, context, previous_quantity=old_quantity
        )


async def _trace_async(
    db: AsyncSession,
    item: Item,
    changed: dict[str, tuple[Any, Any]],
    old_values: dict[str, Any],
    data: dict[str, Any],
    user: UserContextDTO,
) -> None:
    """The record's history and the organization journal, naming what moved.

    Both are built from what the record, its card and its dates took, not from
    the payload: a name the record already has writes no row, and a field it
    cannot take is not named. The caller skips this when nothing moved.
    """
    # A record column keeps its own value; what the record keeps elsewhere
    # (the card's threshold, a date in ``meta_data``) has left *data* and reads
    # as the change says. Ids are named on both sides, as the single edit does.
    old = {f: old_values[f] if f in data else was for f, (was, _) in changed.items()}
    new = {f: data[f] if f in data else now for f, (_, now) in changed.items()}
    before_names = await _reference_names(
        db, {f: old_values.get(f, changed[f][0]) for f in changed}
    )
    after_names = await _reference_names(
        db, {f: data.get(f, changed[f][1]) for f in changed}
    )
    price_before, price_after = await _price_terms(db, item, changed, old_values)
    before_names |= price_before
    after_names |= price_after
    await log_history_async(
        db,
        item,
        ItemAction.UPDATED,
        {
            'old': old | before_names,
            'new': new | after_names,
            'bulk': True,
        },
        user_id=user.id,
    )
    # The `bulk` flag tells the reader it was one batch.
    if user.organization_id is None:
        return
    await log_action_async(
        db,
        organization_id=user.organization_id,
        user_id=user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.ITEM,
        target_id=item.id,
        snapshot={
            'name': item.name,
            # The change pairs, not the record's raw columns: a Decimal is not
            # JSON, and the pair has already been read for the log.
            'before': {f: was for f, (was, _) in changed.items()} | before_names,
            'after': {f: now for f, (_, now) in changed.items()} | after_names,
        },
        meta_data={'bulk': True},
    )


# This writer builds both sides of its snapshot from the update payload, so
# every key it can write is a field the schema and the model share. The
# snapshot-key exporter reads this declaration
# (backend/scripts/export_audit_snapshot_keys.py); a writer of the same shape
# declares its own pair beside its own loop.
AUDIT_PAYLOAD_SCHEMA = ('ItemUpdate', 'Item')

# The payload fields the record keeps in ``meta_data``, by the word the API
# reads them by. The card's fields a batch names (``min_quantity``,
# ``weight_value``) are declared by the card's own writer.
_AUDITED_LEGACY_DATES = ('freeze_date',)
