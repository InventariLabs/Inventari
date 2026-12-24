"""Say which freshly written shopping lines another open list already carries.

A recipe's "add what is missing" and a meal plan's "generate shopping list" each write
their own list, so the same flour can land on two. Merging would change a list
somebody may be shopping from, so the answer names the overlap instead.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from app.modules.shopping_lists.shopping_lists_api import shopping_lists_api

from ._shopping_rule import GoodsKey, goods_key
from .schemas import ListedElsewhere

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping
    from uuid import UUID

    from sqlalchemy.ext.asyncio import AsyncSession

    from app.core.contracts import ShoppingListItemCreateDTO, UomDTO


async def lines_listed_elsewhere(
    db: AsyncSession,
    org_id: UUID,
    written: Iterable[ShoppingListItemCreateDTO],
    *,
    list_id: UUID,
    uoms_by_id: Mapping[UUID, UomDTO],
) -> list[ListedElsewhere]:
    """The *written* lines that a list other than *list_id* still has to buy.

    Lines match on name and on what the unit measures (``goods_key``), so 1 kg of
    flour meets 300 g of it. A line ticked off elsewhere is no overlap.
    """
    wanted = {
        goods_key(line.name, line.uom_id, uoms_by_id): line.name for line in written
    }
    if not wanted:
        return []
    overlaps: list[ListedElsewhere] = []
    seen: set[tuple[GoodsKey, UUID]] = set()
    for other, item in await shopping_lists_api.open_lines_async(
        db, org_id, exclude_list_id=list_id
    ):
        key = goods_key(item.name, item.uom_id, uoms_by_id)
        if key not in wanted or (key, other.id) in seen:
            continue
        seen.add((key, other.id))
        overlaps.append(
            ListedElsewhere(name=wanted[key], list_id=other.id, list_name=other.name)
        )
    return overlaps
