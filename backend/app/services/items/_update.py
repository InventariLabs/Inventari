from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.context import ModuleContext, build_module_context
from app.core.contracts import UserContextDTO
from app.core.edit_version import if_match_holds, stale_edit_refusal
from app.core.events import SystemEvent, TenantEventPayload, event_bus
from app.core.exceptions import ServiceRejectionError
from app.core.interceptors import interceptor_pipeline
from app.core.logging import get_logger
from app.core.money import quantise
from app.core.open_package import is_marked_open
from app.core.posting_batch import current_batch
from app.i18n.service import get_unit_label, stated_quantity
from app.models.audit_log import AuditAction, AuditTargetType
from app.models.category import Category
from app.models.item import Item
from app.models.item_history import ItemAction
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMoveReferenceType
from app.models.storage_location import LocationUsage, StorageLocation
from app.models.uom import Uom
from app.schemas._common import keyed_by_column
from app.schemas.item import (
    ItemQuantityAdd,
    ItemQuantityUpdate,
    ItemUpdate,
    _take_unit_confirmation,
)
from app.services._stock_lot_ops import get_lot_async, set_lot_expiry_async
from app.services.assistant_stock_guard import refuse_stock_change_by_assistant
from app.services.audit_service import (
    audit_key,
    audit_value,
    log_action_async,
    quantity_unit_of,
)
from app.services.product_barcodes import (
    set_extra_barcodes_async,
    stays_hyphenated_async,
)
from app.services.valuation_service import ValuationService

from ._consumed_place import (
    bring_back_from_consumed_async,
    clear_emptied_from,
    file_under_consumed_async,
    refuse_a_raise_in_virtual_place_async,
)
from ._loaded import load_weight_unit, settle_category
from ._module_owner import resolve_module_owner
from ._product_code import place_edited_product_code_async
from ._stock_quant import (
    _refuse_what_the_grain_cannot_give_async,
    adopt_card_with_opening_async,
    apply_quantity_change_async,
    lock_record_stock_async,
    stock_figures,
)
from ._stock_relocation import carry_record_stock_async, lock_shelf_change_async
from ._template import (
    SHELF_LIFE_FIELDS,
    refuse_a_shared_shelf_life_change,
    refuse_a_shared_strategy_change,
    refuse_a_shared_weight_change,
    refuse_sku_in_use_async,
)
from ._unit_choice import (
    keep_in_card_unit_async,
    log_unit_chosen_over_template_async,
    refuse_unconfirmed_unit_difference_async,
)
from .history import log_history_async

logger = get_logger(__name__)


async def update_item(
    db: AsyncSession,
    item: Item,
    item_in: ItemUpdate,
    user: UserContextDTO,
    *,
    bulk: bool = False,
    if_match: str | None = None,
    measured_quantity: bool = False,
) -> Item:
    """Apply an edit to one record.

    ``bulk`` marks the edit as one of a batch in its journal entry
    (``meta_data.bulk``).

    ``if_match`` is the ETag of the copy the edit was made on
    (``app.core.edit_version``): a version the record has moved past is refused
    before anything is written. A caller that passes one reads the record under
    its row lock, so nobody moves it before the write.

    ``measured_quantity`` says the quantity was worked out from the weight or
    volume left in a partly used package, so a counted unit takes its fraction.
    The caller has checked the number against the unit it was measured in.
    """
    if not if_match_holds(if_match, item.version):
        raise await _stale_edit_refusal_async(db, item)
    update_data = keyed_by_column(item_in.model_dump(exclude_unset=True))

    await _leave_a_hyphenated_code_async(db, item, update_data, user)
    await _validate_uniqueness(db, item, update_data, user)
    # The guards create applies: a foreign id would leak another
    # organization's category or unit through the response, and a foreign
    # shelf would hand it the record and its stock.
    if 'category_id' in update_data and user.organization_id is not None:
        from ._create import _ensure_category_async

        await _ensure_category_async(
            db, update_data['category_id'], user.organization_id
        )
    if user.organization_id is not None:
        from ._create import _ensure_uom_async

        for field in ('uom_id', 'weight_uom_id'):
            if update_data.get(field):
                await _ensure_uom_async(db, update_data[field], user.organization_id)
    if 'storage_location_id' in update_data and user.organization_id is not None:
        from ._create import _ensure_storage_location_async

        await _ensure_storage_location_async(
            db, update_data['storage_location_id'], user.organization_id
        )
    context = _build_context(db, user)
    update_data, confirmed_unit, template_uom_id = await _prepare_update_async(
        db,
        item,
        update_data,
        user,
        context,
        quantity_as_named=item_in.quantity_as_named,
        measured_quantity=measured_quantity,
    )
    chosen_uom_id = update_data.get('uom_id')
    entered_quantity = update_data.get('quantity')
    await keep_record_in_card_unit_async(db, item, update_data, template_uom_id)
    # A used-up record stands in a virtual place and keeps the shelf it left.
    # Raising its quantity brings it back before the stock lock is taken, so
    # both places are locked together, in one order, before the record row.
    if (
        'quantity' in update_data
        and (update_data.get('quantity') or Decimal('0')) > 0
        and (item.quantity or Decimal('0')) <= 0
        and 'storage_location_id' not in update_data
    ):
        await bring_back_from_consumed_async(db, item)
        await db.flush()
    # The delta is measured from the number read under the lock, or two edits
    # of one record would both post against the old one. A shelf-only edit
    # takes the lock too, because it carries that number off the old shelf.
    # When the shelf moves, both shelf groups are locked first, in the order
    # every multi-group writer shares.
    if 'storage_location_id' in update_data:
        await lock_shelf_change_async(db, [item], update_data['storage_location_id'])
    if 'quantity' in update_data or 'storage_location_id' in update_data:
        await lock_record_stock_async(db, item)
    version_read = item.version
    code_change = (
        await place_edited_product_code_async(
            db, user.organization_id, item, update_data
        )
        if user.organization_id is not None
        else {}
    )
    old_values = _capture_old_values(item, update_data)
    old_location_id, old_quantity = item.storage_location_id, item.quantity
    if 'expiry_date' in update_data:
        await _restate_the_batch_date_async(db, item, update_data['expiry_date'], user)
    _apply_field_updates(item, update_data)
    if 'quantity' in update_data and (update_data.get('quantity') or Decimal('0')) > (
        old_quantity or Decimal('0')
    ):
        await refuse_a_raise_in_virtual_place_async(db, item)
    if item.storage_location_id != old_location_id:
        target = await db.get(StorageLocation, item.storage_location_id)
        if target is not None and target.usage == LocationUsage.INTERNAL:
            clear_emptied_from(item)
    # The stock moves to the new shelf first, as the record held it, and a
    # quantity changed in the same request is posted there. Only in this order
    # does the old shelf give up everything it held.
    await carry_record_stock_async(
        db,
        item,
        from_location_id=old_location_id,
        quantity=old_quantity,
        user_id=user.id,
    )
    await restate_stock_cost_for_price_change_async(
        db,
        item,
        old_values.get('purchase_price'),
        update_data.get('purchase_price'),
        held=old_quantity,
        organization_id=user.organization_id,
    )
    await _handle_quantity_change(db, item, update_data, old_values, user)
    # A module namespace this update added or dropped changes the owner.
    item.module_name = resolve_module_owner(item.meta_data)
    if confirmed_unit and template_uom_id is not None:
        await log_unit_chosen_over_template_async(
            db,
            item,
            ItemAction.UPDATED,
            template_uom_id=template_uom_id,
            chosen_uom_id=chosen_uom_id,
            entered_quantity=entered_quantity,
            user_id=user.id,
        )
    template_changes = (
        code_change
        | await _sync_template_fields(db, item, update_data, user)
        | await _sync_extra_barcodes_async(db, item, update_data, user)
    )
    await stamp_card_change_async(db, item, template_changes, version_read=version_read)
    await _log_and_emit(
        db, item, update_data, old_values, template_changes, user, context, bulk=bulk
    )
    return item


async def _stale_edit_refusal_async(db: AsyncSession, item: Item) -> Exception:
    """The 409 for an edit made on an old copy, naming the record's last writer."""
    from app.services.item_history_service import list_for_item_async

    last = await list_for_item_async(db, item.id, item.organization_id, limit=1)
    return stale_edit_refusal(
        version=item.version,
        updated_at=item.updated_at,
        changed_by=last[0].user_id if last else None,
    )


async def _leave_a_hyphenated_code_async(
    db: AsyncSession, item: Item, update_data: dict[str, object], user: UserContextDTO
) -> None:
    """Drop a code the form only sent back without the hyphens it is stored with.

    The form shows the record's code, or the product's when the record has none.
    """
    code = update_data.get('barcode')
    if not code or not isinstance(code, str) or user.organization_id is None:
        return
    held = item.barcode
    if not held and item.template_id is not None:
        template = await db.get(ProductTemplate, item.template_id)
        held = template.barcode if template else None
    if held and await stays_hyphenated_async(
        db,
        user.organization_id,
        held,
        code,
        template_id=item.template_id,
        item_id=item.id,
    ):
        del update_data['barcode']


async def _validate_uniqueness(
    db: AsyncSession, item: Item, update_data: dict[str, Any], user: UserContextDTO
) -> None:
    """Reject serial_number/barcode collisions before applying the update."""
    if (
        'serial_number' in update_data
        and update_data['serial_number']
        and update_data['serial_number'].strip()
        and update_data['serial_number'] != item.serial_number
    ):
        from ._create import _ensure_serial_unique_async

        if user.organization_id is not None:
            await _ensure_serial_unique_async(
                db,
                user.organization_id,
                update_data['serial_number'],
                exclude_item_id=item.id,
            )

    # Checked here so a taken barcode is a clean refusal, not an error of the
    # unique index.
    if (
        user.organization_id is not None
        and 'barcode' in update_data
        and update_data['barcode']
        and update_data['barcode'] != item.barcode
    ):
        from ._create import _ensure_barcode_unique_async

        await _ensure_barcode_unique_async(
            db,
            user.organization_id,
            update_data['barcode'],
            exclude_item_id=item.id,
        )


async def restate_stock_cost_for_price_change_async(
    db: AsyncSession,
    item: Item,
    old_price: Decimal | None,
    new_price: Decimal | None,
    *,
    held: Decimal | None,
    organization_id: UUID | None,
) -> None:
    """Carry a corrected purchase price to the stock its own record holds.

    The record's open cost layers move by the difference, so freight and other
    costs on a layer stay, and other records of the product keep their value. A
    layer opened when the record had no price takes the new price itself. What
    already left stock keeps its cost, and the change is dated now, so a report
    about an earlier instant is unchanged. Clearing the price restates nothing.

    *held* is the quantity before the edit: one that changes price and
    quantity together posts the quantity afterwards.
    """
    if (
        organization_id is None
        or item.template_id is None
        or new_price is None
        or old_price == new_price
    ):
        return
    await ValuationService.restate_open_layers_for_price_change_async(
        db,
        organization_id,
        item.template_id,
        item.id,
        Decimal(old_price) if old_price is not None else None,
        Decimal(new_price),
        held=held or Decimal('0'),
        currency=item.currency,
    )


def _build_context(db: AsyncSession, user: UserContextDTO) -> ModuleContext:
    return build_module_context(db, user.organization_id, user)


async def _run_before_interceptors(
    item_id: UUID, update_data: dict[str, Any], context: ModuleContext
) -> dict[str, Any]:
    return await interceptor_pipeline.run_before_item_update(
        item_id, update_data, context
    )


async def _prepare_update_async(
    db: AsyncSession,
    item: Item,
    update_data: dict[str, Any],
    user: UserContextDTO,
    context: ModuleContext,
    *,
    quantity_as_named: Decimal | None = None,
    measured_quantity: bool = False,
) -> tuple[dict[str, Any], bool, UUID | None]:
    """The opening steps of an edit, for one record or for each of a batch.

    The before hooks run first, so everything after them checks the payload
    they answered with: the metadata, the unit confirmation, the custom fields
    and the unit and currency rules.

    Returns the payload to write, whether the caller confirmed a unit that
    differs from its card's, and the card's unit when the edit moves it.
    """
    update_data = await _run_before_interceptors(item.id, update_data, context)
    _apply_meta_data(item, update_data)
    # Taken out before anything is applied: it has no column to land in.
    confirmed_unit = _take_unit_confirmation(update_data)
    await _validate_custom_fields(db, item, update_data)
    template_uom_id = await _validate_quantity_and_currency(
        db,
        item,
        update_data,
        user,
        confirmed=confirmed_unit,
        quantity_as_named=quantity_as_named,
        measured_quantity=measured_quantity,
    )
    return update_data, confirmed_unit, template_uom_id


def _apply_meta_data(item: Item, update_data: dict[str, Any]) -> None:
    """Normalize legacy metadata keys (metadata -> meta_data, freeze_date)."""
    if 'metadata' in update_data:
        update_data['meta_data'] = update_data.pop('metadata')

    # Route legacy top-level date fields (freeze_date) into meta_data, merging
    # with existing meta_data so other namespaces are preserved.
    if 'freeze_date' in update_data:
        from app.services.items._date_meta import merge_legacy_date_into_meta

        item.meta_data = merge_legacy_date_into_meta(
            item.meta_data, 'freeze_date', update_data.pop('freeze_date')
        )


async def _validate_custom_fields(
    db: AsyncSession, item: Item, update_data: dict[str, Any]
) -> None:
    """Validate custom field values against the category's field_definitions."""
    # The category may change in the same update.
    effective_category_id = update_data.get('category_id') or item.category_id
    if update_data.get('meta_data') and effective_category_id:
        from app.models.category import Category
        from app.services.fields.validation import validate_item_metadata_fields

        category = await db.get(Category, effective_category_id)
        if category is not None:
            validate_item_metadata_fields(
                update_data['meta_data'], category.field_definitions
            )


async def quantity_after_edit_async(
    db: AsyncSession,
    item: Item,
    item_in: ItemUpdate,
    user: UserContextDTO,
    *,
    measured_quantity: bool = False,
) -> Decimal:
    """The number :func:`update_item` would leave on *item*, without the edit.

    Runs the edit's opening steps and refuses what they, or the holds on the
    shelf, would refuse. Those steps may touch the record in the session, so
    the caller runs this inside a savepoint it rolls back.
    """
    before = item.quantity or Decimal('0')
    update_data, _, template_uom_id = await _prepare_update_async(
        db,
        item,
        keyed_by_column(item_in.model_dump(exclude_unset=True)),
        user,
        _build_context(db, user),
        quantity_as_named=item_in.quantity_as_named,
        measured_quantity=measured_quantity,
    )
    await keep_record_in_card_unit_async(db, item, update_data, template_uom_id)
    after = update_data.get('quantity')
    if after is None or after == before:
        return before
    refuse_stock_change_by_assistant()
    if after < before:
        take = before - after
        await _refuse_what_the_grain_cannot_give_async(db, item, take, unwritten=take)
    return Decimal(after)


async def _refuse_unit_removal(
    db: AsyncSession, item: Item, update_data: dict[str, Any]
) -> None:
    """Refuse an edit that would leave the record without a unit.

    Putting in pieces instead would relabel the stock. A record that already
    has no unit is not refused for a ``null`` it states again.
    """
    if 'uom_id' not in update_data or update_data['uom_id'] is not None:
        return
    if item.uom_id is None:
        return

    from app.services.uom_service import get_uom_async

    current = await get_uom_async(db, item.uom_id)
    raise ServiceRejectionError(
        'item_unit_cannot_be_removed',
        unit=current.symbol if current else str(item.uom_id),
    )


async def _refuse_unit_swap_under_stock(
    db: AsyncSession, item: Item, update_data: dict[str, Any]
) -> None:
    """Refuse a unit change on a record that holds stock.

    It would turn "5 pcs" into "5 kg" without conversion. An empty record may
    change its unit.
    """
    new_uom_id = update_data.get('uom_id')
    if new_uom_id is None or new_uom_id == item.uom_id:
        return
    if not item.quantity or item.quantity <= 0:
        return

    from app.services.uom_service import get_uom_async

    current = await get_uom_async(db, item.uom_id) if item.uom_id else None
    incoming = await get_uom_async(db, new_uom_id)
    raise ServiceRejectionError(
        'item_unit_change_blocked_by_stock',
        current_unit=get_unit_label(current.symbol) if current else '—',
        new_unit=get_unit_label(incoming.symbol) if incoming else str(new_uom_id),
        quantity=stated_quantity(item.quantity),
    )


async def keep_record_in_card_unit_async(
    db: AsyncSession,
    item: Item,
    update_data: dict[str, Any],
    template_uom_id: UUID | None,
) -> None:
    """Restate an edit that names another unit in the record's card's unit.

    *template_uom_id* is what ``_validate_quantity_and_currency`` returns: the
    card's unit when the edit moves the record's unit, else ``None``. Only an
    empty record's unit may move, so the quantity to restate is the one the
    edit names, by the rule create uses (``keep_in_card_unit_async``).
    """
    if template_uom_id is None or item.template_id is None:
        return
    card = await db.get(ProductTemplate, item.template_id)
    await keep_in_card_unit_async(db, update_data, card, product_name=item.name)


async def _matched_template_uom_id_async(db: AsyncSession, item: Item) -> UUID | None:
    """The unit this record's product template keeps: its reference unit.

    ``None`` when the record has no template or the template no unit, so there
    is nothing to confirm.
    """
    if item.template_id is None:
        return None
    return await db.scalar(
        select(ProductTemplate.uom_id).where(ProductTemplate.id == item.template_id)
    )


async def _validate_quantity_and_currency(
    db: AsyncSession,
    item: Item,
    update_data: dict[str, Any],
    user: UserContextDTO,
    *,
    confirmed: bool = False,
    quantity_as_named: Decimal | None = None,
    measured_quantity: bool = False,
) -> UUID | None:
    """Enforce UoM quantity precision, and settle the price's currency.

    A price restated by this edit is in the organization's currency; one the
    edit leaves alone keeps the currency it was stored in, which the
    organization may have left since. Naming a third currency is refused.

    Returns the matched template's unit when this update moves the record's
    unit, so the caller can record a confirmed choice; else ``None``.
    """
    await _refuse_unit_removal(db, item, update_data)
    await _refuse_unit_swap_under_stock(db, item, update_data)

    template_uom_id: UUID | None = None
    new_uom_id = update_data.get('uom_id')
    if new_uom_id is not None and new_uom_id != item.uom_id:
        # As on create (AGENTS.md §4), a unit other than the template's has to
        # be confirmed. The stock guard above answers first, so a record
        # holding stock does not get here.
        template_uom_id = await _matched_template_uom_id_async(db, item)
        await refuse_unconfirmed_unit_difference_async(
            db,
            template_uom_id=template_uom_id,
            chosen_uom_id=new_uom_id,
            product_name=item.name,
            confirmed=confirmed,
        )

    effective_uom_id = update_data.get('uom_id') or item.uom_id
    # The quantity on the record counts too, or a unit that forbids fractions
    # could be set under a fractional one in a separate call. The request's
    # own is measured as named, before the schema rounds it to three places.
    effective_quantity = (
        quantity_as_named
        if 'quantity' in update_data and update_data['quantity'] is not None
        else item.quantity
    )
    # The number a record already holds, in its own unit, states nothing new:
    # a partly used package stays editable, and an exported sheet is accepted
    # back.
    states_quantity = (
        effective_uom_id != item.uom_id or effective_quantity != item.quantity
    ) and not measured_quantity
    if states_quantity and effective_uom_id and effective_quantity is not None:
        from app.services.items._open_package import is_open
        from app.services.uom_service import validate_quantity_precision_async

        await validate_quantity_precision_async(
            db,
            effective_uom_id,
            Decimal(str(effective_quantity)),
            allow_open_remainder=is_open(item),
        )

    # An edit that leaves the price alone says nothing about its currency. A
    # price typed again is in the currency the form shows, the organization's,
    # so the record moves to it.
    new_currency = update_data.get('currency')
    currency_named = 'currency' in update_data
    price_restated = (
        'purchase_price' in update_data
        and update_data['purchase_price'] != item.purchase_price
    )
    # A named null clears the column; no currency is inferred from it.
    if currency_named and new_currency is None:
        return template_uom_id
    if new_currency is None and not price_restated:
        return template_uom_id

    org_currency = await db.scalar(
        select(Organization.currency).where(Organization.id == user.organization_id)
    )
    if not org_currency:
        return template_uom_id
    if not currency_named:
        update_data['currency'] = org_currency
        return template_uom_id
    if new_currency != org_currency and new_currency != item.currency:
        raise ServiceRejectionError(
            'item_currency_mismatch',
            item_currency=new_currency,
            organization_currency=org_currency,
        )

    return template_uom_id


# The pair this module's journal keys come from: `_capture_old_values` builds
# its `before` from the update payload, so every key is a field the schema and
# the model share. backend/scripts/export_audit_snapshot_keys.py reads this
# declaration; another writer of the same shape declares its own pair.
AUDIT_PAYLOAD_SCHEMA = ('ItemUpdate', 'Item')


def _capture_old_values(item: Item, update_data: dict[str, Any]) -> dict[str, Any]:
    """Snapshot pre-update attribute values for history/audit."""
    return {k: getattr(item, k) for k in update_data.keys() if hasattr(item, k)}


async def _restate_the_batch_date_async(
    db: AsyncSession,
    item: Item,
    expiry_date: date | None,
    user: UserContextDTO,
) -> None:
    """Carry a record's changed expiry date to the batch it holds.

    The batch's date is authoritative: FEFO orders by it, and the record's
    column is a copy. ``set_lot_expiry_async`` moves the batch's other records
    still holding the old date and journals the choice.

    A record with a date of its own keeps it and leaves the batch untouched:
    an opened package, even while it still holds the batch's date, or a record
    whose date already differs from the batch's. An unchanged date restates
    nothing, so a form that sends it again cannot move a batch.
    """
    if item.lot_id is None or expiry_date == item.expiry_date:
        return
    lot = await get_lot_async(db, item.organization_id, item.lot_id)
    if lot is None or lot.expiry_date == expiry_date:
        return
    if is_marked_open(item.meta_data):
        return
    if item.expiry_date != lot.expiry_date:
        return
    await set_lot_expiry_async(
        db,
        item.organization_id,
        item.lot_id,
        expiry_date,
        user_id=user.id,
    )


def _apply_field_updates(item: Item, update_data: dict[str, Any]) -> None:
    """Set updated fields on the item (min_quantity is handled separately)."""
    _sentinel = object()
    min_quantity_value = update_data.pop('min_quantity', _sentinel)
    min_quantity_present = min_quantity_value is not _sentinel

    for field, value in update_data.items():
        if hasattr(item, field):
            setattr(item, field, value)

    if min_quantity_present:
        update_data['min_quantity'] = min_quantity_value


async def _handle_quantity_change(
    db: AsyncSession,
    item: Item,
    update_data: dict[str, Any],
    old_values: dict[str, Any],
    user: UserContextDTO,
) -> None:
    """Apply quantity changes through the stock-quant sync path."""
    if 'quantity' in old_values and 'quantity' in update_data:
        old_qty = old_values.get('quantity')
        new_qty = update_data['quantity']
        if old_qty != new_qty:
            await apply_quantity_change_async(
                db,
                item,
                new_qty,
                old_quantity=old_qty,
                user_id=user.id,
                internal=True,
                move_reference_type=StockMoveReferenceType.CORRECTION,
            )


#: Fields that describe the *product*, not this row of stock. They travel on
#: the item payload but are written to its template.
_AUDITED_TEMPLATE_FIELDS = (
    'min_quantity',
    'weight_value',
    'weight_uom_id',
    'removal_strategy',
    'sku',
    *SHELF_LIFE_FIELDS,
)


def _coerce_template_value(field: str, value: Any) -> Any:
    if value is None:
        return None
    if field == 'min_quantity':
        # A DOUBLE PRECISION column: the float is what it keeps.
        return float(value)
    if field == 'weight_value':
        # NUMERIC(14, 6): the journal records the digits the column holds.
        return quantise(Decimal(str(value)), 6)
    return value


async def _sync_template_fields(
    db: AsyncSession, item: Item, update_data: dict[str, Any], user: UserContextDTO
) -> dict[str, tuple[Any, Any]]:
    """Write product-level fields to the item's org-owned template.

    A record with no template gets one when there is something to record on it.
    The keys leave ``update_data`` here, so the fields that moved are returned
    for the audit log.
    """
    present = {k: update_data[k] for k in _AUDITED_TEMPLATE_FIELDS if k in update_data}
    if not present:
        return {}
    for field in present:
        del update_data[field]

    values = {k: _coerce_template_value(k, v) for k, v in present.items()}
    if item.template_id is None:
        if all(v is None for v in values.values()):
            return {}
        # Adopted, not minted here: minting would make a twin of a card of the
        # same name and leave the record's stock outside the register. The
        # adoption gives a minted card the record's unit (pieces when it has
        # none) and posts the holding.
        await adopt_card_with_opening_async(
            db, item, holding=item.quantity or Decimal('0'), user_id=user.id
        )

    # Only a template of this org is written: a shared one (organization_id IS
    # NULL) would change for every org.
    result = await db.scalars(
        select(ProductTemplate).where(
            ProductTemplate.id == item.template_id,
            ProductTemplate.organization_id == user.organization_id,
        ),
    )
    template = cast('ProductTemplate | None', result.first())
    if template is None and item.template_id:
        # A strategy, weight or shelf life the shared card does not already
        # read is refused, not dropped behind an "Updated"; the rest is left.
        shared = await db.get(ProductTemplate, item.template_id)
        if shared is not None:
            if 'removal_strategy' in values:
                refuse_a_shared_strategy_change(
                    shared.removal_strategy, values['removal_strategy']
                )
            if 'weight_value' in values or 'weight_uom_id' in values:
                refuse_a_shared_weight_change(
                    shared,
                    values.get('weight_value', shared.weight_value),
                    values.get('weight_uom_id'),
                )
            refuse_a_shared_shelf_life_change(
                shared, {k: v for k, v in values.items() if k in SHELF_LIFE_FIELDS}
            )
    changed: dict[str, tuple[Any, Any]] = {}
    if template:
        if (
            values.get('sku')
            and values['sku'] != template.sku
            and user.organization_id is not None
        ):
            await refuse_sku_in_use_async(
                db, user.organization_id, values['sku'], except_template_id=template.id
            )
        for field, value in values.items():
            before = getattr(template, field, None)
            if audit_key(before) != audit_key(value):
                changed[field] = (audit_value(before), audit_value(value))
            setattr(template, field, value)
        db.add(template)
    return changed


async def _sync_extra_barcodes_async(
    db: AsyncSession, item: Item, update_data: dict[str, object], user: UserContextDTO
) -> dict[str, tuple[list[str], list[str]]]:
    """Write the further barcodes the payload names to the record's product.

    The list is the whole of them: an empty one, or null, clears them. Runs
    after the main code is placed, which the list leaves out.
    """
    if 'extra_barcodes' not in update_data:
        return {}
    codes = cast('list[str] | None', update_data.pop('extra_barcodes')) or []
    if user.organization_id is None or (item.template_id is None and not codes):
        return {}
    if item.template_id is None:
        await adopt_card_with_opening_async(
            db, item, holding=item.quantity or Decimal('0'), user_id=user.id
        )
    template = await db.get(ProductTemplate, item.template_id)
    if template is None:
        return {}
    return await set_extra_barcodes_async(db, user.organization_id, template, codes)


async def stamp_card_change_async(
    db: AsyncSession,
    item: Item,
    card_changes: dict[str, tuple[Any, Any]],
    *,
    version_read: int | None,
) -> None:
    """Move the version of every record that shows a card a change has written.

    The edit form of each of the card's records posts the card's fields, so a
    copy made before the change would write the old values back. Their version,
    which a form names in ``If-Match``, therefore moves with the card. Nothing
    is stamped when nothing on the card moved.

    *item* is the record the change arrived through. It is stamped once: not
    again when the edit has written its row since *version_read*. A newly
    created record passes ``version_read=None``, as no copy of it is old.

    The other live records keep their ``updated_at``, which the low-stock list
    and the forgotten-product alert read as their own last write. The session's
    copies follow by the same step (``evaluate``) instead of being read back,
    so a copy somebody else has written since it was loaded still fails its
    next write as stale.
    """
    if not card_changes:
        return
    if version_read is not None and item.version == version_read:
        item.updated_at = datetime.now(UTC)
    await db.execute(
        update(Item)
        .where(
            Item.organization_id == item.organization_id,
            Item.template_id == item.template_id,
            Item.is_deleted.is_(False),
            Item.id != item.id,
        )
        .values(version=Item.version + 1, updated_at=Item.updated_at)
        .execution_options(synchronize_session='evaluate')
    )


def _changed_fields(
    old_values: dict[str, Any], update_data: dict[str, Any]
) -> dict[str, tuple[Any, Any]]:
    """The fields whose value actually moved, as ``field: (before, after)``.

    The form posts its whole state, so the payload is not the change. A key the
    item does not carry never reaches the record and is left out.
    """
    changed: dict[str, tuple[Any, Any]] = {}
    for field, new_value in update_data.items():
        if field not in old_values:
            continue
        if audit_key(old_values[field]) != audit_key(new_value):
            changed[field] = (
                audit_value(old_values[field]),
                audit_value(new_value),
            )
    return changed


#: The item's columns that point at another record, the table behind each, and
#: the attribute a reader knows that record by: the journal names it beside
#: the id.
_REFERENCE_MODELS: dict[str, tuple[Any, str]] = {
    'storage_location_id': (StorageLocation, 'name'),
    'category_id': (Category, 'name'),
    'template_id': (ProductTemplate, 'name'),
    # A purge row outlives the record it was written for.
    'organization_id': (Organization, 'name'),
    # A unit is read by its symbol (`kg`); no screen shows its `name`.
    'uom_id': (Uom, 'symbol'),
    'weight_uom_id': (Uom, 'symbol'),
}

#: The references whose name the app translates from a code, and the column of
#: that code. A seeded category is stored as `Dairy` and shown as `Nabiał`, so
#: the journal carries the code beside the name.
_REFERENCE_CODES: dict[str, str] = {'category_id': 'code'}


async def _reference_names(db: AsyncSession, values: dict[str, Any]) -> dict[str, Any]:
    """The name of every reference in *values*, read in this transaction.

    Stored in the snapshot rather than looked up when the journal is read,
    because the record may be renamed later. A row this update validated is
    already in the session, so naming it costs no query.
    """
    names: dict[str, Any] = {}
    for field, value in values.items():
        entry = _REFERENCE_MODELS.get(field)
        if entry is None or value is None:
            continue
        model, attribute = entry
        record = await db.get(model, value)
        if record is None:
            continue
        base = field.removesuffix('_id')
        names[f'{base}_name'] = getattr(record, attribute, None)
        code_field = _REFERENCE_CODES.get(field)
        code = getattr(record, code_field, None) if code_field else None
        if code:
            names[f'{base}_code'] = code
    return names


async def _price_terms(
    db: AsyncSession,
    item: Item,
    changed: Mapping[str, tuple[object, object]],
    old_values: Mapping[str, object],
) -> tuple[dict[str, object], dict[str, object]]:
    """The currency and unit each side of a price change is stated in.

    A price is per the record's own unit, and neither the unit nor the currency
    has to move with it. Both are empty when the price did not change.
    """
    if 'purchase_price' not in changed:
        return {}, {}
    before: dict[str, object] = {'currency': old_values.get('currency', item.currency)}
    after: dict[str, object] = {'currency': item.currency}
    old_uom_id = old_values.get(
        'uom_id', changed['uom_id'][0] if 'uom_id' in changed else item.uom_id
    )
    for side, uom_id in ((before, old_uom_id), (after, item.uom_id)):
        unit = await db.get(Uom, uom_id) if uom_id else None
        if unit is not None:
            side['price_unit'] = unit.symbol
    return before, after


async def _log_and_emit(
    db: AsyncSession,
    item: Item,
    update_data: dict[str, Any],
    old_values: dict[str, Any],
    template_changes: dict[str, tuple[Any, Any]],
    user: UserContextDTO,
    context: ModuleContext,
    *,
    bulk: bool = False,
) -> None:
    """Persist, record history/audit, emit the update event, run after hooks."""
    await db.flush()
    changed = _changed_fields(old_values, update_data) | template_changes
    # The records this entry points at are named beside their ids. A template
    # field has left ``update_data`` by now, so its id is read from
    # ``changed``.
    before = {field: before for field, (before, _) in changed.items()} | (
        await _reference_names(
            db, {f: old_values.get(f, changed[f][0]) for f in changed}
        )
    )
    after = {field: after for field, (_, after) in changed.items()} | (
        await _reference_names(
            db, {f: update_data.get(f, changed[f][1]) for f in changed}
        )
    )
    price_before, price_after = await _price_terms(db, item, changed, old_values)
    before |= price_before
    after |= price_after
    # An update that changed nothing is written neither to the history nor to
    # the journal.
    if changed:
        await log_history_async(
            db,
            item,
            ItemAction.UPDATED,
            {
                'old': {**old_values, **before},
                'new': {**update_data, **after},
            },
            user_id=user.id,
        )
        await log_action_async(
            db,
            organization_id=item.organization_id,
            user_id=user.id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.ITEM,
            target_id=item.id,
            snapshot={
                # The journal's Target column reads this.
                'name': item.name,
                'before': before,
                'after': after,
                'fields': list(changed),
            },
            meta_data={'bulk': True} if bulk else None,
        )
    await _announce_update_async(
        db,
        item,
        update_data,
        user,
        context,
        previous_quantity=old_values.get('quantity', item.quantity),
    )


async def _announce_update_async(
    db: AsyncSession,
    item: Item,
    update_data: dict[str, Any],
    user: UserContextDTO,
    context: ModuleContext,
    *,
    previous_quantity: Decimal | None,
) -> None:
    """Announce an edit to every listener and run the after hooks.

    The event rides the caller's transaction through the outbox, so a rollback
    withdraws it. The after hooks run on the flushed row, before the commit.
    """
    await event_bus.emit_transactional(
        db,
        SystemEvent.ITEM_UPDATED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(user.organization_id),
                'item': item,
                'changes': update_data,
                'user_id': str(user.id),
                **stock_figures(previous_quantity, item.quantity),
            }
        ),
    )
    # A changed ``uom_id`` does not reload the ``uom`` loaded with the record,
    # and the response names the unit.
    await db.refresh(item, ['category', 'template', 'uom'])
    await load_weight_unit(db, item)
    await interceptor_pipeline.run_after_item_update(item.id, update_data, context)


async def update_quantity(
    db: AsyncSession,
    item: Item,
    quantity_update: ItemQuantityUpdate,
    user_id: UUID | None = None,
    source_document_id: UUID | None = None,
    history_changes: dict[str, Any] | None = None,
    sync_valuation: bool = True,
    post_the_change: bool = True,
    lot_id: UUID | None = None,
    move_reference_type: str = 'item',
    move_reference_id: UUID | None = None,
    file_when_emptied: bool = False,
) -> Item:
    """Set a record's quantity, with its movement, history and journal entry.

    A number set here is a correction of the record, not a purchase, so the
    receipt layer a raise posts is marked internal and the spending reports
    leave it out. The exception is a caller whose *history_changes* declares
    the raise a purchase (:func:`declares_a_purchase`).

    *file_when_emptied* is for a door that takes stock out of the record (a
    pick, a draw, a run's reversal): a record it leaves with nothing is filed
    under the Consumed place. A count or an edit leaves the record where it
    stands. Stock given back to a record in the Consumed place returns it to
    its shelf.
    """
    from app.core.period_guard import check_period_not_closed
    from app.services.analytics._common import declares_a_purchase, org_today_async

    # The period lock is decided on the organization's day, not the server's.
    if item.organization_id is not None:
        await check_period_not_closed(
            db,
            item.organization_id,
            await org_today_async(db, item.organization_id),
        )

    changes = {'quantity': float(quantity_update.quantity)}

    context = build_module_context(db, item.organization_id, None)
    await interceptor_pipeline.run_before_item_update(item.id, changes, context)

    if lot_id is not None and item.lot_id is None:
        # A caller that names the batch counted the goods, so a record that
        # names none learns its batch. One that names another keeps it, and
        # the named batch takes only the change.
        item.lot_id = lot_id

    if quantity_update.quantity > 0 and (item.quantity or Decimal('0')) <= 0:
        # Before the posting: the movement lands on the shelf the stock is on.
        await bring_back_from_consumed_async(db, item)
    if quantity_update.quantity > (item.quantity or Decimal('0')):
        await refuse_a_raise_in_virtual_place_async(db, item)

    old_quantity = await apply_quantity_change_async(
        db,
        item,
        quantity_update.quantity,
        sync_valuation=sync_valuation,
        post_the_change=post_the_change,
        lot_id=lot_id,
        move_reference_type=move_reference_type,
        move_reference_id=move_reference_id,
        user_id=user_id,
        # The goods were already the organization's, unless the caller says it
        # bought them.
        internal=not declares_a_purchase(history_changes),
        move_note=(history_changes or {}).get('reason_text'),
    )
    if file_when_emptied and item.quantity <= 0 and (old_quantity or Decimal('0')) > 0:
        await file_under_consumed_async(db, item, user_id)
    if current_batch(db) is None:
        # Inside a posting the records are written with the next statement
        # that reads them, or with the end of the posting, as one set.
        await db.flush()
    await log_history_async(
        db,
        item,
        ItemAction.QUANTITY_CHANGED,
        {
            # Strings of the exact Decimals: a float would lose precision.
            'old': str(old_quantity) if old_quantity is not None else '0',
            'new': str(item.quantity),
            **(history_changes or {}),
        },
        user_id=user_id,
        source_document_id=source_document_id,
    )
    # The organization journal gets the caller's reason and source too, so a
    # stock take's correction reads apart from a manual edit.
    audit_extras = dict(history_changes or {})
    audit_reason = audit_extras.pop('reason', None)
    if source_document_id is not None:
        audit_extras['source_document_id'] = str(source_document_id)
    await log_action_async(
        db,
        organization_id=item.organization_id,
        user_id=user_id,
        action=AuditAction.QUANTITY_CHANGE,
        target_type=AuditTargetType.ITEM,
        target_id=item.id,
        snapshot={
            'name': item.name,
            'before': {
                'quantity': (str(old_quantity) if old_quantity is not None else '0')
            },
            'after': {'quantity': str(item.quantity)},
            **quantity_unit_of(item),
        },
        reason=audit_reason,
        meta_data=audit_extras or None,
    )
    await event_bus.emit_transactional(
        db,
        SystemEvent.ITEM_UPDATED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(item.organization_id),
                'item': item,
                'changes': {'quantity': float(item.quantity)},
                'user_id': str(user_id) if user_id else None,
                **stock_figures(old_quantity, item.quantity),
            }
        ),
    )
    await settle_category(db, item)
    await interceptor_pipeline.run_after_item_update(item.id, changes, context)
    return item


async def add_to_quantity(
    db: AsyncSession,
    item: Item,
    quantity_add: ItemQuantityAdd,
    user_id: UUID | None = None,
    source_document_id: UUID | None = None,
) -> Item:
    """Raise a record's quantity by a step, measured from the number under lock.

    A step and not a figure, or two people adding one to the same five would
    both write six. The record is locked and read again first.

    Only the HTTP door ``PATCH /items/{id}/add`` calls this; ``core_api.items``
    has no counterpart. A module makes the same change in one transaction:
    ``core_api.stock.lock_async`` for the record's group,
    ``core_api.items.get_for_update_async`` to read the number under the lock,
    ``update_quantity_async`` to write the figure.
    """
    if (item.quantity or Decimal('0')) <= 0:
        await bring_back_from_consumed_async(db, item)
        await db.flush()
    await lock_record_stock_async(db, item)
    return await update_quantity(
        db,
        item,
        ItemQuantityUpdate(quantity=item.quantity + quantity_add.quantity),
        user_id=user_id,
        source_document_id=source_document_id,
    )
