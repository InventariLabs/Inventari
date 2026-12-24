"""Describe an equipment checkout to the approvals queue."""

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from ._schemas_equipment import EquipmentCheckoutTargetSummaryDTO


async def get_target_summaries_by_ids_async(
    db: AsyncSession,
    org_id: UUID,
    target_ids: list[UUID],
) -> dict[UUID, EquipmentCheckoutTargetSummaryDTO]:
    """Equipment summaries for the approvals queue, keyed by item id.

    The item id is the approval target. Unknown items and those of another
    organization are omitted. One lookup per id is acceptable here: the queue
    holds at most one request per asset.
    """
    from app.core.public_api import core_api

    from ._serial import serial_of

    if not target_ids:
        return {}

    summaries: dict[UUID, EquipmentCheckoutTargetSummaryDTO] = {}
    for item_id in target_ids:
        item = await core_api.items.get_async(db, org_id, item_id)
        if item is None:
            continue
        summaries[item_id] = EquipmentCheckoutTargetSummaryDTO(
            id=item.id,
            number=item.name,
            serial_number=serial_of(item),
        )
    return summaries
