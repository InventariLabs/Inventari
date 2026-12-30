"""Making two products that are the same goods one product.

Everything that names the merged product is pointed at the kept one: its
records, movements, cost layers, batches, reservations and the modules' rows.
Nothing is posted, so no quantity, cost or date changes, and what each product
held and was worth adds up. The merged product's codes go on scanning, as the
kept one's. ``docs/subsystems/STOCK.md`` states the rule for the ledger.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, select, union, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction
from app.core.db_utils import acquire_advisory_lock
from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.product_merge import ProductMerge, settle_product_merge_async
from app.i18n.service import get_unit_label
from app.models.item import Item
from app.models.item_history import ItemAction
from app.models.product_barcode import ProductBarcode
from app.models.product_template import ProductTemplate
from app.models.stock_anchor import StockAnchor
from app.models.stock_lot import LotStatus, StockLot
from app.models.uom import Uom
from app.services._product_references import (
    drop_repeated_rows_async,
    references_to_async,
    repoint_async,
)
from app.services._product_template_writes import (
    _AUDITED,
    _change_sides_async,
    _journal_record_async,
    _log_template_async,
)
from app.services._stock_quant_ops import lock_stock_async
from app.services.audit_service import audit_value
from app.services.items._product_code import live_record_wearing_async
from app.services.items.history import log_history_async
from app.services.product_barcodes import another_product_carries_async

#: Tables this service moves by itself. The shelf anchors go with the merged
#: product, and the ledger's totals follow its movements by a trigger.
_MOVED_HERE = frozenset(
    {
        'items',
        'product_barcodes',
        'stock_anchors',
        'stock_ledger_totals',
        'stock_lots',
    }
)

#: What the kept product takes from the merged one where it has none of its
#: own; the fields of one group belong together (a weight and its unit).
_FILLED = (
    ('brand',),
    ('description',),
    ('image_key',),
    ('weight_value', 'weight_uom_id'),
    ('volume_value', 'volume_uom_id'),
    ('min_quantity',),
    ('removal_strategy',),
    ('shelf_life_days',),
    ('opened_shelf_life_days',),
    ('frozen_shelf_life_days',),
)


async def merge_products_async(
    db: AsyncSession,
    org_id: UUID,
    kept_id: UUID,
    merged_id: UUID,
    *,
    user_id: UUID | None,
) -> ProductTemplate:
    """Fold the product *merged_id* into *kept_id* and return the kept one.

    Both must be the organization's own and kept in one unit. Where both say
    something that can be said once (a name, a price, a low-stock level), the
    kept product's answer stays.
    """
    if kept_id == merged_id:
        raise ServiceRejectionError('product_merge_same')
    kept, merged = await _lock_both_async(db, org_id, kept_id, merged_id)
    if kept.uom_id != merged.uom_id:
        raise await _units_differ_async(db, kept, merged)
    await settle_product_merge_async(
        db,
        ProductMerge(
            organization_id=org_id,
            kept_id=kept_id,
            merged_id=merged_id,
            merged_name=merged.name,
        ),
    )
    await db.flush()
    before = {field: getattr(kept, field) for field in _AUDITED}
    codes = await _codes_to_keep_async(db, org_id, kept, merged)
    merged_snapshot = await _journal_record_async(db, merged)

    await _join_batches_async(db, org_id, kept_id, merged_id)
    await _move_holds_async(db, org_id, kept_id, merged_id)
    await _move_records_async(db, org_id, kept, merged, user_id=user_id)
    dropped: list[dict[str, object]] = []
    for reference in await references_to_async(db, 'product_templates'):
        if reference.table_name in _MOVED_HERE:
            continue
        dropped += await drop_repeated_rows_async(db, reference, merged_id, kept_id)
        await repoint_async(db, reference, merged_id, kept_id)

    await _log_template_async(
        db,
        merged,
        org_id=org_id,
        user_id=user_id,
        action=AuditAction.HARD_DELETE,
        snapshot={**merged_snapshot, 'merged_into': kept.name},
    )
    _fill_the_gaps(kept, merged)
    # The merged product goes before the kept one takes its codes: a code is
    # one product's. A statement, so that the ORM does not clear the product
    # of the records it still holds loaded.
    await db.execute(
        update(ProductBarcode)
        .where(ProductBarcode.template_id == merged_id)
        .values(template_id=kept_id)
        .execution_options(synchronize_session=False)
    )
    merged_name = merged.name
    db.expunge(merged)
    await db.execute(
        delete(ProductTemplate)
        .where(ProductTemplate.id == merged_id)
        .execution_options(synchronize_session=False)
    )
    if kept.barcode is None and codes:
        kept.barcode = codes.pop(0)
    db.add_all(
        ProductBarcode(organization_id=org_id, template_id=kept_id, barcode=code)
        for code in codes
    )
    await db.flush()
    db.expire_all()
    await db.refresh(kept)
    sides = await _change_sides_async(db, kept, before)
    await _log_template_async(
        db,
        kept,
        org_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        snapshot={'name': kept.name, 'merged_product': merged_name, **sides},
        meta_data={'merged_rows_dropped': audit_value(dropped)} if dropped else None,
    )
    return kept


async def _lock_both_async(
    db: AsyncSession, org_id: UUID, kept_id: UUID, merged_id: UUID
) -> tuple[ProductTemplate, ProductTemplate]:
    """Both products, with their stock and their own rows locked.

    The stock first, as every posting takes it before it reads the product. The
    kept product gets an anchor on each shelf the merged one's records name,
    archived ones too. Once the products are locked no new record, line or
    price can name them, so the shelves are asked for again: one added in
    between is locked then.
    """

    async def lock_shelves() -> None:
        shelves = await db.scalars(
            union(
                select(Item.storage_location_id).where(
                    Item.organization_id == org_id, Item.template_id == merged_id
                ),
                select(StockAnchor.storage_location_id).where(
                    StockAnchor.organization_id == org_id,
                    StockAnchor.product_template_id == merged_id,
                ),
            )
        )
        await lock_stock_async(
            db,
            org_id,
            keys=[
                (kept_id, None),
                (merged_id, None),
                *(
                    (product_id, shelf)
                    for shelf in shelves
                    for product_id in (kept_id, merged_id)
                ),
            ],
        )

    # One merge at a time: a second one would create anchors for a product the
    # first is deleting. Taken before the products are looked for, so that it
    # finds the merged one gone.
    await acquire_advisory_lock(db, f'product_merge:{org_id}')
    # Asked before the stock lock too: an unknown product has no anchor to create.
    await _own_products_async(db, org_id, kept_id, merged_id)
    await lock_shelves()
    found = await _own_products_async(db, org_id, kept_id, merged_id, lock=True)
    await lock_shelves()
    return found


async def _own_products_async(
    db: AsyncSession,
    org_id: UUID,
    kept_id: UUID,
    merged_id: UUID,
    *,
    lock: bool = False,
) -> tuple[ProductTemplate, ProductTemplate]:
    query = (
        select(ProductTemplate)
        .where(ProductTemplate.id.in_([kept_id, merged_id]))
        .order_by(ProductTemplate.id)
        .execution_options(populate_existing=True)
    )
    if lock:
        query = query.with_for_update(of=ProductTemplate)
    found = {
        product.id: product
        for product in await db.scalars(query)
        if product.organization_id in (None, org_id)
    }
    if len(found) < 2:
        raise EntityNotFoundError('product_template')
    if any(product.organization_id is None for product in found.values()):
        raise ServiceRejectionError('shared_product_edit')
    return found[kept_id], found[merged_id]


async def _units_differ_async(
    db: AsyncSession, kept: ProductTemplate, merged: ProductTemplate
) -> ServiceRejectionError:
    async def unit_of(product: ProductTemplate) -> str:
        unit = await db.get(Uom, product.uom_id) if product.uom_id else None
        return get_unit_label(unit.symbol) if unit else '—'

    return ServiceRejectionError(
        'product_merge_units_differ',
        kept=kept.name,
        merged=merged.name,
        kept_unit=await unit_of(kept),
        merged_unit=await unit_of(merged),
    )


async def _codes_to_keep_async(
    db: AsyncSession, org_id: UUID, kept: ProductTemplate, merged: ProductTemplate
) -> list[str]:
    """The merged product's own codes the kept one does not scan by yet.

    Its further barcodes move as rows. Its SKU stays scannable as well, one the
    catalogue drew by itself too: a label printed before the product had a
    barcode carries it.
    """
    own = {kept.barcode, kept.sku, *kept.extra_barcodes, *merged.extra_barcodes}
    codes = [merged.barcode] if merged.barcode else []
    sku = merged.sku
    if (
        sku
        and not await another_product_carries_async(db, org_id, sku, merged.id)
        and await live_record_wearing_async(db, org_id, sku) is None
    ):
        codes.append(sku)
    return [code for code in dict.fromkeys(codes) if code not in own]


def _fill_the_gaps(kept: ProductTemplate, merged: ProductTemplate) -> None:
    """Give *kept* what only *merged* knew about the goods."""
    for group in _FILLED:
        if not getattr(kept, group[0]):
            for field in group:
                setattr(kept, field, getattr(merged, field))
    ours, theirs = kept.meta_data or {}, merged.meta_data or {}
    # A module's figures, which nobody else on the kept product has written.
    # Whether a card is a stub is said of the card, not of the goods.
    added = {
        namespace: value
        for namespace, value in theirs.items()
        if namespace != 'is_stub' and not ours.get(namespace)
    }
    if added:
        kept.meta_data = {**ours, **added}


async def _join_batches_async(
    db: AsyncSession, org_id: UUID, kept_id: UUID, merged_id: UUID
) -> None:
    """Move the merged product's batches; one both products name becomes one.

    Batches of one name are joined when they say the same of the goods. One
    that is held back or has other dates is not the same batch to a recall, so
    the merge is refused and the person settles it first.
    """
    by_name = {
        lot.name: lot
        for lot in await db.scalars(
            select(StockLot).where(
                StockLot.organization_id == org_id,
                StockLot.product_template_id == kept_id,
            )
        )
    }
    shared = (
        await db.scalars(
            select(StockLot).where(
                StockLot.organization_id == org_id,
                StockLot.product_template_id == merged_id,
                StockLot.name.in_(by_name),
            )
        )
    ).all()
    references = await references_to_async(db, 'stock_lots') if shared else []
    for lot in shared:
        twin = by_name[lot.name]
        if not _same_batch(twin, lot):
            raise ServiceRejectionError('product_merge_batch_differs', batch=lot.name)
        twin.production_date = twin.production_date or lot.production_date
        twin.meta_data = {**(lot.meta_data or {}), **(twin.meta_data or {})} or None
        # A pick takes from batches of its one product, so no row already
        # names the twin beside this batch.
        for reference in references:
            await repoint_async(db, reference, lot.id, twin.id)
        db.expunge(lot)
        await db.execute(delete(StockLot).where(StockLot.id == lot.id))
    await db.flush()
    await db.execute(
        update(StockLot)
        .where(StockLot.product_template_id == merged_id)
        .values(product_template_id=kept_id)
        .execution_options(synchronize_session=False)
    )


def _same_batch(one: StockLot, other: StockLot) -> bool:
    produced = {one.production_date, other.production_date} - {None}
    return (
        one.status == other.status == LotStatus.ACTIVE
        and one.expiry_date == other.expiry_date
        and one.use_by_date == other.use_by_date
        and one.is_serial == other.is_serial
        and len(produced) <= 1
    )


async def _move_holds_async(
    db: AsyncSession, org_id: UUID, kept_id: UUID, merged_id: UUID
) -> None:
    """Move what is held or being picked to the kept product's group on each shelf."""
    rows = await db.execute(
        select(
            StockAnchor.storage_location_id,
            StockAnchor.product_template_id,
            StockAnchor.id,
        ).where(
            StockAnchor.organization_id == org_id,
            StockAnchor.product_template_id.in_([kept_id, merged_id]),
        )
    )
    anchors = {(product_id, shelf): anchor for shelf, product_id, anchor in rows}
    references = await references_to_async(db, 'stock_anchors')
    for (product_id, shelf), anchor in anchors.items():
        if product_id != merged_id:
            continue
        for reference in references:
            await repoint_async(db, reference, anchor, anchors[kept_id, shelf])


async def _name_on_records_async(
    db: AsyncSession, org_id: UUID, kept: ProductTemplate
) -> str:
    """The name people read the kept product by.

    A renamed product carries its new name on its records only, so that name is
    taken while they agree on one.
    """
    names = (
        await db.scalars(
            select(Item.name)
            .where(
                Item.organization_id == org_id,
                Item.template_id == kept.id,
                Item.is_deleted.is_(False),
            )
            .distinct()
            .limit(2)
        )
    ).all()
    return names[0] if len(names) == 1 else kept.name


async def _move_records_async(
    db: AsyncSession,
    org_id: UUID,
    kept: ProductTemplate,
    merged: ProductTemplate,
    *,
    user_id: UUID | None,
) -> None:
    """Move the merged product's records, archived ones too, and say so on each.

    A live record takes the kept product's name, or the list would go on
    showing two products. An archived one keeps the name it was archived under.
    """
    name = await _name_on_records_async(db, org_id, kept)
    records = (
        await db.scalars(
            select(Item).where(
                Item.organization_id == org_id, Item.template_id == merged.id
            )
        )
    ).all()
    link = {
        side: {
            'product_template_id': str(product.id),
            'product_template_name': product.name,
        }
        for side, product in (('old', merged), ('new', kept))
    }
    for record in records:
        old: dict[str, Any] = dict(link['old'])
        new: dict[str, Any] = dict(link['new'])
        wanted = {'name': name, 'brand': kept.brand or record.brand}
        if not record.is_deleted:
            for field, value in wanted.items():
                if getattr(record, field) != value:
                    old[field], new[field] = getattr(record, field), value
        await log_history_async(
            db, record, ItemAction.UPDATED, {'old': old, 'new': new}, user_id=user_id
        )
    await db.execute(
        update(Item)
        .where(
            Item.organization_id == org_id,
            Item.template_id == merged.id,
            Item.is_deleted.is_(False),
        )
        .values(name=name, brand=func.coalesce(kept.brand, Item.brand))
        .execution_options(synchronize_session=False)
    )
    # Every record of either product shows the kept card, so a copy of it made
    # before the merge must not be saved over it.
    await db.execute(
        update(Item)
        .where(
            Item.organization_id == org_id, Item.template_id.in_([kept.id, merged.id])
        )
        .values(
            template_id=kept.id, version=Item.version + 1, updated_at=Item.updated_at
        )
        .execution_options(synchronize_session=False)
    )
