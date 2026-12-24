"""What the recorded inspections say about whether an asset may be used.

An asset is out of use while the latest result of any plan is a failure. This
module reads that from the service log and keeps the asset's status in step.
"""

from collections.abc import Collection
from dataclasses import dataclass
from datetime import date
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.public_api import core_api

from ._assets_service import get_asset_async
from ._unit_identity import audit_identity
from .models import EquipmentAssignment, EquipmentMaintenanceLog
from .status_machine import OUT_OF_USE, resolve_previous_status

PASSED = 'PASSED'
FAILED = 'FAILED'


@dataclass(frozen=True)
class LatestResult:
    result: str
    performed_at: date


async def latest_results_async(
    db: AsyncSession, org_id: UUID, *, item_ids: Collection[UUID] | None = None
) -> dict[tuple[UUID, UUID], LatestResult]:
    """The newest inspection entry of each (plan, asset) pair."""
    log = EquipmentMaintenanceLog
    query = (
        select(log.plan_id, log.item_id, log.inspection_result, log.performed_at)
        .where(
            log.organization_id == org_id,
            log.plan_id.is_not(None),
            log.inspection_result.is_not(None),
        )
        .distinct(log.plan_id, log.item_id)
        .order_by(
            log.plan_id,
            log.item_id,
            log.performed_at.desc(),
            log.created_at.desc(),
            log.id.desc(),
        )
    )
    if item_ids is not None:
        query = query.where(log.item_id.in_(item_ids))
    return {
        (row.plan_id, row.item_id): LatestResult(
            row.inspection_result, row.performed_at
        )
        for row in (await db.execute(query)).all()
    }


async def has_open_failure_async(db: AsyncSession, org_id: UUID, item_id: UUID) -> bool:
    latest = await latest_results_async(db, org_id, item_ids=[item_id])
    return any(entry.result == FAILED for entry in latest.values())


async def sync_use_state_async(
    db: AsyncSession, org_id: UUID, item_id: UUID, user_id: UUID
) -> None:
    """Take the asset out of use, or bring it back, after its entries changed.

    A retired asset stays retired. One brought back returns to its holder when a
    checkout is still open. The caller flushes its entries first and owns the
    transaction.
    """
    item = await get_asset_async(db, org_id, item_id)
    if item is None:
        return
    current = resolve_previous_status(
        (item.meta_data or {}).get('equipment', {}).get('equipment_status')
    )
    if current == 'RETIRED':
        return
    failed = await has_open_failure_async(db, org_id, item_id)
    if failed == (current == OUT_OF_USE):
        return
    new_status = OUT_OF_USE if failed else 'AVAILABLE'
    if not failed:
        held = await db.scalar(
            select(EquipmentAssignment.id).where(
                EquipmentAssignment.organization_id == org_id,
                EquipmentAssignment.item_id == item_id,
                EquipmentAssignment.checked_in_at.is_(None),
            )
        )
        if held is not None:
            new_status = 'DEPLOYED'

    await core_api.items.update_meta_data_async(
        db, org_id, item_id, 'equipment', {'equipment_status': new_status}
    )
    await core_api.item_history.log_async(
        db,
        item_id=item_id,
        organization_id=org_id,
        user_id=user_id,
        action='STATUS_CHANGED',
        changes={'old_status': current, 'new_status': new_status},
    )
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.EQUIPMENT_ASSET,
        target_id=item_id,
        snapshot={
            **audit_identity(item),
            'before': {'equipment_status': current},
            'after': {'equipment_status': new_status},
        },
    )
