"""Two requests for one asset and one window: exactly one may win.

The test holds the first booking uncommitted and starts the second while the
first transaction is open. The second blocks on the advisory lock the write
path takes before it reads availability; when the first commits, the second
sees the stored booking and refuses it. Remove the lock and the second request
reads a database that does not contain the first yet, writes its own booking,
and both succeed — the assertion that the task is still blocked is what fails.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.core.contracts import UserContextDTO
from app.modules.rentals import service
from app.modules.rentals.exceptions import RentalConflictError
from app.modules.rentals.schemas import BookingCreate, BookingLineIn
from app.modules.rentals.tests.conftest import CommittedAsset

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.usefixtures('frozen_clock'),
]


def _async_url() -> str:
    return settings.DATABASE_URL.replace('postgresql://', 'postgresql+asyncpg://', 1)


@pytest.mark.integration
class TestOneWindowAdmitsOneBooking:
    async def test_the_second_request_waits_and_then_refuses(
        self, one_projector: CommittedAsset
    ) -> None:
        starts_at = datetime.now(UTC) + timedelta(days=30)
        ends_at = starts_at + timedelta(days=2)
        payload = BookingCreate(
            borrower_name='Pierwszy',
            starts_at=starts_at,
            ends_at=ends_at,
            lines=[BookingLineIn(item_id=one_projector.item_id)],
        )
        engine = create_async_engine(_async_url(), poolclass=NullPool)
        factory = async_sessionmaker(
            engine, class_=AsyncSession, expire_on_commit=False
        )
        first = factory()
        second = factory()
        user = UserContextDTO(
            id=one_projector.user_id, organization_id=one_projector.org_id
        )
        try:
            await service.create_booking(first, one_projector.org_id, payload, user)
            task = asyncio.create_task(
                service.create_booking(second, one_projector.org_id, payload, user)
            )
            # The second is inside the lock, not decided yet. Without the lock
            # it would already have written its own booking.
            await asyncio.sleep(0.5)
            assert not task.done(), (
                'the second booking of the same asset and window finished '
                'before the first committed — the check and the write do not '
                'share a lock'
            )
            await first.commit()
            with pytest.raises(RentalConflictError):
                await task
        finally:
            await second.rollback()
            await first.rollback()
            await first.close()
            await second.close()
            await engine.dispose()
