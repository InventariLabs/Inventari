"""Assets with no stock left: whether one is, and what took it.

``Item.quantity`` is the one number that says whether a unit exists. An asset
with none left is gone, whatever its equipment status says, and it is back as
soon as stock is. Nothing is stored for it; what took it is read from the
record's own history.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemHistoryDTO
from app.core.public_api import core_api

from ._schemas_equipment import EquipmentDeparture, GoneHow

#: The history rows a quantity leaves a record by. The newest of them is the
#: one that emptied it.
_QUANTITY_ACTIONS = ('QUANTITY_CHANGED', 'USED', 'DISPOSED')

_BY_DOCUMENT: dict[str, GoneHow] = {
    'OUT': 'ISSUED',
    'SCRAP': 'SCRAPPED',
    'INTERNAL_OUT': 'CONSUMED',
}
_BY_REASON: dict[str, GoneHow] = {
    'stock_take_adjustment': 'MISSING',
    'production_run': 'CONSUMED',
}


def is_gone(quantity: Decimal | None) -> bool:
    """Whether an asset with this quantity has no stock left."""
    return quantity is not None and quantity <= 0


def _departure_of(entry: ItemHistoryDTO | None) -> EquipmentDeparture:
    changes = (entry.changes if entry is not None else None) or {}
    how: GoneHow = 'NO_STOCK'
    number = None
    if entry is not None and entry.action == 'USED':
        how = 'CONSUMED'
    elif entry is not None and entry.action == 'DISPOSED':
        how = 'DISPOSED'
    elif Decimal(str(changes.get('new', 0))) <= 0:
        document = str(changes.get('document_type') or '')
        if document in _BY_DOCUMENT:
            how = _BY_DOCUMENT[document]
            number = changes.get('document_number')
        else:
            how = _BY_REASON.get(str(changes.get('reason') or ''), 'NO_STOCK')
    return EquipmentDeparture(
        how=how,
        document_number=number,
        at=entry.created_at if entry is not None else None,
    )


async def departure_async(
    db: AsyncSession, org_id: UUID, item_id: UUID
) -> EquipmentDeparture:
    """What took the last of a record that has no stock left."""
    entries = await core_api.item_history.list_for_item_async(
        db, item_id, org_id, limit=1, actions=_QUANTITY_ACTIONS
    )
    return _departure_of(entries[0] if entries else None)
