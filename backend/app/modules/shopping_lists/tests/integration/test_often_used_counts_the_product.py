"""What is used often is a product, and throwing it away is not using it."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.item import Item
from app.models.item_history import ItemHistory
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.shopping_lists.shopping_suggestions_service import (
    ShoppingSuggestion,
    generate_suggestions,
)
from tests.integration._shelf import anchor_pending_records

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


async def _product(
    db: AsyncSession, organization: Organization, name: str
) -> ProductTemplate:
    template = ProductTemplate(organization_id=organization.id, name=name)
    db.add(template)
    await db.flush()
    return template


async def _records(
    db: AsyncSession,
    organization: Organization,
    location: StorageLocation,
    template: ProductTemplate | None,
    name: str,
    events: list[tuple[str, dict[str, Any]]],
) -> None:
    """One used-up record per event, as a thing bought anew each time leaves."""
    for days_ago, (action, changes) in enumerate(events, start=1):
        item = Item(
            organization_id=organization.id,
            storage_location_id=location.id,
            template_id=template.id if template else None,
            name=name,
            quantity=Decimal('0'),
            is_deleted=action == 'DELETED',
        )
        db.add(item)
        await db.run_sync(anchor_pending_records)
        await db.flush()
        db.add(
            ItemHistory(
                organization_id=organization.id,
                item_id=item.id,
                action=action,
                changes=changes,
                created_at=datetime.now(UTC) - timedelta(days=days_ago),
            )
        )
    await db.commit()


async def _often_used(
    db: AsyncSession, organization: Organization
) -> list[ShoppingSuggestion]:
    return await generate_suggestions(
        db=db,
        organization_id=organization.id,
        include_low_stock=False,
        include_frequent=True,
        include_expiring=False,
    )


async def test_a_record_per_purchase_adds_up_to_one_product(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    milk = await _product(db, async_test_household, 'Milk')
    await _records(
        db,
        async_test_household,
        async_test_storage_location,
        milk,
        'Milk 1 l',
        [
            ('USED', {'qty': '1'}),
            ('USED', {'qty': '1'}),
            ('DELETED', {'reason': 'USED', 'old_quantity': '1'}),
        ],
    )

    (suggestion,) = await _often_used(db, async_test_household)

    assert (suggestion.name, suggestion.template_id) == ('Milk', milk.id)
    assert suggestion.source == 'auto_consumption'
    assert '3' in (suggestion.notes or '')


async def test_what_was_thrown_away_is_not_used(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_storage_location: StorageLocation,
) -> None:
    """One record binned again and again is not a thing used often."""
    db = real_async_db_session
    cheese = await _product(db, async_test_household, 'Cheese')
    record = Item(
        organization_id=async_test_household.id,
        storage_location_id=async_test_storage_location.id,
        template_id=cheese.id,
        name='Cheese',
        quantity=Decimal('0'),
    )
    db.add(record)
    await db.run_sync(anchor_pending_records)
    await db.flush()
    for days_ago, (action, changes) in enumerate(
        [
            ('DISPOSED', {'qty': '1'}),
            ('DISPOSED', {'qty': '1'}),
            ('DISPOSED', {'qty': '1'}),
            ('DELETED', {'reason': 'EXPIRED', 'old_quantity': '1'}),
            ('DELETED', {'reason': 'LOST', 'old_quantity': '1'}),
            ('USED', {'qty': '1'}),
        ],
        start=1,
    ):
        db.add(
            ItemHistory(
                organization_id=async_test_household.id,
                item_id=record.id,
                action=action,
                changes=changes,
                created_at=datetime.now(UTC) - timedelta(days=days_ago),
            )
        )
    await db.commit()

    assert await _often_used(db, async_test_household) == []


async def test_a_product_still_on_a_shelf_is_not_suggested(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    milk = await _product(db, async_test_household, 'Milk')
    await _records(
        db,
        async_test_household,
        async_test_storage_location,
        milk,
        'Milk',
        [('USED', {'qty': '1'})] * 3,
    )
    db.add(
        Item(
            organization_id=async_test_household.id,
            storage_location_id=async_test_storage_location.id,
            template_id=milk.id,
            name='Milk',
            quantity=Decimal('1'),
        )
    )
    await db.run_sync(anchor_pending_records)
    await db.commit()

    assert await _often_used(db, async_test_household) == []


async def test_records_without_a_product_add_up_by_their_name(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    await _records(
        db,
        async_test_household,
        async_test_storage_location,
        None,
        'Matches',
        [('USED', {'qty': '1'})] * 3,
    )
    await _records(
        db,
        async_test_household,
        async_test_storage_location,
        None,
        'Candles',
        [('USED', {'qty': '1'})] * 2,
    )

    suggestions = await _often_used(db, async_test_household)

    assert [(s.name, s.template_id) for s in suggestions] == [('Matches', None)]
