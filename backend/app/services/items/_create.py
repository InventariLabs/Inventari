from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any, NoReturn, cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.context import build_module_context
from app.core.contracts import StockMoveReferenceType, UserContextDTO
from app.core.db_utils import hit_constraint
from app.core.events import SystemEvent, TenantEventPayload, event_bus
from app.core.exceptions import (
    ConflictRejectionError,
    EntityNotFoundError,
    ServiceRejectionError,
)
from app.core.interceptors import interceptor_pipeline
from app.core.money import quantise
from app.models.audit_log import AuditAction, AuditTargetType
from app.models.category import Category
from app.models.item import Item
from app.models.item_history import ItemAction
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.schemas._common import keyed_by_column
from app.schemas.item import ItemCreate, _take_unit_confirmation
from app.services._stock_lot_ops import get_or_create_lot_async
from app.services.analytics._common import org_today_async
from app.services.audit_service import log_action_async, quantity_unit_of

from ._loaded import read_back_a_new_record, settle_category
from ._module_owner import resolve_module_owner
from ._product_code import place_product_code_async
from ._quota import check_item_quota_async
from ._stock_quant import apply_quantity_change_async, stock_figures
from ._template import resolve_template_for_create_async
from ._unit_choice import (
    keep_in_card_unit_async,
    log_unit_chosen_over_template_async,
    refuse_unconfirmed_unit_difference_async,
)
from ._update import stamp_card_change_async
from .history import log_history_async


async def _ensure_storage_async(
    db: AsyncSession,
    item_in: ItemCreate,
    org_id: UUID,
) -> StorageLocation:
    storage = await _fetch_own_storage_or_404_async(db, item_in.location_id, org_id)
    # An archived location is off every picker, so a product stored there
    # would show its location as "Unknown" and could not be moved back.
    if (storage.settings or {}).get('archived') is True:
        raise ServiceRejectionError('storage_archived')
    return storage


async def _fetch_own_storage_or_404_async(
    db: AsyncSession,
    storage_location_id: UUID,
    org_id: UUID,
) -> StorageLocation:
    """The location, or 404 when it is missing or another organization's."""
    storage = await db.scalar(
        select(StorageLocation).where(
            StorageLocation.id == storage_location_id,
            StorageLocation.organization_id == org_id,
        )
    )
    if storage is None:
        raise EntityNotFoundError('storage')
    return storage


async def _ensure_storage_location_async(
    db: AsyncSession,
    storage_location_id: UUID | None,
    org_id: UUID,
) -> None:
    """Refuse a ``storage_location_id`` owned by another organization.

    The item list and the detail are scoped by location, so a foreign shelf
    would hand the record and its stock to another organization. 404 rather
    than 403, which would confirm the row exists.
    """
    if storage_location_id is None:
        return

    await _fetch_own_storage_or_404_async(db, storage_location_id, org_id)


async def _ensure_category_async(
    db: AsyncSession,
    category_id: UUID | None,
    org_id: UUID,
) -> Category | None:
    """Refuse a ``category_id`` owned by another organization.

    The item response serialises the whole category, so an unchecked id would
    leak another organization's configuration. Global categories have no
    organization, so the rule is "mine or global" and
    ``get_org_owned_or_404_async`` is too strict. 404 rather than 403, which
    would confirm the row exists.

    Kept apart from :func:`_validate_metadata_against_category_async`, which
    checks only custom fields. Returns the row, so a caller can record its
    name.
    """
    if category_id is None:
        return None

    category = await db.get(Category, category_id)
    if category is None or category.organization_id not in (None, org_id):
        raise EntityNotFoundError('category')
    return category


async def _ensure_uom_async(
    db: AsyncSession,
    uom_id: UUID,
    org_id: UUID,
) -> None:
    """Refuse a ``uom_id`` owned by another organization.

    The item response embeds the unit and conversions run on its factor.
    System units have no organization, so the rule is "mine or global", as for
    categories. 404 rather than 403, which would confirm the row exists.
    """
    uom = await db.get(Uom, uom_id)
    if uom is None or uom.organization_id not in (None, org_id):
        raise EntityNotFoundError('uom')


async def _validate_metadata_against_category_async(
    db: AsyncSession,
    item_data: dict[str, Any],
) -> None:
    """Validate ``item_data['meta_data']`` against the category's fields.

    Checks the value shapes (money, multi-select, select) and that a field the
    category marks required is filled, since the import and the API have no
    form to insist on it. Does nothing when the item has no category.

    Raises :class:`FieldValueError` (a ``ValueError``), which the API router
    maps to HTTP 400.
    """
    from app.models.category import Category
    from app.services.fields.validation import (
        refuse_missing_required_fields,
        validate_item_metadata_fields,
    )

    category_id = item_data.get('category_id')
    if not category_id:
        return

    category = await db.get(Category, category_id)
    if category is None:
        return
    refuse_missing_required_fields(
        item_data.get('meta_data'), category.field_definitions
    )
    validate_item_metadata_fields(
        item_data.get('meta_data'), category.field_definitions
    )


async def _ensure_serial_unique_async(
    db: AsyncSession,
    org_id: UUID,
    serial: str,
    exclude_item_id: UUID | None = None,
) -> None:
    """Refuse a serial number another live item in the org holds.

    The serial is stripped before the check, and the error reports the
    stripped value.
    """
    sn = serial.strip()
    if not sn:
        return
    stmt = select(Item).where(
        Item.organization_id == org_id,
        Item.serial_number == sn,
        Item.is_deleted.is_(False),
    )
    if exclude_item_id is not None:
        stmt = stmt.where(Item.id != exclude_item_id)
    duplicate = await db.scalar(stmt)
    if duplicate:
        raise ConflictRejectionError('serial_number_exists', serial_number=sn)


async def _ensure_barcode_unique_async(
    db: AsyncSession,
    org_id: UUID,
    barcode: str,
    exclude_item_id: UUID | None = None,
) -> None:
    """Refuse a barcode another live item in the org holds.

    Two concurrent creates can both pass this check; the unique index then
    lets one through, and :func:`_insert_the_record_async` answers the other
    with the same refusal.
    """
    stmt = select(Item).where(
        Item.organization_id == org_id,
        Item.barcode == barcode,
        Item.is_deleted.is_(False),
    )
    if exclude_item_id is not None:
        stmt = stmt.where(Item.id != exclude_item_id)
    duplicate = await db.scalar(stmt)
    if duplicate:
        refuse_taken_barcode(barcode)


def refuse_taken_barcode(barcode: str) -> NoReturn:
    """Refuse a taken code with one sentence, whichever carrier has it."""
    raise ConflictRejectionError('barcode_in_use', barcode=barcode)


async def _validate_quantity_precision_async(
    db: AsyncSession,
    item_data: dict[str, Any],
) -> None:
    """Refuse a quantity the record's unit cannot hold.

    Callers settle the unit on ``item_data`` first, so the check measures the
    unit the row will land with. A quantity with no unit is not checked.
    """
    uom_id = item_data.get('uom_id')
    quantity = item_data.get('quantity')
    if not (uom_id and quantity is not None):
        return
    from app.services.uom_service import validate_quantity_precision_async

    await validate_quantity_precision_async(db, uom_id, Decimal(str(quantity)))


async def _default_piece_uom_id_async(
    db: AsyncSession,
    org_id: UUID,
) -> UUID:
    """The unit a product gets when nobody chose one: pieces.

    The organization's own 'pcs' row wins over the system one, so a renamed
    piece is kept. An installation with no piece row is refused: a record or
    template without a unit would show "—" and slip past the BoM
    convertibility guard. The caller's way out is to name a ``uom_id``.
    """
    from app.services.uom_service import get_uom_by_symbol_async

    uom = await get_uom_by_symbol_async(db, 'pcs', org_id)
    if uom is None:
        raise ServiceRejectionError('piece_unit_missing_from_catalogue')
    return uom.id


async def _resolve_record_unit_async(
    db: AsyncSession,
    org_id: UUID,
    item_data: dict[str, Any],
    template: ProductTemplate,
) -> None:
    """Fill a unit the caller left unset: the template's, else pieces.

    The BoM convertibility guard reads the template's unit, so a record must
    not differ from it by default.
    """
    if item_data.get('uom_id'):
        await _ensure_uom_async(db, item_data['uom_id'], org_id)
        return
    if template.uom_id is not None:
        item_data['uom_id'] = template.uom_id
    else:
        item_data['uom_id'] = await _default_piece_uom_id_async(db, org_id)


async def _settle_unit_choice_async(
    db: AsyncSession,
    item_data: dict[str, Any],
    template: ProductTemplate,
    matched_template_uom_id: UUID | None,
    *,
    confirmed: bool,
) -> tuple[UUID | None, Decimal | None]:
    """Refuse an unconfirmed unit difference; restate a confirmed one.

    A confirmed difference is kept in the matched card's unit, because the
    movement, the cost layer and the records' view carry the number without a
    unit. Returns the unit and the quantity as entered, for the history row.
    """
    chosen_uom_id = item_data.get('uom_id')
    entered_quantity = item_data.get('quantity')
    await refuse_unconfirmed_unit_difference_async(
        db,
        template_uom_id=matched_template_uom_id,
        chosen_uom_id=chosen_uom_id,
        product_name=item_data.get('name'),
        confirmed=confirmed,
    )
    if matched_template_uom_id is not None:
        await keep_in_card_unit_async(
            db, item_data, template, product_name=item_data.get('name')
        )
    return chosen_uom_id, entered_quantity


async def _create_stock_entry_async(
    db: AsyncSession,
    item: Item,
    user_id: UUID | None = None,
    move_reference_type: str = StockMoveReferenceType.ITEM,
) -> None:
    await apply_quantity_change_async(
        db,
        item,
        item.quantity,
        old_quantity=Decimal('0'),
        unit_cost=item.purchase_price,
        user_id=user_id,
        move_reference_type=move_reference_type,
    )


async def _log_item_created_async(
    db: AsyncSession,
    item: Item,
    user: UserContextDTO,
    source_document_id: UUID | None,
    history_changes: dict[str, Any] | None,
    action: ItemAction = ItemAction.CREATED,
) -> None:
    payload = {
        'created': True,
        # Not ``quantity``: the stock-move backfill reads that key as a
        # movement still to be posted, and this one is posted with the record.
        'initial_quantity': str(quantise(item.quantity or Decimal('0'), 3)),
        **(history_changes or {}),
    }
    await log_history_async(
        db,
        item,
        action,
        payload,
        user_id=user.id,
        source_document_id=source_document_id,
    )


async def _resolve_org_currency_async(
    db: AsyncSession,
    org_id: UUID,
) -> str | None:
    return cast(
        str | None,
        await db.scalar(select(Organization.currency).where(Organization.id == org_id)),
    )


async def _insert_the_record_async(db: AsyncSession, item: Item) -> None:
    """Write a new record, answering a lost race for its code as a refusal.

    Two creates can both find one new barcode or serial number free, and the
    second then hits the organization's unique index. The savepoint keeps the
    surrounding transaction usable, so an import goes on to its next row. A
    record with neither code cannot lose this race.
    """
    if not (item.barcode or item.serial_number):
        db.add(item)
        await db.flush()
        return
    # Read before the savepoint: its rollback expires what was written inside.
    barcode = item.barcode
    serial = (item.serial_number or '').strip()
    try:
        async with db.begin_nested():
            # Added inside, so the rollback also takes a losing row out of the
            # session.
            db.add(item)
            await db.flush()
    except IntegrityError as exc:
        if barcode and hit_constraint(exc, 'uq_items_org_barcode_active'):
            refuse_taken_barcode(barcode)
        if serial and hit_constraint(exc, 'uq_items_org_serial'):
            raise ConflictRejectionError(
                'serial_number_exists', serial_number=serial
            ) from exc
        raise


async def _lock_record_group_async(db: AsyncSession, org_id: UUID, item: Item) -> None:
    """Lock the group a new record joins before the record is written.

    The record's foreign key names its group's anchor, and the lock creates
    the anchor for a product the shelf has never held. A record without a card
    joins no group.
    """
    if item.template_id is None:
        return
    from app.services._stock_quant_ops import lock_stock_async

    await lock_stock_async(
        db, org_id, keys=[(item.template_id, item.storage_location_id)]
    )


async def _named_lot_id_async(
    db: AsyncSession,
    org_id: UUID,
    template: ProductTemplate,
    lot_name: str,
    expiry_date: date | None,
) -> UUID:
    """The product's batch of this name, opened with the record's date if new."""
    lot = await get_or_create_lot_async(
        db, org_id, template.id, lot_name, expiry_date=expiry_date
    )
    return lot.id


async def create_item_async(
    db: AsyncSession,
    item_in: ItemCreate,
    user: UserContextDTO,
    source_document_id: UUID | None = None,
    history_changes: dict[str, Any] | None = None,
    post_the_change: bool = True,
    unit_confirmed_over_template: bool = False,
    history_action: ItemAction = ItemAction.CREATED,
    label_code: str | None = None,
    lot_id: UUID | None = None,
    lot_name: str | None = None,
    owner_id: UUID | None = None,
    move_reference_type: str = StockMoveReferenceType.ITEM,
    currency_carried_from_record: bool = False,
) -> Item:
    """Create one record, with its unit settled and its stock posted.

    ``unit_confirmed_over_template`` is the confirmation ``ItemCreate``
    carries, for a caller such as an importer whose sheet named the unit.
    Without it a unit that differs from the matched template's is refused.

    ``currency_carried_from_record`` says the price and currency are read off
    an existing record (a split remainder, an opened package, a count's twin
    on another shelf), so a currency the organization has since left is kept.
    Without it another currency than the organization's is refused.

    ``history_action`` names the record's birth in its history
    (``CREATED_VIA_SCAN``). ``label_code`` is stamped before the journal entry
    and the ``ITEM_CREATED`` event, because both serialise the row when they
    are written.

    ``lot_id`` and ``owner_id`` name the batch and owner of the stock.
    ``lot_name`` names the batch when this call may mint the product, so its
    batch cannot exist yet; it is opened with the record's date.
    ``move_reference_type`` is the source the register names for the stock.
    """
    if user.organization_id is None:
        raise ServiceRejectionError('user_has_no_organization')
    org_id = user.organization_id

    await check_item_quota_async(org_id, db)

    storage = await _ensure_storage_async(db, item_in, org_id)
    category = await _ensure_category_async(db, item_in.category_id, org_id)
    for unit_id in (item_in.uom_id, item_in.weight_uom_id, item_in.volume_uom_id):
        if unit_id is not None:
            await _ensure_uom_async(db, unit_id, org_id)
    if item_in.serial_number:
        await _ensure_serial_unique_async(db, org_id, item_in.serial_number)
    item_data = keyed_by_column(item_in.model_dump(exclude_unset=True))
    if 'metadata' in item_data:
        item_data['meta_data'] = item_data.pop('metadata')
    # The organization's own day, not the column's default, which is the
    # server's UTC day. None means "not said" here, because the core DTO sends
    # the field on every call and the column is NOT NULL.
    if item_data.get('added_date') is None:
        item_data['added_date'] = await org_today_async(db, org_id)

    # Route legacy top-level date fields (freeze_date) into meta_data namespaces.
    from app.services.items._date_meta import fold_legacy_dates_into_meta

    fold_legacy_dates_into_meta(item_data)

    await _validate_metadata_against_category_async(db, item_data)

    template, template_created, card_changes = await resolve_template_for_create_async(
        db, item_in, item_data, org_id
    )

    card_changes |= await place_product_code_async(
        db,
        org_id,
        item_data,
        template,
        card_named=item_in.template_id is not None,
    )

    context = build_module_context(db, org_id, user)
    item_data = await interceptor_pipeline.run_before_item_create(item_data, context)

    #: The unit of the template the caller matched, read before the minting
    #: branch below writes the record's unit onto a template it just created.
    matched_template_uom_id = template.uom_id

    # The unit is settled before the quantity is measured, so a default unit
    # is held to the same precision as a named one.
    await _resolve_record_unit_async(db, org_id, item_data, template)
    # Measured as the caller named it: rounded to three places first, 1.1234
    # kg would pass as 1.123 and be written without a word.
    await _validate_quantity_precision_async(
        db, {**item_data, 'quantity': item_in.quantity_as_named}
    )

    # The matched template's unit is the reference (AGENTS.md §4), and landing
    # in another one has to be confirmed. Compared after the hooks, so a unit
    # named by an interceptor or a module is seen too.
    confirmed_unit = _take_unit_confirmation(item_data) or unit_confirmed_over_template
    chosen_uom_id, entered_quantity = await _settle_unit_choice_async(
        db, item_data, template, matched_template_uom_id, confirmed=confirmed_unit
    )

    if template_created and template.uom_id is None:
        # A minted template takes its first record's unit: without one, BoM
        # lines in any unit would slip past the convertibility guard. A
        # matched template keeps what it has.
        template.uom_id = item_data['uom_id']
        db.add(template)

    if lot_name:
        lot_id = await _named_lot_id_async(
            db, org_id, template, lot_name, item_data.get('expiry_date')
        )

    # Set before the posting, so the movement names the record's own batch.
    final_data = {
        k: v for k, v in item_data.items() if k in Item.__table__.columns.keys()
    } | {'lot_id': lot_id, 'owner_id': owner_id}
    item = Item(**final_data)
    item.organization_id = org_id
    item.module_name = resolve_module_owner(item.meta_data)
    if label_code is not None:
        item.label_code = label_code

    org_currency = await _resolve_org_currency_async(db, org_id)
    _ensure_item_currency_sync(
        item,
        org_currency,
        currency_carried_from_record=currency_carried_from_record,
    )

    await _lock_record_group_async(db, org_id, item)
    await _insert_the_record_async(db, item)
    # The create has written the card's fields its payload named, and other
    # records of the card post those fields from their edit forms. Their
    # versions move, so a form opened earlier cannot write old values back.
    # The new record has the new values already.
    await stamp_card_change_async(db, item, card_changes, version_read=None)
    await read_back_a_new_record(
        db, item, storage=storage, category=category, template=template
    )

    if post_the_change:
        await _create_stock_entry_async(db, item, user.id, move_reference_type)

    # The organization journal carries the caller's reason, so a create through
    # a document or an agent reads apart from one typed on the screen. The
    # other extras travel as meta_data.
    audit_extras = dict(history_changes or {})
    audit_reason = audit_extras.pop('reason', None)
    if source_document_id is not None:
        audit_extras['source_document_id'] = str(source_document_id)
    await log_action_async(
        db,
        organization_id=org_id,
        user_id=user.id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.ITEM,
        target_id=item.id,
        # The shelf and the category are named beside their ids, as they were
        # called at the creation.
        snapshot={
            'name': item.name,
            'brand': item.brand,
            'barcode': item.barcode,
            'sku': template.sku,
            'quantity': quantise(item.quantity or Decimal('0'), 3),
            **quantity_unit_of(item),
            **(
                {
                    'purchase_price': item.purchase_price,
                    'currency': item.currency,
                }
                if item.purchase_price is not None
                else {}
            ),
            'storage_location_id': str(item.storage_location_id)
            if item.storage_location_id
            else None,
            'storage_location_name': storage.name,
            'category_id': str(item.category_id) if item.category_id else None,
            'category_name': category.name if category is not None else None,
            # A seeded category is stored under an English name (`Dairy`) and
            # shown by its code's translation (`Nabiał`).
            'category_code': category.code if category is not None else None,
        },
        reason=audit_reason,
        meta_data=audit_extras or None,
    )

    if confirmed_unit:
        await log_unit_chosen_over_template_async(
            db,
            item,
            history_action,
            template_uom_id=matched_template_uom_id,
            chosen_uom_id=chosen_uom_id,
            entered_quantity=entered_quantity,
            user_id=user.id,
        )

    await _log_item_created_async(
        db, item, user, source_document_id, history_changes, history_action
    )

    await event_bus.emit_transactional(
        db,
        SystemEvent.ITEM_CREATED,
        TenantEventPayload.model_validate(
            {
                'organization_id': str(org_id),
                'item': item,
                'user_id': str(user.id),
                **stock_figures(Decimal('0'), item.quantity),
            }
        ),
    )

    await settle_category(db, item)

    await interceptor_pipeline.run_after_item_create(item.id, item_data, context)
    return item


def _ensure_item_currency_sync(
    item: Item,
    org_currency: str | None,
    *,
    currency_carried_from_record: bool = False,
) -> None:
    """Settle a new record's currency against the organization's.

    A price typed into the form is in the organization's current currency, and
    any other is refused. A caller that opens a record from an existing one
    carries that record's price and currency, which the organization may have
    left since, and says so with ``currency_carried_from_record``.
    """
    if item.currency and org_currency:
        if item.currency != org_currency and not currency_carried_from_record:
            raise ServiceRejectionError(
                'item_currency_mismatch',
                item_currency=item.currency,
                organization_currency=org_currency,
            )
        return
    if not item.currency and org_currency:
        item.currency = org_currency
    elif not item.currency:
        raise ServiceRejectionError('organization_currency_missing')
