"""Scheduled in-app alerts: ending warranties, overdue returns, maintenance due."""

from datetime import UTC, date, datetime, timedelta, tzinfo
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import NotificationDedupKey
from app.core.datetimes import format_date_for
from app.core.logging import get_logger
from app.core.public_api import core_api

from . import _notification_labels as _labels
from ._holder import PLACE, holder_of_assignment
from .models import EquipmentAssignment, EquipmentMaintenanceLog

logger = get_logger(__name__)


def _as_date(value: date | datetime, tz: tzinfo | None = None) -> date:
    """The day of *value*, read on *tz* when given.

    ``datetime`` is a subclass of ``date``, but comparing the two raises
    ``TypeError``. An expected return is the end of a day on the organization's
    clock, so west of UTC its UTC date is the next day: pass *tz* for it.
    """
    if isinstance(value, datetime):
        if tz is not None:
            if value.tzinfo is None:
                value = value.replace(tzinfo=UTC)
            return value.astimezone(tz).date()
        return value.date()
    return value


async def run_notification_check_self_contained() -> None:
    """Self-contained async worker — creates its own AsyncSession."""
    from app.core import db_facade

    if db_facade.AsyncSessionLocal is None:
        logger.warning(
            '[equipment] AsyncSessionLocal not initialized; skipping notification check'
        )
        return
    async with db_facade.AsyncSessionLocal() as db:
        await run_equipment_notification_check_async(db)


WARRANTY_WARNING_DAYS = 30
MAINTENANCE_WARNING_DAYS = 7


async def _already_notified_today(
    db: AsyncSession, org_id: UUID, key: NotificationDedupKey
) -> bool:
    """Whether an unread alert for the same org, reference and type exists from today.

    Without it every worker tick, in every app worker, inserts the alert again.
    """
    # The organization's day, not the server's, so a warning is neither repeated
    # nor swallowed around midnight.
    today_start = await core_api.organizations.window_start_async(db, org_id, 0)
    return await core_api.notifications.exists_unread_by_meta_async(
        db, org_id, key, since=today_start
    )


async def _get_warning_windows(db: AsyncSession, org_id: UUID) -> tuple[int, int]:
    """Read per-org warning windows from module settings, falling back to defaults."""
    settings = await core_api.settings.get_async(db, org_id, 'equipment') or {}
    warranty_days = settings.get('warranty_warning_days', WARRANTY_WARNING_DAYS)
    maintenance_days = settings.get(
        'maintenance_warning_days', MAINTENANCE_WARNING_DAYS
    )
    return warranty_days, maintenance_days


async def run_equipment_notification_check_async(db: AsyncSession) -> None:
    """Scan all equipment-enabled orgs and fire in-app notifications.

    Commits per org, because the scheduler never commits this session. A failed
    org is rolled back, so its partial rows do not ride the next org's commit.
    """
    all_orgs = await core_api.organizations.list_all_async(db)
    for org in all_orgs:
        if not await core_api.organizations.is_module_enabled_async(
            db, org.id, 'equipment'
        ):
            continue
        try:
            warranty_days, maintenance_days = await _get_warning_windows(db, org.id)
            await _check_warranty_async(
                db, org.id, days=warranty_days, country=org.country
            )
            await _check_overdue(db, org.id)
            await _check_maintenance(
                db, org.id, days=maintenance_days, country=org.country
            )
            await db.commit()
        except Exception:  # worker loop must never crash
            await db.rollback()
            logger.exception('[equipment] notification check failed for org %s', org.id)


async def _check_warranty_async(
    db: AsyncSession, org_id: UUID, days: int, *, country: str | None = None
) -> None:
    from .dashboard_service import get_warranty_alerts

    alerts = await get_warranty_alerts(db, org_id, days=days)
    for alert in alerts:
        if await _already_notified_today(
            db,
            org_id,
            NotificationDedupKey(
                meta_type='equipment_warranty',
                ref_key='item_id',
                ref_id=str(alert.item_id),
            ),
        ):
            continue
        notifications = await core_api.notifications.notify_org_admins_async(
            db,
            org_id,
            title=core_api.notifications.localize(
                _labels.WARRANTY_TITLE, item=alert.item_name
            ),
            content={
                lang: text.format(
                    item=alert.item_name,
                    # An asset with no serial number is not said to lack one.
                    serial=(
                        _labels.WARRANTY_SERIAL[lang].format(serial=alert.serial_number)
                        if alert.serial_number
                        else ''
                    ),
                    days=_labels.counted_days(alert.days_remaining, lang),
                    date=format_date_for(lang, alert.warranty_until, country=country),
                )
                for lang, text in _labels.WARRANTY_CONTENT.items()
            },
            notification_type='warning',
            link=f'/equipment/{alert.item_id}',
            meta_data={
                'type': 'equipment_warranty',
                'item_id': str(alert.item_id),
                'days_remaining': alert.days_remaining,
            },
        )
        await core_api.notifications.publish_async(db, notifications)


async def _check_overdue(db: AsyncSession, org_id: UUID) -> None:
    now = await core_api.organizations.today_async(db, org_id)
    org_tz = await core_api.organizations.timezone_async(db, org_id)
    result = await db.stream(
        select(EquipmentAssignment).where(
            EquipmentAssignment.organization_id == org_id,
            EquipmentAssignment.checked_in_at.is_(None),
            EquipmentAssignment.expected_return_at.isnot(None),
        )
    )
    async for assignment in result.scalars():
        expected = assignment.expected_return_at
        if expected is None:
            continue
        expected_day = _as_date(expected, org_tz)
        if expected_day < now:
            if await _already_notified_today(
                db,
                org_id,
                NotificationDedupKey(
                    meta_type='equipment_overdue',
                    ref_key='assignment_id',
                    ref_id=str(assignment.id),
                ),
            ):
                continue
            days_overdue: int = (now - expected_day).days
            item_name = assignment.item.name if assignment.item else None
            names = {
                lang: item_name or _labels.UNKNOWN_ITEM[lang]
                for lang in _labels.OVERDUE_TITLE
            }
            # A place gets a sentence of its own; a legacy row naming no holder
            # gets a stand-in name.
            holder = holder_of_assignment(assignment)
            templates = (
                _labels.OVERDUE_CONTENT_LOCATION
                if holder is not None and holder.kind == PLACE
                else _labels.OVERDUE_CONTENT
            )
            notifications = await core_api.notifications.notify_org_admins_async(
                db,
                org_id,
                title={
                    lang: text.format(item=names[lang])
                    for lang, text in _labels.OVERDUE_TITLE.items()
                },
                content={
                    lang: templates[lang].format(
                        item=names[lang],
                        holder=(
                            holder.name
                            if holder is not None
                            else _labels.UNKNOWN_HOLDER[lang]
                        ),
                        days=_labels.counted_days(days_overdue, lang),
                    )
                    for lang in templates
                },
                notification_type='warning',
                link=f'/equipment/{assignment.item_id}',
                meta_data={
                    'type': 'equipment_overdue',
                    'assignment_id': str(assignment.id),
                    'item_id': str(assignment.item_id),
                    'days_overdue': days_overdue,
                },
            )
            await core_api.notifications.publish_async(db, notifications)


async def _get_equipment_item_ids(db: AsyncSession, org_id: UUID) -> set[UUID]:
    """Ids of the records the equipment module counts as its own.

    Read from the same listing as the dashboard, with the same cap: category
    codes would miss an asset filed under none.
    """
    items = await core_api.items.list_async(
        db, org_id, context_tag='equipment', limit=10000
    )
    return {item.id for item in items}


async def _check_maintenance(
    db: AsyncSession, org_id: UUID, days: int, *, country: str | None = None
) -> None:
    today = await core_api.organizations.today_async(db, org_id)
    window = today + timedelta(days=days)

    eq_item_ids = await _get_equipment_item_ids(db, org_id)
    if not eq_item_ids:
        return

    result = await db.stream(
        select(EquipmentMaintenanceLog).where(
            EquipmentMaintenanceLog.organization_id == org_id,
            EquipmentMaintenanceLog.item_id.in_(eq_item_ids),
            EquipmentMaintenanceLog.next_maintenance_at.isnot(None),
        )
    )
    async for log in result.scalars():
        next_date_raw = log.next_maintenance_at
        if next_date_raw is None:
            continue
        next_date = _as_date(next_date_raw)
        if today <= next_date <= window:
            if await _already_notified_today(
                db,
                org_id,
                NotificationDedupKey(
                    meta_type='equipment_maintenance',
                    ref_key='log_id',
                    ref_id=str(log.id),
                ),
            ):
                continue
            days_until = (next_date - today).days
            item_name = log.item.name if log.item else None
            names = {
                lang: item_name or _labels.UNKNOWN_ITEM[lang]
                for lang in _labels.MAINTENANCE_TITLE
            }
            notifications = await core_api.notifications.notify_org_admins_async(
                db,
                org_id,
                title={
                    lang: text.format(item=names[lang])
                    for lang, text in _labels.MAINTENANCE_TITLE.items()
                },
                content={
                    lang: text.format(
                        item=names[lang],
                        kind=log.maintenance_type.lower(),
                        days=_labels.counted_days(days_until, lang),
                        date=format_date_for(lang, next_date, country=country),
                    )
                    for lang, text in _labels.MAINTENANCE_CONTENT.items()
                },
                notification_type='warning',
                link=f'/equipment/{log.item_id}',
                meta_data={
                    'type': 'equipment_maintenance',
                    'log_id': str(log.id),
                    'item_id': str(log.item_id),
                    'days_until': days_until,
                },
            )
            await core_api.notifications.publish_async(db, notifications)
