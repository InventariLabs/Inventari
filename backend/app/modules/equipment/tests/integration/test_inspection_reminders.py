"""Reminders for inspection terms: once ahead by the lead, once when overdue.

The reminder the service log sends for its own next date is not sent a second
time for a date a plan already covers.
"""

import uuid
from datetime import date, timedelta
from typing import Any

import pytest
import time_machine
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.equipment.models import (
    EquipmentInspectionPlan,
    EquipmentMaintenanceLog,
)
from app.modules.equipment.notification_worker import (
    run_equipment_notification_check_async,
)
from app.services.auth_service import get_password_hash

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

TABLES = 'notifications, items, storage_locations, categories, users, organizations'

SessionFactory = async_sessionmaker[AsyncSession]


@pytest.fixture
async def session_factory(
    async_engine_fixture: Any, setup_test_db: Any
) -> SessionFactory:
    factory = async_sessionmaker(
        async_engine_fixture, class_=AsyncSession, expire_on_commit=False
    )
    async with factory() as session:
        await session.execute(text(f'TRUNCATE {TABLES} RESTART IDENTITY CASCADE'))
        await session.commit()
    return factory


async def _asset_with_a_plan_due_in_ten_days(
    session_factory: SessionFactory, *, log_next_in: int
) -> None:
    async with session_factory() as db:
        org = Organization(
            name=f'inspections-{uuid.uuid4().hex[:6]}',
            enabled_modules=['core', 'items', 'equipment'],
        )
        db.add(org)
        await db.flush()
        admin = User(
            email=f'admin-{uuid.uuid4().hex[:6]}@example.com',
            hashed_password=get_password_hash('x'),
            organization_id=org.id,
            role='admin',
            is_active=True,
        )
        db.add(admin)
        await db.flush()
        category = Category(
            name='Boilers', organization_id=org.id, context_tag='equipment'
        )
        location = StorageLocation(
            name='Cellar', organization_id=org.id, created_by=admin.id
        )
        db.add_all([category, location])
        await db.flush()
        item = Item(
            name='Boiler',
            organization_id=org.id,
            storage_location_id=location.id,
            category_id=category.id,
            meta_data={'equipment': {'equipment_status': 'AVAILABLE'}},
        )
        db.add(item)
        await db.flush()
        db.add(
            EquipmentInspectionPlan(
                organization_id=org.id,
                name='Boiler service',
                item_id=item.id,
                interval_months=12,
                first_due_date=date.today() + timedelta(days=10),
                reminder_days=30,
            )
        )
        db.add(
            EquipmentMaintenanceLog(
                organization_id=org.id,
                item_id=item.id,
                maintenance_type='OTHER',
                title='Service',
                performed_at=date.today() - timedelta(days=355),
                next_maintenance_at=date.today() + timedelta(days=log_next_in),
                created_by=admin.id,
            )
        )
        await db.commit()


async def _run(session_factory: SessionFactory) -> dict[str, list[str]]:
    """Run the worker; the reminders there are now, by type, oldest first."""
    async with session_factory() as db:
        await run_equipment_notification_check_async(db)
    async with session_factory() as db:
        rows = await db.execute(
            text(
                "SELECT meta_data->>'type' AS kind, title FROM notifications "
                'ORDER BY created_at'
            )
        )
        sent: dict[str, list[str]] = {}
        for row in rows:
            sent.setdefault(row.kind, []).append(row.title)
        return sent


async def test_a_term_is_reminded_of_once_ahead_and_once_overdue(
    session_factory: SessionFactory, frozen_clock: time_machine.Traveller
) -> None:
    await _asset_with_a_plan_due_in_ten_days(session_factory, log_next_in=10)

    ahead = await _run(session_factory)
    assert ahead == {'equipment_inspection': ['Inspection due: Boiler']}
    # Five days before, the service log's own reminder would go out as well.
    frozen_clock.shift(timedelta(days=5))
    assert await _run(session_factory) == ahead

    frozen_clock.shift(timedelta(days=6))
    overdue = await _run(session_factory)
    assert overdue == {
        'equipment_inspection': [
            'Inspection due: Boiler',
            'Inspection overdue: Boiler',
        ]
    }
    frozen_clock.shift(timedelta(days=1))
    assert await _run(session_factory) == overdue


async def test_the_service_log_still_reminds_of_a_date_of_its_own(
    session_factory: SessionFactory,
) -> None:
    await _asset_with_a_plan_due_in_ten_days(session_factory, log_next_in=3)

    sent = await _run(session_factory)

    assert {kind: len(titles) for kind, titles in sent.items()} == {
        'equipment_inspection': 1,
        'equipment_maintenance': 1,
    }
