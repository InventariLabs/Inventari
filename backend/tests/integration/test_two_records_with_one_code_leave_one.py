"""Two records made at once with one code leave one, and the other is told why.

A serial number and a record's own barcode are each checked against the
organization's live records before the insert, and the insert follows the
check, so two creates that both checked before either wrote each found the
code free. The unique index lets one row through; the other request is
answered with the sentence a create arriving a moment later gets from the
check, not with a server error.

The race is forced rather than hoped for: the check is held back until both
requests have passed it. The requests travel through the endpoint.
"""

from __future__ import annotations

import asyncio
import contextlib
import uuid
from typing import Any

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.core.testing import auth_headers_for
from app.models.item import Item
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.services.items import _create

ITEMS = '/api/v1/items'


def _hold_until_both_pass(monkeypatch: pytest.MonkeyPatch, check: str) -> None:
    """Hold each create after its uniqueness check until the other has passed it."""
    original = getattr(_create, check)
    barrier = asyncio.Barrier(2)

    async def held(*args: Any, **kwargs: Any) -> None:
        await original(*args, **kwargs)
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(barrier.wait(), timeout=2)

    monkeypatch.setattr(_create, check, held)


async def _live_records_with(column: Any, value: str, org_id: uuid.UUID) -> int:
    engine = create_async_engine(
        settings.DATABASE_URL.replace('postgresql://', 'postgresql+asyncpg://', 1),
        echo=False,
        poolclass=NullPool,
    )
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with factory() as verify:
        count = await verify.scalar(
            select(func.count())
            .select_from(Item)
            .where(
                Item.organization_id == org_id,
                column == value,
                Item.is_deleted.is_(False),
            )
        )
    await engine.dispose()
    return count or 0


def _one_won(responses: list[Response], sentence: str) -> None:
    codes = sorted(r.status_code for r in responses)
    assert codes == [201, 400], [r.text for r in responses]
    loser = next(r for r in responses if r.status_code == 400)
    assert sentence in loser.json()['detail']['message'], loser.text


@pytest.mark.integration
@pytest.mark.asyncio
class TestTwoCreatesOfOneCode:
    async def test_one_serial_number_ends_on_one_record(
        self,
        real_async_db_session: AsyncSession,
        real_async_client: AsyncClient,
        async_test_user: User,
        async_test_storage_location: StorageLocation,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        await real_async_db_session.commit()
        serial = f'SN-{uuid.uuid4().hex[:10]}'
        _hold_until_both_pass(monkeypatch, '_ensure_serial_unique_async')

        async def create() -> Response:
            return await real_async_client.post(
                ITEMS,
                json={
                    'name': 'Cordless drill',
                    'quantity': 1,
                    'location_id': str(async_test_storage_location.id),
                    'serial_number': serial,
                },
                headers=auth_headers_for(async_test_user),
            )

        responses = await asyncio.gather(create(), create())

        _one_won(list(responses), f'Serial number already exists: {serial}')
        org_id = async_test_user.organization_id
        assert org_id is not None
        assert await _live_records_with(Item.serial_number, serial, org_id) == 1

    async def test_one_barcode_of_its_own_ends_on_one_record(
        self,
        real_async_db_session: AsyncSession,
        real_async_client: AsyncClient,
        async_test_user: User,
        async_test_storage_location: StorageLocation,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """A code that stays on the record: its product carries another one."""
        await real_async_db_session.commit()
        headers = auth_headers_for(async_test_user)
        location = str(async_test_storage_location.id)
        product_code = f'PRD-{uuid.uuid4().hex[:10]}'
        one_off = f'ONE-{uuid.uuid4().hex[:10]}'
        seeded = await real_async_client.post(
            ITEMS,
            json={
                'name': 'Code holder',
                'quantity': 1,
                'location_id': location,
                'barcode': product_code,
            },
            headers=headers,
        )
        assert seeded.status_code == 201, seeded.text
        _hold_until_both_pass(monkeypatch, '_ensure_barcode_unique_async')

        async def create() -> Response:
            return await real_async_client.post(
                ITEMS,
                json={
                    'name': 'Code holder',
                    'quantity': 1,
                    'location_id': location,
                    'barcode': one_off,
                },
                headers=headers,
            )

        responses = await asyncio.gather(create(), create())

        _one_won(list(responses), f'Barcode already in use: {one_off}')
        org_id = async_test_user.organization_id
        assert org_id is not None
        assert await _live_records_with(Item.barcode, one_off, org_id) == 1
