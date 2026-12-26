"""The items list read as one row per product.

A product kept as several records (packs of different dates, places) takes one
row: the record that goes first stands for it, and the sums travel beside it.
The narrowing is the caller's, so a filtered list sums what the filter kept.
"""

from __future__ import annotations

from collections.abc import Sequence
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Select, func, select
from sqlalchemy.dialects.postgresql import aggregate_order_by
from sqlalchemy.orm import Session
from sqlalchemy.orm.interfaces import ORMOption

from app.core.db_utils import count_window
from app.models.item import Item
from app.models.uom import Uom
from app.schemas.item import ProductPacks
from app.services.uom_service import STOCK_PLACES


def page_of_products(
    db: Session,
    records: Select[tuple[Item]],
    *,
    loads: Sequence[ORMOption],
    sort_by: str | None,
    sort_order: str,
    limit: int,
    offset: int,
    count_cap: int | None,
) -> tuple[list[Item], int, dict[UUID, ProductPacks]]:
    """One page of the products *records* selects, and how many there are.

    A product is its template; a record without one is a product of its own.
    Records counted in units of different kinds (pieces, kilograms) do not add
    up, so they make a row each. The record that stands for a row is the one
    with stock and the earliest date, the oldest among equals.
    """
    product = func.coalesce(Item.template_id, Item.id)
    factor = func.coalesce(Uom.factor, 1)
    in_base_unit = func.sum(Item.quantity * factor)
    grouped = (
        records.with_only_columns(
            func.array_agg(
                aggregate_order_by(
                    Item.id,
                    (Item.quantity <= 0).asc(),
                    Item.effective_expiry_date.asc().nulls_last(),
                    Item.created_at.asc(),
                    Item.id.asc(),
                )
            ).label('ids'),
            in_base_unit.label('quantity'),
            func.count(func.distinct(Item.storage_location_id)).label('places'),
            maintain_column_froms=True,
        )
        .outerjoin(Uom, Uom.id == Item.uom_id)
        .group_by(product, Uom.category_id)
    )

    window = count_window(offset, limit, count_cap) if count_cap else None
    counted = grouped if window is None else grouped.limit(window + 1)
    total = db.scalar(select(func.count()).select_from(counted.subquery())) or 0

    sort_column: Any = {
        'name': func.min(Item.name),
        'quantity': in_base_unit,
        'expiry_date': func.min(Item.effective_expiry_date),
    }.get(sort_by or 'created_at', func.max(Item.created_at))
    ordering = sort_column.desc() if sort_order == 'desc' else sort_column.asc()
    rows = db.execute(
        grouped.order_by(ordering.nulls_last(), product, Uom.category_id)
        .offset(offset)
        .limit(limit)
    ).all()

    firsts = [row.ids[0] for row in rows]
    found = {
        item.id: item
        for item in db.scalars(
            select(Item).where(Item.id.in_(firsts)).options(*loads)
        ).all()
    }
    items = [found[item_id] for item_id in firsts]
    packs = {
        item.id: ProductPacks(
            ids=row.ids,
            quantity=(
                row.quantity / (item.uom.factor if item.uom else Decimal('1'))
            ).quantize(Decimal(1).scaleb(-STOCK_PLACES)),
            places=row.places,
        )
        for item, row in zip(items, rows, strict=True)
    }
    return items, total, packs
