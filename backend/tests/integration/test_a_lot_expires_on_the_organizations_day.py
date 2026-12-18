"""A batch keeps until the end of its date where the organization is.

Read against the server's UTC day, a batch in New York expires at seven in
the evening on the day it is still good, and one in Auckland stays pickable
into the day after the one it names. The batch screen, its status filter and
the draw predicate read the organization's day instead.
"""

from __future__ import annotations

from datetime import UTC, date, datetime

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_lot import LotStatus, StockLot
from app.services._stock_lot_ops import get_lot_detail_async, list_lot_rows_async

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.mark.asyncio
class TestALotExpiresOnTheOrganizationsDay:
    @pytest.mark.parametrize(
        ('instant', 'zone', 'expiry_date', 'expected'),
        [
            pytest.param(
                # Auckland is already on the 6th while the server is on the 5th.
                datetime(2026, 12, 5, 22, 30, tzinfo=UTC),
                'Pacific/Auckland',
                date(2026, 12, 5),
                LotStatus.EXPIRED.value,
                id='east',
            ),
            pytest.param(
                # New York is still on the 5th while the server is on the 6th.
                datetime(2026, 12, 6, 2, 30, tzinfo=UTC),
                'America/New_York',
                date(2026, 12, 5),
                LotStatus.ACTIVE.value,
                id='west',
            ),
        ],
    )
    async def test_the_batch_screen_and_its_status_filter_read_the_org_day(
        self,
        real_async_db_session: AsyncSession,
        async_test_household: Organization,
        frozen_clock,
        instant: datetime,
        zone: str,
        expiry_date: date,
        expected: str,
    ) -> None:
        db = real_async_db_session
        org = async_test_household
        org.timezone = zone
        template = ProductTemplate(
            organization_id=org.id,
            name='Mąka pszenna',
        )
        db.add(template)
        await db.flush()
        lot = StockLot(
            organization_id=org.id,
            product_template_id=template.id,
            name='Partia 1',
            expiry_date=expiry_date,
        )
        db.add(lot)
        await db.flush()
        frozen_clock.move_to(instant)

        detail = await get_lot_detail_async(db, org.id, lot.id)

        assert detail is not None
        assert detail.status == expected

        active, total = await list_lot_rows_async(
            db, org.id, status=LotStatus.ACTIVE.value
        )
        assert total == (1 if expected == LotStatus.ACTIVE.value else 0)
        assert (lot.id in {row.id for row in active}) == (
            expected == LotStatus.ACTIVE.value
        )
