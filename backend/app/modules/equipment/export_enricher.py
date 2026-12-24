"""The "Assigned To" column of the Core XLSX export.

``module.py`` registers it in :mod:`app.core.export_enrichers`, so Core never
imports this module.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

# Absolute imports on purpose: pytest loads the equipment conftest as
# ``modules.equipment.*`` (no ``app.``) and re-executes this file. A relative
# import would then re-execute models.py under that alias and register every
# SQLAlchemy class twice ("Multiple classes found for path 'AuditResponse'").
from app.i18n.service import get_module_error_message
from app.modules.equipment._holder import holder_of_assignment
from app.modules.equipment.models import EquipmentAssignment


async def get_active_assignments_map_async(
    db: AsyncSession, org_id: UUID
) -> dict[UUID, dict[str, object]]:
    """Holder names of the open assignments, keyed by item id.

    The holder is a person, or the place a deployed asset stands in.
    """
    result = await db.execute(
        select(EquipmentAssignment).where(
            EquipmentAssignment.organization_id == org_id,
            EquipmentAssignment.checked_in_at.is_(None),
        )
    )
    # In the reader's language, like every core header of the sheet.
    column = get_module_error_message('equipment', 'export_assigned_to')
    holders: dict[UUID, dict[str, object]] = {}
    for assignment in result.scalars().all():
        holder = holder_of_assignment(assignment)
        if holder is not None:
            holders[assignment.item_id] = {column: holder.name}
    return holders
