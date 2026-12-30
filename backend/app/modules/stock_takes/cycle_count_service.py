from __future__ import annotations

import random
import uuid
from collections.abc import Mapping
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import exists, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, StorageDTO
from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.public_api import core_api

from .models import (
    CycleCountFrequency,
    CycleCountSchedule,
    CycleCountScope,
    StockTake,
    StockTakeClosedLocation,
    StockTakeItem,
    StockTakeStatus,
)
from .stock_take_service import claim_location_for_counting, records_on


async def _refuse_a_scope_outside_the_organization(
    db: AsyncSession, org_id: UUID, scope_filter: Mapping[str, object] | None
) -> None:
    """The place and the category a schedule names are the organization's own."""
    for key, resource, find in (
        ('storage_location_id', 'storage', core_api.locations.get_async),
        ('category_id', 'category', core_api.categories.get_by_id_async),
    ):
        value = (scope_filter or {}).get(key)
        if not value:
            continue
        try:
            named = UUID(str(value))
        except ValueError:
            raise EntityNotFoundError(resource) from None
        if await find(db, org_id, named) is None:
            raise EntityNotFoundError(resource)


async def create_schedule(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    name: str,
    frequency: CycleCountFrequency = CycleCountFrequency.MONTHLY,
    scope: CycleCountScope = CycleCountScope.ALL,
    scope_filter: dict[str, Any] | None = None,
    sample_size: int | None = None,
    tolerance_percent: Decimal | None = None,
) -> CycleCountSchedule:
    await _refuse_a_scope_outside_the_organization(db, org_id, scope_filter)
    schedule = CycleCountSchedule(
        id=uuid.uuid4(),
        organization_id=org_id,
        name=name,
        frequency=frequency,
        scope=scope,
        scope_filter=scope_filter,
        sample_size=sample_size,
        tolerance_percent=tolerance_percent,
        is_active=True,
        created_by=user_id,
    )
    db.add(schedule)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.CYCLE_COUNT_SCHEDULE,
        target_id=schedule.id,
        snapshot={
            'name': name,
            'frequency': frequency.value
            if hasattr(frequency, 'value')
            else str(frequency),
            'scope': scope.value if hasattr(scope, 'value') else str(scope),
        },
    )
    await db.flush()
    await db.refresh(schedule)
    return schedule


async def update_schedule(
    db: AsyncSession,
    schedule_id: UUID,
    org_id: UUID,
    user_id: UUID | None = None,
    **kwargs: Any,
) -> CycleCountSchedule:
    result = await db.scalars(
        select(CycleCountSchedule)
        .where(
            CycleCountSchedule.id == schedule_id,
            CycleCountSchedule.organization_id == org_id,
        )
        .with_for_update()
    )
    schedule = result.first()
    if not schedule:
        raise ServiceRejectionError('cycle_count_schedule_not_found')
    await _refuse_a_scope_outside_the_organization(
        db, org_id, kwargs.get('scope_filter')
    )

    # A None here clears a nullable column (the router has refused it for the
    # others), so it must not be filtered out.
    changed = sorted(kwargs)
    for key, value in kwargs.items():
        if hasattr(schedule, key):
            setattr(schedule, key, value)

    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.CYCLE_COUNT_SCHEDULE,
        target_id=schedule.id,
        snapshot={
            'name': schedule.name,
            'fields': changed,
        },
    )
    await db.flush()
    await db.refresh(schedule)
    return schedule


async def list_schedules(
    db: AsyncSession,
    org_id: UUID,
    active_only: bool = False,
) -> list[CycleCountSchedule]:
    query = select(CycleCountSchedule).where(
        CycleCountSchedule.organization_id == org_id,
    )
    if active_only:
        query = query.filter(CycleCountSchedule.is_active.is_(True))
    result = await db.scalars(
        query.order_by(CycleCountSchedule.created_at.desc(), CycleCountSchedule.id)
    )
    return list(result.all())


async def get_schedule(
    db: AsyncSession, schedule_id: UUID, org_id: UUID
) -> CycleCountSchedule | None:
    result = await db.scalars(
        select(CycleCountSchedule).where(
            CycleCountSchedule.id == schedule_id,
            CycleCountSchedule.organization_id == org_id,
        )
    )
    return result.first()


async def delete_schedule(
    db: AsyncSession, schedule_id: UUID, org_id: UUID, user_id: UUID | None = None
) -> bool:
    schedule = await get_schedule(db, schedule_id, org_id)
    if not schedule:
        return False
    # The row is about to be gone: the name travels in the snapshot.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.HARD_DELETE,
        target_type=AuditTargetType.CYCLE_COUNT_SCHEDULE,
        target_id=schedule.id,
        snapshot={
            'name': schedule.name,
        },
    )
    await db.delete(schedule)
    await db.flush()
    return True


async def generate_cycle_count(
    db: AsyncSession,
    schedule_id: UUID,
    org_id: UUID,
    user_id: UUID,
) -> StockTake:
    schedule = await get_schedule(db, schedule_id, org_id)
    if not schedule:
        raise ServiceRejectionError('cycle_count_schedule_not_found')

    scope_filter = schedule.scope_filter or {}
    storage_location_id = scope_filter.get('storage_location_id')

    if not storage_location_id:
        raise ServiceRejectionError('cycle_count_scope_location_required')

    location_uuid = uuid.UUID(storage_location_id)
    # The same claim as a count opened by hand: a schedule firing on a shelf
    # already being counted would post a second set of corrections. It also
    # refuses a location that does not exist.
    tree_ids, _family_ids, location_paths = await claim_location_for_counting(
        db, org_id, location_uuid
    )
    cat_uuid: uuid.UUID | None = None
    if schedule.scope == CycleCountScope.CATEGORY:
        category_id = scope_filter.get('category_id')
        if category_id:
            cat_uuid = uuid.UUID(category_id)

    # The whole tree the claim covers, as a count opened by hand lists it.
    item_list = [
        item
        for location_id in tree_ids
        for item in await records_on(db, org_id, location_id, category_id=cat_uuid)
    ]

    if schedule.sample_size and len(item_list) > schedule.sample_size:
        item_list = random.sample(item_list, schedule.sample_size)

    if not item_list:
        raise ServiceRejectionError('cycle_count_no_matching_items')

    stock_take = StockTake(
        id=uuid.uuid4(),
        organization_id=org_id,
        user_id=user_id,
        storage_location_id=uuid.UUID(storage_location_id),
        schedule_id=schedule.id,
        name=f'Cycle Count: {schedule.name} — {datetime.now(UTC).strftime("%Y-%m-%d %H:%M")}',
        status=StockTakeStatus.IN_PROGRESS,
        blind_mode=True,
        tolerance_percent=schedule.tolerance_percent,
        require_full_count=False,
    )
    db.add(stock_take)
    await db.flush()

    for item in item_list:
        st_item = StockTakeItem(
            id=uuid.uuid4(),
            stock_take_id=stock_take.id,
            item_id=item.id,
            item_name=item.name or '',
            item_brand=getattr(item, 'brand', None),
            system_quantity=item.quantity,
            storage_location_id=item.location_id,
            location_in_storage=item.shelf_location
            or location_paths.get(item.location_id),
        )
        db.add(st_item)

    schedule.last_run_at = datetime.now(UTC)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.STOCK_TAKE,
        target_id=stock_take.id,
        snapshot={
            'name': stock_take.name,
            'storage_location_id': str(location_uuid),
            'items_count': len(item_list),
            'generated_from_schedule': schedule.name,
        },
    )
    await db.flush()
    await db.refresh(stock_take)
    return stock_take


def _nearest_covering[T](
    storages: list[StorageDTO], direct: dict[UUID, T]
) -> dict[UUID, T]:
    """Each location's own value from ``direct``, else its nearest ancestor's.

    A count covers every location below the one it was opened on, which is the
    key ``direct`` holds.
    """
    parent = {storage.id: storage.parent_id for storage in storages}
    covered: dict[UUID, T] = {}
    for storage in storages:
        cursor: UUID | None = storage.id
        seen: set[UUID] = set()
        while cursor is not None and cursor not in seen:
            seen.add(cursor)
            if cursor in direct:
                covered[storage.id] = direct[cursor]
                break
            cursor = parent.get(cursor)
    return covered


async def last_counted_by_location(
    db: AsyncSession, org_id: UUID, storages: list[StorageDTO]
) -> dict[UUID, datetime]:
    """When each of ``storages`` was last counted. Locations never counted are absent."""
    latest = await last_counted_everywhere(db, org_id)
    return {
        storage.id: latest[storage.id] for storage in storages if storage.id in latest
    }


async def last_counted_everywhere(
    db: AsyncSession, org_id: UUID
) -> dict[UUID, datetime]:
    """When each location was last counted, by id; never counted are absent.

    A closed count counted a location if it counted every row it held there, if
    the counter closed the shelf (an empty one has no row), or if it was opened
    on the location and left no row uncounted (a rack may hold nothing of its
    own). Closing the count alone proves nothing about the shelves below: one
    may have been left uncounted, or added later. Scheduled counts are ignored,
    because they may cover only a sample or one category.
    """
    closed = (
        StockTake.organization_id == org_id,
        StockTake.status == StockTakeStatus.COMPLETED,
        StockTake.deleted_at.is_(None),
        StockTake.completed_at.is_not(None),
        StockTake.schedule_id.is_(None),
    )
    fully_counted = (
        select(
            StockTakeItem.storage_location_id.label('location_id'),
            StockTake.completed_at.label('at'),
        )
        .join(StockTake, StockTake.id == StockTakeItem.stock_take_id)
        .where(*closed, StockTakeItem.storage_location_id.is_not(None))
        .group_by(StockTakeItem.storage_location_id, StockTake.id)
        .having(func.count() == func.count(StockTakeItem.counted_quantity))
    )
    closed_by_the_counter = (
        select(StockTakeClosedLocation.storage_location_id, StockTake.completed_at)
        .join(StockTake, StockTake.id == StockTakeClosedLocation.stock_take_id)
        .where(*closed, StockTakeClosedLocation.storage_location_id.is_not(None))
    )
    opened_on_and_finished = select(
        StockTake.storage_location_id, StockTake.completed_at
    ).where(
        *closed,
        ~exists().where(
            StockTakeItem.stock_take_id == StockTake.id,
            StockTakeItem.counted_quantity.is_(None),
        ),
    )
    counted = fully_counted.union_all(
        closed_by_the_counter, opened_on_and_finished
    ).subquery()
    rows = await db.execute(
        select(counted.c.location_id, func.max(counted.c.at)).group_by(
            counted.c.location_id
        )
    )
    return {row[0]: row[1] for row in rows.all()}


async def counts_under_way_by_location(
    db: AsyncSession, org_id: UUID, storages: list[StorageDTO]
) -> dict[UUID, UUID]:
    """The open count covering each of ``storages``, by stock take id.

    ``claim_location_for_counting`` allows one open count per tree; should there
    ever be more, the nearest wins.
    """
    return _nearest_covering(storages, await open_counts_by_root(db, org_id))


async def open_counts_by_root(db: AsyncSession, org_id: UUID) -> dict[UUID, UUID]:
    """Each open count's stock take id, by the location it was opened on."""
    rows = await db.execute(
        select(StockTake.storage_location_id, StockTake.id).where(
            StockTake.organization_id == org_id,
            StockTake.status == StockTakeStatus.IN_PROGRESS,
            StockTake.deleted_at.is_(None),
        )
    )
    return {row[0]: row[1] for row in rows.all()}
