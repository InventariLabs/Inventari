"""Write operations on ProductTemplate: create, update, delete, clone."""

from __future__ import annotations

import uuid
from typing import Any, cast
from uuid import UUID

from sqlalchemy import exists, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.db_utils import ensure_org_visible_ids_async
from app.core.exceptions import (
    ConflictRejectionError,
    EntityNotFoundError,
    ServiceRejectionError,
)
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMove
from app.models.uom import Uom
from app.services.audit_service import audit_key, audit_value, log_action_async
from app.services.product_barcodes import another_product_carries_async
from app.services.sku_service import SkuService

#: The fields the journal records: those whose change alters what a record written
#: against the template means.
_AUDITED = (
    'name',
    'brand',
    'barcode',
    'sku',
    'description',
    'uom_id',
    'weight_value',
    'weight_uom_id',
    'volume_value',
    'volume_uom_id',
    'min_quantity',
    'removal_strategy',
    'shelf_life_days',
    'opened_shelf_life_days',
    'frozen_shelf_life_days',
    'meta_data',
)


#: The audited fields that hold a unit, each named for the journal's reader.
_UNIT_FIELDS = ('uom_id', 'weight_uom_id', 'volume_uom_id')


def _template_snapshot(tpl: ProductTemplate) -> dict[str, Any]:
    return {field: audit_value(getattr(tpl, field, None)) for field in _AUDITED}


async def _uom_word_async(db: AsyncSession, uom_id: UUID | None) -> str | None:
    """The unit's symbol (``kg``, as screens and labels print it), or None."""
    if uom_id is None:
        return None
    uom = await db.get(Uom, uom_id)
    return uom.symbol if uom is not None else None


async def _journal_record_async(
    db: AsyncSession, tpl: ProductTemplate
) -> dict[str, Any]:
    """The snapshot with units named beside their ids (``uom_name``).

    A bare id says nothing to a journal reader and entries are immutable, so names
    are stored at write time; the reader prints them on the id's line.
    """
    snapshot = _template_snapshot(tpl)
    snapshot.update(
        await _uom_words_async(db, {f: getattr(tpl, f) for f in _UNIT_FIELDS})
    )
    return snapshot


async def _uom_words_async(
    db: AsyncSession, unit_ids: dict[str, UUID | None]
) -> dict[str, str]:
    """``weight_uom_name`` beside ``weight_uom_id``, for every unit given."""
    words = {}
    for field, uom_id in unit_ids.items():
        word = await _uom_word_async(db, uom_id)
        if word is not None:
            words[f'{field.removesuffix("_id")}_name'] = word
    return words


async def _log_template_async(
    db: AsyncSession,
    tpl: ProductTemplate,
    *,
    org_id: UUID,
    user_id: UUID | None,
    action: AuditAction,
    snapshot: dict[str, Any] | None = None,
    meta_data: dict[str, Any] | None = None,
) -> None:
    """Record a write to a product template.

    Journalled here rather than in the calling modules, so a write through any of
    them (equipment models are templates) is recorded.
    """
    await log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=action,
        target_type=AuditTargetType.PRODUCT_TEMPLATE,
        target_id=tpl.id,
        snapshot=snapshot
        if snapshot is not None
        else await _journal_record_async(db, tpl),
        meta_data=meta_data,
    )


#: How a SKU the catalogue drew for a product nobody gave one begins, in an
#: organization that numbers none of its own.
PLACEHOLDER_SKU_PREFIX = 'STM-'


async def _generate_sku_async(
    db: AsyncSession, org_id: UUID, prefix: str = PLACEHOLDER_SKU_PREFIX
) -> str:
    """The org's next SKU, or *prefix* plus a random code if it numbers none."""
    sku = await SkuService.generate_next_async(db, org_id)
    if sku:
        return sku
    return f'{prefix}{str(uuid.uuid4())[:8].upper()}'


async def _flush_new_template_async(
    db: AsyncSession, tpl: ProductTemplate, barcode: str | None
) -> None:
    """Write a new template, answering a lost race for its code as a refusal.

    Two requests can both find a barcode or SKU free; the second hits the unique
    constraint. The savepoint keeps the transaction usable and the answer is a
    ConflictRejectionError, not a 500. A further barcode of another product is
    refused here too, where no constraint would.
    """
    if (
        barcode
        and tpl.organization_id is not None
        and await another_product_carries_async(db, tpl.organization_id, barcode)
    ):
        raise ConflictRejectionError('barcode_already_exists', barcode=barcode)
    try:
        async with db.begin_nested():
            db.add(tpl)
            await db.flush()
    except IntegrityError as exc:
        if barcode and 'uq_templates_org_barcode' in str(exc.orig):
            raise ConflictRejectionError(
                'barcode_already_exists', barcode=barcode
            ) from exc
        if tpl.sku and 'uq_templates_org_sku' in str(exc.orig):
            raise ConflictRejectionError('sku_in_use', sku=tpl.sku) from exc
        raise


async def create_stub_template_async(
    db: AsyncSession,
    org_id: UUID,
    name: str,
    barcode: str | None = None,
    user_id: UUID | None = None,
    *,
    sku: str | None = None,
    uom_id: UUID | None = None,
) -> ProductTemplate:
    """Async: create a minimal stub ProductTemplate for quick entry.

    A caller that already holds the product's own code or unit passes them:
    the stub keeps the code instead of drawing the next generated one, and is
    kept in that unit instead of pieces.
    """
    sku = sku or await _generate_sku_async(db, org_id)

    # A stub gets "pieces" too: the unit guard and the stock screen read the unit.
    from app.services.items._create import _default_piece_uom_id_async

    resolved_uom_id = uom_id or await _default_piece_uom_id_async(db, org_id)

    meta_data: dict[str, Any] = {'is_stub': True}

    tpl = ProductTemplate(
        organization_id=org_id,
        name=name,
        barcode=barcode,
        sku=sku,
        meta_data=meta_data,
        uom_id=resolved_uom_id,
    )
    await _flush_new_template_async(db, tpl, barcode)
    await _log_template_async(
        db,
        tpl,
        org_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        snapshot={**(await _journal_record_async(db, tpl)), 'stub': True},
    )
    return tpl


async def clone_template(
    db: AsyncSession,
    original_id: UUID,
    new_name: str,
    new_barcode: str | None,
    organization_id: UUID,
    user_id: UUID | None = None,
) -> object:
    """Clone a product template with a new name and optional barcode."""
    original = await db.get(ProductTemplate, original_id)
    if not original:
        raise EntityNotFoundError('product_template')

    if (
        original.organization_id != organization_id
        and original.organization_id is not None
    ):
        raise EntityNotFoundError('product_template')

    new_sku = await _generate_sku_async(db, organization_id)

    cloned = ProductTemplate(
        # The caller's org: copying a global template's None org would put clones
        # into the global catalogue.
        organization_id=organization_id,
        name=new_name,
        brand=original.brand,
        barcode=new_barcode,
        sku=new_sku,
        uom_id=original.uom_id,
        weight_value=original.weight_value,
        weight_uom_id=original.weight_uom_id,
        volume_value=original.volume_value,
        volume_uom_id=original.volume_uom_id,
        image_url=original.image_url,
        description=original.description,
        min_quantity=original.min_quantity,
        shelf_life_days=original.shelf_life_days,
        opened_shelf_life_days=original.opened_shelf_life_days,
        frozen_shelf_life_days=original.frozen_shelf_life_days,
        meta_data=original.meta_data,
    )
    await _flush_new_template_async(db, cloned, new_barcode)
    await db.refresh(cloned)
    await _log_template_async(
        db,
        cloned,
        org_id=organization_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        snapshot={
            **(await _journal_record_async(db, cloned)),
            'copied_from': original.name,
        },
    )
    return cloned


async def create_product_template_async(
    db: AsyncSession,
    org_id: UUID,
    name: str,
    brand: str | None = None,
    barcode: str | None = None,
    sku: str | None = None,
    description: str | None = None,
    image_url: str | None = None,
    meta_data: dict[str, Any] | None = None,
    uom_id: UUID | None = None,
    weight_value: float | None = None,
    weight_uom_id: UUID | None = None,
    volume_value: float | None = None,
    volume_uom_id: UUID | None = None,
    min_quantity: float | None = None,
    user_id: UUID | None = None,
    *,
    shelf_life_days: int | None = None,
    opened_shelf_life_days: int | None = None,
    frozen_shelf_life_days: int | None = None,
) -> object:
    await ensure_org_visible_ids_async(
        db,
        org_id,
        (u for u in (uom_id, weight_uom_id, volume_uom_id) if u is not None),
        id_column=Uom.id,
        owner_column=Uom.organization_id,
        not_found=lambda _: EntityNotFoundError('uom'),
    )

    if not sku:
        sku = await _generate_sku_async(db, org_id)

    if uom_id is None:
        # Without a unit the BoM convertibility guard goes silent and the stock
        # screen blanks. An explicitly chosen unit wins over pieces.
        from app.services.items._create import _default_piece_uom_id_async

        uom_id = await _default_piece_uom_id_async(db, org_id)

    tpl = ProductTemplate(
        organization_id=org_id,
        name=name,
        brand=brand,
        barcode=barcode,
        sku=sku,
        description=description,
        image_url=image_url,
        meta_data=meta_data,
        uom_id=uom_id,
        weight_value=weight_value,
        weight_uom_id=weight_uom_id,
        volume_value=volume_value,
        volume_uom_id=volume_uom_id,
        min_quantity=min_quantity,
        shelf_life_days=shelf_life_days,
        opened_shelf_life_days=opened_shelf_life_days,
        frozen_shelf_life_days=frozen_shelf_life_days,
    )
    await _flush_new_template_async(db, tpl, barcode)
    await db.refresh(tpl)
    await _log_template_async(
        db, tpl, org_id=org_id, user_id=user_id, action=AuditAction.CREATE
    )
    return tpl


async def update_product_template_async(
    db: AsyncSession,
    template_id: UUID,
    org_id: UUID,
    name: str | None = None,
    brand: str | None = None,
    barcode: str | None = None,
    description: str | None = None,
    image_url: str | None = None,
    meta_data: dict[str, Any] | None = None,
    user_id: UUID | None = None,
) -> object:
    tpl = await db.get(ProductTemplate, template_id)
    if not tpl:
        raise ServiceRejectionError('product_template_not_found')
    if tpl.organization_id != org_id and tpl.organization_id is not None:
        raise ServiceRejectionError('template_other_organization')

    before = {field: getattr(tpl, field, None) for field in _AUDITED}

    if name is not None:
        tpl.name = name
    if brand is not None:
        tpl.brand = brand
    if barcode is not None:
        if await another_product_carries_async(db, org_id, barcode, tpl.id):
            raise ConflictRejectionError('barcode_already_exists', barcode=barcode)
        tpl.barcode = barcode
    if description is not None:
        tpl.description = description
    if image_url is not None:
        tpl.image_url = image_url
    if meta_data is not None:
        tpl.meta_data = meta_data

    await _flush_and_log_changes_async(db, tpl, before, org_id=org_id, user_id=user_id)
    return tpl


async def _change_sides_async(
    db: AsyncSession, tpl: ProductTemplate, before: dict[str, object]
) -> dict[str, dict[str, object]]:
    """What moved from *before*, as the journal's two sides; empty when nothing did."""
    after = {field: getattr(tpl, field, None) for field in _AUDITED}
    moved = [f for f in _AUDITED if audit_key(before[f]) != audit_key(after[f])]
    if not moved:
        return {}
    sides: dict[str, dict[str, object]] = {}
    for side, values in (('before', before), ('after', after)):
        sides[side] = {f: audit_value(values[f]) for f in moved}
        sides[side].update(
            await _uom_words_async(
                db,
                {f: cast('UUID | None', values[f]) for f in moved if f in _UNIT_FIELDS},
            )
        )
    return sides


async def _flush_and_log_changes_async(
    db: AsyncSession,
    tpl: ProductTemplate,
    before: dict[str, Any],
    *,
    org_id: UUID,
    user_id: UUID | None,
) -> None:
    """Flush an edit of *tpl* and journal what it moved from *before*."""
    await db.flush()
    await db.refresh(tpl)
    # A save that changed nothing is not journalled: the form posts its whole state.
    sides = await _change_sides_async(db, tpl, before)
    if not sides:
        return
    await _log_template_async(
        db,
        tpl,
        org_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        snapshot={'name': tpl.name, **sides},
    )


async def template_has_records_async(
    db: AsyncSession, org_id: UUID, template_id: UUID
) -> bool:
    """Whether the organization ever put this product anywhere.

    A record counts whatever became of it (used up, archived, deleted), and so
    does a movement: both state quantities in the product's unit.
    """
    return bool(
        await db.scalar(
            select(
                or_(
                    exists().where(
                        Item.organization_id == org_id,
                        Item.template_id == template_id,
                    ),
                    exists().where(
                        StockMove.organization_id == org_id,
                        StockMove.product_template_id == template_id,
                    ),
                )
            )
        )
    )


async def template_has_used_up_records_async(
    db: AsyncSession, org_id: UUID, template_id: UUID
) -> bool:
    """Whether the products list has an empty record of this product to show.

    Used-up records leave the default view, so a screen pointing to them must name
    the view that shows them: live records with nothing left, wherever they sit.
    """
    return bool(
        await db.scalar(
            select(
                exists().where(
                    Item.organization_id == org_id,
                    Item.template_id == template_id,
                    Item.is_deleted.is_(False),
                    Item.quantity <= 0,
                )
            )
        )
    )


async def edit_definition_async(
    db: AsyncSession,
    org_id: UUID,
    template: ProductTemplate,
    changes: dict[str, Any],
    *,
    user_id: UUID | None,
) -> ProductTemplate:
    """Change a product that so far exists only as a definition.

    *changes* holds the fields to write; one given as ``None`` is cleared. A
    product with records is edited on them instead, which keeps its records'
    own names and quantities in step with it.
    """
    if template.organization_id != org_id:
        raise ServiceRejectionError('shared_product_edit')
    if await template_has_records_async(db, org_id, template.id):
        raise ServiceRejectionError('product_with_records')

    from app.services.items._create import _ensure_uom_async

    for field in _UNIT_FIELDS:
        if changes.get(field) is not None:
            await _ensure_uom_async(db, changes[field], org_id)

    before = {field: getattr(template, field, None) for field in _AUDITED}
    for field, value in changes.items():
        setattr(template, field, value)
    await _flush_and_log_changes_async(
        db, template, before, org_id=org_id, user_id=user_id
    )
    return template


async def delete_product_template_async(
    db: AsyncSession,
    template_id: UUID,
    org_id: UUID,
    user_id: UUID | None = None,
) -> None:
    tpl = await db.get(ProductTemplate, template_id)
    if not tpl:
        raise ServiceRejectionError('product_template_not_found')
    if tpl.organization_id != org_id and tpl.organization_id is not None:
        raise ServiceRejectionError('template_other_organization')

    # Refuse with a reason rather than fail on the items.template_id key (a 500).
    items_count = await db.scalar(
        select(func.count(Item.id)).where(
            Item.template_id == tpl.id,
            Item.is_deleted.is_(False),
        )
    )
    if items_count:
        raise ServiceRejectionError(
            'template_in_use_by_items', plural=items_count, count=items_count
        )

    # Before the row goes, while there is still a definition to describe.
    await _log_template_async(
        db, tpl, org_id=org_id, user_id=user_id, action=AuditAction.HARD_DELETE
    )
    await db.delete(tpl)
    await db.flush()
