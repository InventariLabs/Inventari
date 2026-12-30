"""Equipment dashboard and warranty analytics — read-only."""

# architecture: allow_direct_db_access
# reason: open-assignment counts joined against Core items need is_deleted and category filters CoreAPI cannot express

from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import noload, selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.core.contracts import CategoryDTO, ItemDTO
from app.core.datetimes import parse_iso_date
from app.core.module_ownership import claimed_by_module
from app.core.module_scope import get_context_tags_of
from app.core.public_api import core_api
from app.models.item import Item

from ._assets_service import present_clause
from ._holder import holder_of_assignment
from .models import EquipmentAssignment
from .schemas import (
    AttentionFilter,
    ByCategory,
    EquipmentDashboard,
    FleetAttentionCounts,
    RecentActivityItem,
    WarrantyAlert,
)

# A cap, not a page: the dashboard aggregates the whole organization, and 10k
# covers all realistic equipment deployments.
_MAX_EQUIPMENT_ITEMS = 10000


def _claimed_equipment() -> ColumnElement[bool]:
    """The asset list's own predicate for "is this record equipment".

    The category alone would miss an asset filed under none.
    """
    return claimed_by_module('equipment', get_context_tags_of('equipment'))


def _counted(org_id: UUID) -> ColumnElement[bool]:
    """The assets the dashboard counts: the present ones, and the retired.

    A retired asset has a figure of its own, the register's retired filter,
    whether or not it is still in stock.
    """
    status = Item.meta_data['equipment']['equipment_status'].astext
    return or_(present_clause(org_id), status == 'RETIRED')


async def _get_equipment_items_and_categories_async(
    db: AsyncSession, org_id: UUID
) -> tuple[list[ItemDTO], dict[UUID, CategoryDTO]]:
    categories = await core_api.categories.list_async(db, org_id)
    cat_by_id = {c.id: c for c in categories}
    # Filtered in the query, so the cap applies to equipment only: filtering a
    # page of all items would lose a fleet behind newer items of other kinds.
    equipment_items = await core_api.items.list_async(
        db, org_id, context_tag='equipment', limit=_MAX_EQUIPMENT_ITEMS
    )
    present = set(
        (
            await db.scalars(
                select(Item.id).where(Item.organization_id == org_id, _counted(org_id))
            )
        ).all()
    )
    return [item for item in equipment_items if item.id in present], cat_by_id


async def _open_assignments(
    db: AsyncSession, org_id: UUID
) -> dict[UUID, datetime | None]:
    """Each held asset's planned return."""
    result = await db.execute(
        select(
            EquipmentAssignment.item_id, EquipmentAssignment.expected_return_at
        ).where(
            EquipmentAssignment.organization_id == org_id,
            EquipmentAssignment.checked_in_at.is_(None),
        )
    )
    return {row.item_id: row.expected_return_at for row in result.all()}


def _attention_groups(
    *,
    items: list[ItemDTO],
    held: dict[UUID, datetime | None],
    warranty_ending: list[WarrantyAlert],
    warranty_expired: list[WarrantyAlert],
) -> dict[str, set[UUID]]:
    """The assets behind each reason, keyed as ``AttentionFilter`` names them.

    The overview counts these sets and the asset list narrows to them, so a
    count and the list it opens cannot disagree.
    """
    now = datetime.now(UTC)
    late = {item_id for item_id, due in held.items() if due and due < now}

    status = {
        item.id: (item.meta_data or {}).get('equipment', {}).get('equipment_status')
        for item in items
    }
    # A retired asset nobody holds is out of the fleet: nothing to act on.
    out_of_fleet = {i for i, s in status.items() if s == 'RETIRED' and i not in held}
    return {
        'overdue': late & status.keys(),
        'warranty_expired': {a.item_id for a in warranty_expired} - out_of_fleet,
        'warranty_ending': {a.item_id for a in warranty_ending} - out_of_fleet,
        'in_service': {
            i for i, s in status.items() if s == 'MAINTENANCE' and i not in held
        },
    }


async def attention_asset_ids(
    db: AsyncSession, org_id: UUID, attention: AttentionFilter
) -> set[UUID]:
    """The assets the list narrows to for one reason, or for ``any`` of them."""
    items, cat_by_id = await _get_equipment_items_and_categories_async(db, org_id)
    groups = _attention_groups(
        items=items,
        held=await _open_assignments(db, org_id),
        warranty_ending=await get_warranty_alerts(
            db,
            org_id,
            days=await warranty_horizon_days(db, org_id),
            items=items,
            cat_by_id=cat_by_id,
        ),
        warranty_expired=await get_expired_warranty_alerts(
            db, org_id, items=items, cat_by_id=cat_by_id
        ),
    )
    if attention == 'any':
        return set().union(*groups.values())
    return groups[attention]


async def get_dashboard(db: AsyncSession, org_id: UUID) -> EquipmentDashboard:
    eq_items, cat_by_id = await _get_equipment_items_and_categories_async(db, org_id)

    # Counted in the database, not from the capped page, and scoped through
    # Item.organization_id like the assignment count below, so the two tiles
    # describe the same assets. CoreAPI's count scopes through the storage
    # location instead.
    total_assets = (
        await db.scalar(
            select(func.count())
            .select_from(Item)
            .where(
                Item.organization_id == org_id,
                Item.is_deleted.is_(False),
                _claimed_equipment(),
                _counted(org_id),
            )
        )
    ) or 0
    by_status: dict[str, int] = {}
    by_category: dict[str, int] = {}

    # An asset with an open assignment counts once, as issued, so the tiles do
    # not overlap.
    held = await _open_assignments(db, org_id)

    for item in eq_items:
        eq_ns = (item.meta_data or {}).get('equipment', {})
        status_val = eq_ns.get('equipment_status', 'UNKNOWN')
        # A held asset cannot be retired, but older rows may say both.
        if status_val in ('MAINTENANCE', 'RETIRED') and item.id in held:
            status_val = 'DEPLOYED'
        by_status[status_val] = by_status.get(status_val, 0) + 1

        cat = cat_by_id.get(item.category_id) if item.category_id else None
        cat_code = cat.code if cat and cat.code else 'UNKNOWN'
        by_category[cat_code] = by_category.get(cat_code, 0) + 1

    # Only live equipment: a soft-deleted asset may still have an open
    # assignment.
    live_assignment_filter = (
        EquipmentAssignment.organization_id == org_id,
        EquipmentAssignment.checked_in_at.is_(None),
        Item.is_deleted.is_(False),
        _claimed_equipment(),
    )

    active_result = await db.execute(
        select(func.count())
        .select_from(EquipmentAssignment)
        .join(Item, EquipmentAssignment.item_id == Item.id)
        .where(*live_assignment_filter)
    )
    active_assignments_count = active_result.scalar() or 0

    warranty_alerts = await get_warranty_alerts(
        db,
        org_id,
        days=await warranty_horizon_days(db, org_id),
        items=eq_items,
        cat_by_id=cat_by_id,
    )
    expired_warranty_alerts = await get_expired_warranty_alerts(
        db, org_id, items=eq_items, cat_by_id=cat_by_id
    )

    attention = _attention_groups(
        items=eq_items,
        held=held,
        warranty_ending=warranty_alerts,
        warranty_expired=expired_warranty_alerts,
    )

    recent_result = await db.execute(
        select(EquipmentAssignment)
        .options(
            selectinload(EquipmentAssignment.item),
            selectinload(EquipmentAssignment.assignee_partner),
            selectinload(EquipmentAssignment.checkout_location),
        )
        .join(Item, EquipmentAssignment.item_id == Item.id)
        .where(*live_assignment_filter)
        .order_by(EquipmentAssignment.checked_out_at.desc())
        .limit(5)
    )
    recent_assignments = list(recent_result.scalars().all())

    def _assignment_item_name(a: EquipmentAssignment) -> str:
        return a.item.name if a.item else ''

    return EquipmentDashboard(
        total_assets=total_assets,
        active_assignments=active_assignments_count,
        in_maintenance=by_status.get('MAINTENANCE', 0),
        retired=by_status.get('RETIRED', 0),
        by_status=by_status,
        by_category=[
            ByCategory(category_name=code, count=cnt)
            for code, cnt in by_category.items()
        ],
        recent_activity=[
            RecentActivityItem(
                item_name=_assignment_item_name(a),
                action='CHECKOUT' if a.checked_in_at is None else 'CHECKIN',
                timestamp=a.checked_out_at.isoformat(),
            )
            for a in recent_assignments
        ],
        warranty_alerts=warranty_alerts,
        expired_warranty_alerts=expired_warranty_alerts,
        attention=FleetAttentionCounts(
            total=len(set().union(*attention.values())),
            **{reason: len(ids) for reason, ids in attention.items()},
        ),
    )


def _warranty_date(item: ItemDTO) -> date | None:
    """Parse ``meta_data.equipment.warranty_until``; None when absent/invalid."""
    raw = ((item.meta_data or {}).get('equipment', {})).get('warranty_until')
    if isinstance(raw, date):
        return raw
    return parse_iso_date(str(raw)) if raw else None


async def _assignees_for(
    db: AsyncSession, org_id: UUID, item_ids: list[UUID]
) -> dict[UUID, str]:
    """Open-assignment holder per item id, in one batch.

    The holder is a person or the place a deployment stands in. The item
    relationship is not loaded: nothing here names the asset itself.
    """
    if not item_ids:
        return {}
    result = await db.execute(
        select(EquipmentAssignment)
        .options(noload(EquipmentAssignment.item))
        .where(
            EquipmentAssignment.organization_id == org_id,
            EquipmentAssignment.item_id.in_(item_ids),
            EquipmentAssignment.checked_in_at.is_(None),
        )
    )
    holders: dict[UUID, str] = {}
    for assignment in result.scalars().all():
        holder = holder_of_assignment(assignment)
        if holder is not None:
            holders[assignment.item_id] = holder.name
    return holders


def _to_alert(
    item: ItemDTO,
    warranty_date: date,
    today: date,
    cat_by_id: dict[UUID, CategoryDTO],
    assigned_by_item: dict[UUID, str],
) -> WarrantyAlert:
    eq_ns = (item.meta_data or {}).get('equipment', {})
    cat = cat_by_id.get(item.category_id) if item.category_id else None
    return WarrantyAlert(
        item_id=item.id,
        item_name=item.name,
        category_code=cat.code if cat and cat.code else '',
        serial_number=item.serial_number or eq_ns.get('serial_number'),
        warranty_until=warranty_date,
        days_remaining=(warranty_date - today).days,
        assigned_to=assigned_by_item.get(item.id),
    )


async def warranty_horizon_days(db: AsyncSession, org_id: UUID) -> int:
    """How far ahead an ending warranty is worth a word, by the module's settings."""
    settings = await core_api.settings.get_async(db, org_id, 'equipment') or {}
    return int(settings.get('warranty_warning_days', 30))


async def get_warranty_alerts(
    db: AsyncSession,
    org_id: UUID,
    days: int = 30,
    *,
    items: list[ItemDTO] | None = None,
    cat_by_id: dict[UUID, CategoryDTO] | None = None,
) -> list[WarrantyAlert]:
    """Warranties expiring within ``days``, soonest first, with each asset's holder.

    A caller that already loaded the fleet passes ``items`` and ``cat_by_id``.
    """
    today = await core_api.organizations.today_async(db, org_id)
    window = today + timedelta(days=days)

    if items is None or cat_by_id is None:
        items, cat_by_id = await _get_equipment_items_and_categories_async(db, org_id)

    candidates = [
        (item, warranty)
        for item in items
        if (warranty := _warranty_date(item)) and today <= warranty <= window
    ]
    assigned_by_item = await _assignees_for(
        db, org_id, [item.id for item, _ in candidates]
    )

    alerts = [
        _to_alert(item, warranty, today, cat_by_id, assigned_by_item)
        for item, warranty in candidates
    ]

    alerts.sort(key=lambda a: a.days_remaining)
    return alerts


async def get_expired_warranty_alerts(
    db: AsyncSession,
    org_id: UUID,
    *,
    items: list[ItemDTO] | None = None,
    cat_by_id: dict[UUID, CategoryDTO] | None = None,
) -> list[WarrantyAlert]:
    """Warranties that already lapsed, oldest expiry first.

    Takes a loaded fleet like :func:`get_warranty_alerts`.
    """
    today = await core_api.organizations.today_async(db, org_id)

    if items is None or cat_by_id is None:
        items, cat_by_id = await _get_equipment_items_and_categories_async(db, org_id)

    candidates = [
        (item, warranty)
        for item in items
        if (warranty := _warranty_date(item)) and warranty < today
    ]
    assigned_by_item = await _assignees_for(
        db, org_id, [item.id for item, _ in candidates]
    )

    alerts = [
        _to_alert(item, warranty, today, cat_by_id, assigned_by_item)
        for item, warranty in candidates
    ]

    alerts.sort(key=lambda a: a.warranty_until)
    return alerts
