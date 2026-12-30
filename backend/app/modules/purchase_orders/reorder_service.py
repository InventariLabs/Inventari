# architecture: allow_direct_db_access
# reason: eager-load ProductTemplate.uom for the response schema; CoreAPI has no relationship-loading API.
# module_writes: ReorderRule (module-local table)
"""Reorder rule service — CRUD + replenishment queries.

All functions are async and use ``db.flush()`` only (no commit) for
writes — the caller commits.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import ProductMerge
from app.models.product_template import ProductTemplate
from app.modules.purchase_orders._references import ensure_references_visible
from app.modules.purchase_orders._service_settings import UNSET, _Unset
from app.modules.purchase_orders.models import (
    PurchaseOrder,
    PurchaseOrderLine,
    ReorderRule,
)


class ReorderRuleAlreadyExistsError(Exception):
    """A rule already covers this ``(org, product, location)``.

    The router maps it to 409, so no raw ``IntegrityError`` reaches it.
    """


async def create_async(
    db: AsyncSession,
    *,
    organization_id: UUID,
    product_template_id: UUID,
    storage_location_id: UUID,
    min_quantity: Decimal = Decimal('0'),
    max_quantity: Decimal,
    safety_stock: Decimal = Decimal('0'),
    preferred_partner_id: UUID | None = None,
    notes: str | None = None,
) -> ReorderRule:
    """Create a new reorder rule.

    Raises ``ReorderRuleAlreadyExistsError`` when the product already has one at
    the location; the DB constraint is the source of truth.
    """
    if max_quantity < min_quantity:
        raise ServiceRejectionError(
            'reorder_max_below_min',
            max_quantity=max_quantity,
            min_quantity=min_quantity,
        )
    if safety_stock < 0:
        raise ServiceRejectionError(
            'reorder_safety_stock_negative', safety_stock=safety_stock
        )
    if min_quantity < 0:
        raise ServiceRejectionError(
            'reorder_min_quantity_negative', min_quantity=min_quantity
        )

    await ensure_references_visible(
        db,
        organization_id,
        partner_id=preferred_partner_id,
        template_id=product_template_id,
        location_id=storage_location_id,
    )

    rule = ReorderRule(
        organization_id=organization_id,
        product_template_id=product_template_id,
        storage_location_id=storage_location_id,
        min_quantity=min_quantity,
        max_quantity=max_quantity,
        safety_stock=safety_stock,
        preferred_partner_id=preferred_partner_id,
        notes=notes,
    )
    try:
        # A savepoint takes back only the refused INSERT: the caller's earlier
        # writes stay, and the session stays usable for what it does next.
        async with db.begin_nested():
            db.add(rule)
            await db.flush()
    except IntegrityError as e:
        raise ReorderRuleAlreadyExistsError(
            f'A reorder rule already exists for organization '
            f'{organization_id}, product {product_template_id}, '
            f'location {storage_location_id}.'
        ) from e
    await db.refresh(rule)
    loaded = await _load_rule_with_uom(db, rule.id, rule.organization_id)
    assert loaded is not None
    return loaded


async def _load_rule_with_uom(
    db: AsyncSession, rule_id: UUID, organization_id: UUID
) -> ReorderRule | None:
    """Re-read a rule with its unit eagerly loaded, within its organization."""
    stmt = (
        select(ReorderRule)
        .options(
            selectinload(ReorderRule.product_template).selectinload(ProductTemplate.uom)
        )
        .where(
            ReorderRule.id == rule_id,
            ReorderRule.organization_id == organization_id,
        )
    )
    result: ReorderRule | None = await db.scalar(stmt)
    return result


async def get_async(
    db: AsyncSession,
    organization_id: UUID,
    rule_id: UUID,
) -> ReorderRule | None:
    return await _load_rule_with_uom(db, rule_id, organization_id)


async def list_for_org_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    product_template_id: UUID | None = None,
    storage_location_id: UUID | None = None,
) -> list[ReorderRule]:
    stmt = (
        select(ReorderRule)
        .options(
            selectinload(ReorderRule.product_template).selectinload(ProductTemplate.uom)
        )
        .where(ReorderRule.organization_id == organization_id)
    )
    if product_template_id is not None:
        stmt = stmt.where(ReorderRule.product_template_id == product_template_id)
    if storage_location_id is not None:
        stmt = stmt.where(ReorderRule.storage_location_id == storage_location_id)
    stmt = stmt.order_by(
        ReorderRule.product_template_id,
        ReorderRule.storage_location_id,
        ReorderRule.id,
    )
    return list((await db.scalars(stmt)).all())


async def update_async(
    db: AsyncSession,
    *,
    organization_id: UUID,
    rule_id: UUID,
    min_quantity: Decimal | None = None,
    max_quantity: Decimal | None = None,
    safety_stock: Decimal | None = None,
    preferred_partner_id: UUID | None | _Unset = UNSET,
    notes: str | None | _Unset = UNSET,
) -> ReorderRule | None:
    """Patch a rule.

    For the nullable ``preferred_partner_id`` and ``notes``: UNSET (key not
    named) leaves the column, ``None`` clears it, a value sets it. For the NOT
    NULL thresholds ``None`` leaves them.
    """
    rule = await get_async(db, organization_id, rule_id)
    if rule is None:
        return None

    # Judged before they are assigned: the reference check below runs a query,
    # which flushes the rule, and the table's own constraint would answer first.
    new_min = rule.min_quantity if min_quantity is None else min_quantity
    new_max = rule.max_quantity if max_quantity is None else max_quantity
    new_safety = rule.safety_stock if safety_stock is None else safety_stock
    if new_max < new_min:
        raise ServiceRejectionError(
            'reorder_max_below_min', max_quantity=new_max, min_quantity=new_min
        )
    if new_safety < 0:
        raise ServiceRejectionError(
            'reorder_safety_stock_negative', safety_stock=new_safety
        )

    rule.min_quantity = new_min
    rule.max_quantity = new_max
    rule.safety_stock = new_safety
    if not isinstance(preferred_partner_id, _Unset):
        await ensure_references_visible(
            db, organization_id, partner_id=preferred_partner_id
        )
        rule.preferred_partner_id = preferred_partner_id
    if not isinstance(notes, _Unset):
        rule.notes = notes

    await db.flush()
    await db.refresh(rule)
    loaded = await _load_rule_with_uom(db, rule.id, rule.organization_id)
    if loaded is None:
        return None
    return loaded


async def delete_async(
    db: AsyncSession,
    organization_id: UUID,
    rule_id: UUID,
) -> bool:
    rule = await get_async(db, organization_id, rule_id)
    if rule is None:
        return False
    await db.delete(rule)
    await db.flush()
    return True


async def keep_one_rule_per_shelf_async(db: AsyncSession, merge: ProductMerge) -> None:
    """Point order lines at the kept product's rule where both have one on a shelf.

    The merged product's rule on that shelf goes with the product; a line it
    ordered still tells which rule asked for the goods.
    """
    kept = aliased(ReorderRule)
    pairs = await db.execute(
        select(ReorderRule.id, kept.id)
        .join(
            kept,
            (kept.organization_id == ReorderRule.organization_id)
            & (kept.storage_location_id == ReorderRule.storage_location_id)
            & (kept.product_template_id == merge.kept_id),
        )
        .where(
            ReorderRule.organization_id == merge.organization_id,
            ReorderRule.product_template_id == merge.merged_id,
        )
    )
    for merged_rule_id, kept_rule_id in pairs.all():
        await db.execute(
            update(PurchaseOrderLine)
            .where(
                PurchaseOrderLine.source_reorder_rule_id == merged_rule_id,
                PurchaseOrderLine.purchase_order_id.in_(
                    select(PurchaseOrder.id).where(
                        PurchaseOrder.organization_id == merge.organization_id
                    )
                ),
            )
            .values(source_reorder_rule_id=kept_rule_id)
        )
