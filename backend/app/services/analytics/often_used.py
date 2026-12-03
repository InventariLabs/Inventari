"""The products a household or a store keeps using up and holds none of now."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.dialects.postgresql import aggregate_order_by
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import OftenUsedProductDTO
from app.models import Item, ItemHistory
from app.models.item_history import CONSUMPTION_ACTIONS

from ._common import org_window_start_async
from .outflows import left_as


async def list_often_used_async(
    db: AsyncSession, organization_id: UUID, days: int, min_uses: int
) -> list[OftenUsedProductDTO]:
    """Products used at least *min_uses* times in the last *days* days that no
    record holds any more, most used first.

    A product is its template, or its name where a record has none, so a thing
    bought as a new record every time adds up. What was thrown away is not a
    use.
    """
    since = await org_window_start_async(db, organization_id, days)
    unnamed = case((Item.template_id.is_(None), Item.name))
    uses = func.count(ItemHistory.id)
    used = await db.execute(
        select(
            Item.template_id,
            unnamed.label('name'),
            uses.label('uses'),
            func.array_agg(
                aggregate_order_by(Item.id, ItemHistory.created_at.desc())
            ).label('item_ids'),
        )
        .select_from(ItemHistory)
        .join(Item, ItemHistory.item_id == Item.id)
        .where(
            Item.organization_id == organization_id,
            left_as(CONSUMPTION_ACTIONS),
            ItemHistory.created_at >= since,
        )
        .group_by(Item.template_id, unnamed)
        .having(uses >= min_uses)
        .order_by(uses.desc(), Item.template_id, unnamed)
    )

    products = []
    for template_id, name, count, item_ids in used.all():
        same_product = (
            Item.template_id == template_id
            if template_id is not None
            else Item.name == name
        )
        in_stock = await db.scalar(
            select(Item.id)
            .where(
                Item.organization_id == organization_id,
                same_product,
                Item.is_deleted.is_(False),
                Item.quantity > 0,
            )
            .limit(1)
        )
        if in_stock is not None:
            continue
        # The record used last speaks for the product.
        latest = await db.get_one(Item, item_ids[0])
        template = latest.template
        uom = (template.uom if template else None) or latest.uom
        products.append(
            OftenUsedProductDTO(
                template_id=template_id,
                name=template.name if template else latest.name,
                uses=count,
                category_id=latest.category_id,
                uom_id=uom.id if uom else None,
                unit=uom.symbol if uom else None,
            )
        )
    return products
