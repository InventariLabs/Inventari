"""Assets that are out, for Core's readers of a shelf.

A checkout posts nothing: the record keeps its place and its quantity while a
person has the thing, or while it serves somewhere else. A loan made through
another module is a checkout too.
"""

from __future__ import annotations

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts import ItemDTO
from app.core.db_utils import in_ids
from app.core.module_sdk import AwayGoods

from ._holder import holder_of_assignment
from .models import EquipmentAssignment


async def away_goods_async(
    db: AsyncSession, organization_id: UUID, records: Sequence[ItemDTO]
) -> list[AwayGoods]:
    """The records that are out right now, each with who or where has it.

    An asset checked out to the place its record stands on is not away.
    """
    by_id = {record.id: record for record in records}
    assignments = await db.scalars(
        select(EquipmentAssignment)
        .options(
            selectinload(EquipmentAssignment.assignee_partner),
            selectinload(EquipmentAssignment.checkout_location),
        )
        .where(
            EquipmentAssignment.organization_id == organization_id,
            EquipmentAssignment.checked_in_at.is_(None),
            in_ids(EquipmentAssignment.item_id, list(by_id)),
        )
    )
    away: list[AwayGoods] = []
    for assignment in assignments.all():
        record = by_id[assignment.item_id]
        if not record.quantity:
            continue
        if assignment.checkout_location_id == record.location_id:
            continue
        holder = holder_of_assignment(assignment)
        away.append(
            AwayGoods(
                quantity=record.quantity,
                holder=holder.name if holder is not None else '',
                off_the_shelf=True,
                record_id=record.id,
            )
        )
    return away
