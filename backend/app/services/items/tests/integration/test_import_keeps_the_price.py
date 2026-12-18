"""Integration tests: a mapped price column reaches the record it imports.

The import endpoint accepts a ``purchase_price`` mapping and writes the
number onto the record it creates. Which surfaces offer that column follows
the location's tracked fields, so this test pins the half the server owns:
a location that tracks Price keeps the price its sheet carries.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any, cast

import pandas as pd
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.models.item import Item
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.services.items import import_items

pytestmark = pytest.mark.usefixtures('frozen_clock')


def _user_ctx(user: User) -> UserContextDTO:
    """The context ``import_items`` reads from the request's user."""
    return UserContextDTO(
        organization_id=user.organization_id,
        id=user.id,
        role='admin',
    )


def _csv_bytes(rows: list[dict[str, Any]]) -> bytes:
    return cast(bytes, pd.DataFrame(rows).to_csv(index=False).encode())


@pytest.mark.integration
class TestImportKeepsThePrice:
    """A sheet's price column is stored on the record it creates."""

    async def test_a_price_column_is_saved_on_the_imported_record(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_storage_location: StorageLocation,
    ) -> None:
        """The location tracks Price and the row carries one; it is kept.

        The price is the import's own column, not a custom field: the sheet
        maps it to ``purchase_price`` and the created record reads it back.
        """
        async_test_storage_location.context_schema = ['price']
        await real_async_db_session.flush()

        result = await import_items(
            real_async_db_session,
            _csv_bytes(
                [
                    {
                        'Name': 'Coffee',
                        'Qty': 1,
                        'Price': '12.50',
                        'Storage': 'Kitchen Freezer',
                    }
                ]
            ),
            'stock.csv',
            {
                'name': 'Name',
                'quantity': 'Qty',
                'purchase_price': 'Price',
                'location': 'Storage',
            },
            _user_ctx(async_test_user),
            create_missing_locations=False,
            create_missing_categories=False,
        )

        assert result['imported'] == 1
        assert result['failed'] == 0
        item = (
            await real_async_db_session.scalars(
                select(Item).where(
                    Item.organization_id == async_test_user.organization_id,
                    Item.name == 'Coffee',
                )
            )
        ).one()
        assert item.storage_location_id == async_test_storage_location.id
        assert item.purchase_price == Decimal('12.50')
