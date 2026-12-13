"""A product's added date is the organization's day, not the server's.

The added date is the record's birth day and the age the rotation report
reads. A server that runs in UTC dates a product added after local midnight
in Warsaw to yesterday, and one added in the evening in New York to tomorrow;
the add form, the API and a scan all name the organization's own day instead.

The zones below are fixed to instants where the local day provably differs
from the server's (UTC) day: at 22:30 UTC Auckland is already on the next
day, and at 02:30 UTC New York is still on the previous one.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from uuid import uuid4

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.testing import auth_headers_for
from app.models.item import Item
from app.models.organization import Organization
from app.models.storage_location import LocationUsage, StorageLocation
from app.schemas.label_pool import LabelAssignRequest
from app.services.items.scan_service import assign_label_or_barcode

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

ITEM_URL = '/api/v1/items'

#: (the frozen instant, the organization's zone, the day it is there)
EAST_OF_UTC = (
    datetime(2026, 12, 5, 22, 30, tzinfo=UTC),
    'Pacific/Auckland',
    date(2026, 12, 6),
)
WEST_OF_UTC = (
    datetime(2026, 12, 6, 2, 30, tzinfo=UTC),
    'America/New_York',
    date(2026, 12, 5),
)
ZONES = [
    pytest.param(*EAST_OF_UTC, id='east'),
    pytest.param(*WEST_OF_UTC, id='west'),
]


class TestTheAddForm:
    @pytest.mark.parametrize(('instant', 'zone', 'local_day'), ZONES)
    def test_an_unnamed_added_date_is_the_organizations_day(
        self,
        client,
        test_user,
        test_household: Organization,
        test_storage_location: StorageLocation,
        db_session,
        frozen_clock,
        instant: datetime,
        zone: str,
        local_day: date,
    ) -> None:
        frozen_clock.move_to(instant)
        test_household.timezone = zone
        db_session.commit()
        # The token is minted at the frozen instant, so the request is not
        # refused for arriving "before" a credential it never had.
        auth_headers = auth_headers_for(test_user)

        created = client.post(
            ITEM_URL,
            headers=auth_headers,
            json={
                'name': 'Kawa ziarnista',
                'quantity': 1,
                'location_id': str(test_storage_location.id),
            },
        )

        assert created.status_code == status.HTTP_201_CREATED, created.text
        item = created.json()
        assert item['added_date'] == local_day.isoformat()

        # The product page and the list read the day the save wrote.
        detail = client.get(f'{ITEM_URL}/{item["id"]}', headers=auth_headers)
        assert detail.status_code == status.HTTP_200_OK, detail.text
        assert detail.json()['added_date'] == local_day.isoformat()

        listed = client.get(ITEM_URL, headers=auth_headers)
        assert listed.status_code == status.HTTP_200_OK, listed.text
        rows = {row['id']: row for row in listed.json()['items']}
        assert rows[item['id']]['added_date'] == local_day.isoformat()

    def test_an_added_date_the_writer_names_is_kept(
        self,
        client,
        test_user,
        test_household: Organization,
        test_storage_location: StorageLocation,
        db_session,
        frozen_clock,
    ) -> None:
        """An import or a split carries a receipt date; inventing the org's
        day there would re-date goods that arrived earlier."""
        frozen_clock.move_to(EAST_OF_UTC[0])
        test_household.timezone = EAST_OF_UTC[1]
        db_session.commit()
        auth_headers = auth_headers_for(test_user)

        created = client.post(
            ITEM_URL,
            headers=auth_headers,
            json={
                'name': 'Mąka pszenna',
                'quantity': 1,
                'location_id': str(test_storage_location.id),
                'added_date': '2026-11-30',
            },
        )

        assert created.status_code == status.HTTP_201_CREATED, created.text
        assert created.json()['added_date'] == '2026-11-30'


@pytest.mark.asyncio
class TestTheScan:
    @pytest.mark.parametrize(('instant', 'zone', 'local_day'), ZONES)
    async def test_a_scanned_product_is_dated_the_organizations_day(
        self,
        real_async_db_session: AsyncSession,
        async_test_user,
        frozen_clock,
        instant: datetime,
        zone: str,
        local_day: date,
    ) -> None:
        db = real_async_db_session
        org = await db.get(Organization, async_test_user.organization_id)
        assert org is not None
        org.timezone = zone
        shelf = StorageLocation(
            organization_id=org.id,
            created_by=async_test_user.id,
            name='Magazyn',
            usage=LocationUsage.INTERNAL,
        )
        db.add(shelf)
        await db.flush()
        frozen_clock.move_to(instant)

        item = await assign_label_or_barcode(
            db,
            f'59{uuid4().int % 10**11:011d}',
            LabelAssignRequest(location_id=shelf.id, name='Herbata', quantity=1),
            async_test_user,
        )
        await db.commit()

        stored = await db.scalar(select(Item).where(Item.id == item.id))
        assert stored is not None
        assert stored.added_date == local_day
