"""Internal helpers shared by the shopping list sub-modules."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import acquire_advisory_lock, get_org_owned_or_404_async
from app.core.exceptions import NotFoundException
from app.i18n import Language

from .models import ShoppingList, ShoppingListHistory, ShoppingListItem


async def get_shopping_list_or_404(
    db: AsyncSession, list_id: UUID, organization_id: UUID, lang: Language | None
) -> ShoppingList:
    return await get_org_owned_or_404_async(
        db, ShoppingList, list_id, organization_id, lang=lang
    )


async def lock_list_lines(db: AsyncSession, list_id: UUID) -> None:
    """Held to the commit by a write that first reads the list's lines.

    The one behind it then reads what this one left, so the same request sent
    twice adds or orders the lines once.
    """
    await acquire_advisory_lock(db, f'shopping_list:lines:{list_id}')


async def get_shopping_list_item_or_404(
    db: AsyncSession,
    list_id: UUID,
    item_id: UUID,
    organization_id: UUID,
    lang: Language | None,
) -> ShoppingListItem:
    result = await db.execute(
        select(ShoppingListItem)
        .join(ShoppingList)
        .where(
            ShoppingListItem.id == item_id,
            ShoppingListItem.shopping_list_id == list_id,
            ShoppingList.organization_id == organization_id,
        )
    )
    item = result.scalars().first()
    if not item:
        raise NotFoundException('shopping_list_item', lang)
    return item


def record_purchases(db: AsyncSession, shopping_list: ShoppingList) -> None:
    """Copy every purchased line of *shopping_list* to ``shopping_list_history``.

    Once the lines are deleted, the history is the only record of what was bought, when,
    by whom and for how much. The caller flushes.
    """
    for item in shopping_list.items:
        if item.is_purchased:
            db.add(
                ShoppingListHistory(
                    organization_id=shopping_list.organization_id,
                    original_list_id=shopping_list.id,
                    original_list_name=shopping_list.name,
                    item_name=item.name,
                    quantity=item.quantity,
                    estimated_price=item.estimated_price,
                    purchased_at=item.purchased_at,
                    purchased_by=item.purchased_by,
                )
            )
