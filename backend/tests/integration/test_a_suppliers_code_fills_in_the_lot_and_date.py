"""A scan of a supplier's GS1 code says the lot and the date, and they are saved.

The answer carries what the code states besides the product; adding from the
scan writes the lot on the record. A lot already on record with another date
is asked about, as it is when goods are received.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any
from urllib.parse import quote
from uuid import uuid4

import pytest
from fastapi import status
from httpx import AsyncClient, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.testing import auth_headers_for
from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.organization import Organization
from app.models.stock_lot import StockLot
from app.models.stock_move import StockMove
from app.models.storage_location import LocationUsage, StorageLocation
from app.models.user import User

pytestmark = [
    pytest.mark.integration,
    pytest.mark.usefixtures('frozen_clock'),
    pytest.mark.asyncio,
]

GTIN = '9506000134352'
CARTON = '19506000134359'
DIGITAL_LINK = f'https://id.gs1.org/01/0{GTIN}/10/AB12?17=271231'
NOTHING_STATED = {'expiry_date': None, 'lot_name': None, 'lot_unclear': False}
AB12 = {'expiry_date': '2027-12-31', 'lot_name': 'AB12', 'lot_unclear': False}


@pytest.fixture
async def org(real_async_db_session: AsyncSession) -> Organization:
    org = Organization(name='Pantry', enabled_modules=['core', 'items', 'locations'])
    real_async_db_session.add(org)
    await real_async_db_session.commit()
    return org


@pytest.fixture
async def user(real_async_db_session: AsyncSession, org: Organization) -> User:
    user = User(
        email=f'gs1_{uuid4().hex[:8]}@test.com',
        hashed_password='x',
        full_name='Pantry User',
        organization_id=org.id,
        role='admin',
        is_active=True,
    )
    real_async_db_session.add(user)
    await real_async_db_session.commit()
    await real_async_db_session.refresh(user)
    return user


@pytest.fixture
async def shelf(
    real_async_db_session: AsyncSession, org: Organization, user: User
) -> StorageLocation:
    shelf = StorageLocation(
        organization_id=org.id,
        created_by=user.id,
        name='Shelf',
        usage=LocationUsage.INTERNAL,
    )
    real_async_db_session.add(shelf)
    await real_async_db_session.commit()
    return shelf


async def _scan(client: AsyncClient, user: User, code: str) -> Response:
    return await client.get(
        f'/api/v1/labels/scan/{quote(code, safe="")}', headers=auth_headers_for(user)
    )


async def _add(
    client: AsyncClient,
    user: User,
    shelf: StorageLocation,
    code: str = GTIN,
    **fields: Any,
) -> Response:
    return await client.post(
        f'/api/v1/labels/scan/{quote(code, safe="")}/assign',
        headers=auth_headers_for(user),
        json={'location_id': str(shelf.id), 'name': 'Oat drink', **fields},
    )


async def _records(
    db: AsyncSession, org: Organization
) -> list[tuple[str | None, date | None, Decimal]]:
    """Every record: its lot, its date and its quantity, by the lot's name."""
    rows = await db.execute(
        select(StockLot.name, Item.expiry_date, Item.quantity)
        .select_from(Item)
        .outerjoin(StockLot, StockLot.id == Item.lot_id)
        .where(Item.organization_id == org.id, Item.is_deleted.is_(False))
        .order_by(StockLot.name.asc().nulls_last())
        .execution_options(populate_existing=True)
    )
    return [(lot, expiry, quantity) for lot, expiry, quantity in rows.all()]


def _stated(answer: dict[str, Any]) -> dict[str, Any]:
    return {key: answer[key] for key in NOTHING_STATED}


class TestTheScanSaysWhatTheCodeStates:
    @pytest.mark.parametrize(
        ('code', 'stated'),
        [
            (DIGITAL_LINK, AB12),
            (f'(01)0{GTIN}(10)AB12(17)271231', AB12),
            (
                f'https://example.com/produkty/01/0{GTIN}/10/LOT-7?15=270630',
                {**AB12, 'lot_name': 'LOT-7', 'expiry_date': '2027-06-30'},
            ),
            # The expiry wins over the best-before beside it.
            (f'(01)0{GTIN}(15)270630(17)271231(10)AB12', AB12),
            (
                f'010{GTIN}10AB1217271231',
                {'expiry_date': None, 'lot_name': None, 'lot_unclear': True},
            ),
            (f'https://id.gs1.org/01/0{GTIN}', NOTHING_STATED),
            (GTIN, NOTHING_STATED),
        ],
        ids=[
            'digital-link',
            'bracketed',
            'best-before',
            'expiry-over-best-before',
            'lot-with-no-end',
            'gtin-only',
            'plain-ean',
        ],
    )
    @pytest.mark.parametrize('on_a_shelf', [False, True])
    async def test_a_code_is_read_whole(
        self,
        code: str,
        stated: dict[str, Any],
        on_a_shelf: bool,
        real_async_client: AsyncClient,
        user: User,
        shelf: StorageLocation,
    ) -> None:
        if on_a_shelf:
            assert (await _add(real_async_client, user, shelf)).is_success

        scanned = await _scan(real_async_client, user, code)

        assert scanned.status_code == status.HTTP_200_OK, scanned.text
        answer = scanned.json()
        assert answer['label_code'] == GTIN
        assert answer['status'] == ('product_stock' if on_a_shelf else 'unassigned')
        assert _stated(answer) == stated

    async def test_a_carton_is_still_no_product(
        self, real_async_client: AsyncClient, user: User
    ) -> None:
        scanned = await _scan(
            real_async_client, user, f'https://id.gs1.org/01/{CARTON}/10/AB12?17=271231'
        )

        assert scanned.status_code == status.HTTP_404_NOT_FOUND
        detail = scanned.json()['detail']
        assert (detail['carton'], detail['product_code']) == (True, None)


class TestTheLotIsSaved:
    async def test_a_new_product_opens_the_lot_and_the_movement_names_it(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        user: User,
        shelf: StorageLocation,
    ) -> None:
        added = await _add(
            real_async_client,
            user,
            shelf,
            lot_name=' AB12 ',
            expiry_date='2027-12-31',
        )

        assert added.status_code == status.HTTP_200_OK, added.text
        lot = (
            await real_async_db_session.scalars(
                select(StockLot).where(StockLot.organization_id == org.id)
            )
        ).one()
        assert (lot.name, lot.expiry_date) == ('AB12', date(2027, 12, 31))
        moved = await real_async_db_session.scalars(
            select(StockMove.lot_id).where(StockMove.organization_id == org.id)
        )
        assert list(moved) == [lot.id]

    async def test_a_pack_of_the_lot_adds_to_it_and_another_stays_apart(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        user: User,
        shelf: StorageLocation,
    ) -> None:
        dated = {'expiry_date': '2027-12-31'}
        for fields in (
            {'lot_name': 'AB12', **dated},
            {'lot_name': 'AB12', **dated},
            {'lot_name': 'CD34', **dated},
            dated,
            dated,
        ):
            added = await _add(real_async_client, user, shelf, **fields)
            assert added.is_success, added.text

        day = date(2027, 12, 31)
        assert await _records(real_async_db_session, org) == [
            ('AB12', day, Decimal('2')),
            ('CD34', day, Decimal('1')),
            (None, day, Decimal('2')),
        ]

    @pytest.mark.parametrize(
        'fields',
        [{}, {'expiry_date': '2027-02-01', 'expiry_suggested': True}],
        ids=['no-date', 'only-a-proposed-date'],
    )
    async def test_a_known_lot_gives_its_date_to_a_pack_that_states_none(
        self,
        fields: dict[str, Any],
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        user: User,
        shelf: StorageLocation,
    ) -> None:
        await _add(
            real_async_client,
            user,
            shelf,
            lot_name='AB12',
            expiry_date='2027-12-31',
        )

        added = await _add(real_async_client, user, shelf, lot_name='AB12', **fields)

        assert added.is_success, added.text
        assert await _records(real_async_db_session, org) == [
            ('AB12', date(2027, 12, 31), Decimal('2'))
        ]

    @pytest.mark.parametrize(
        ('chosen', 'rejected'),
        [('2027-12-31', '2027-06-30'), ('2027-06-30', '2027-12-31')],
        ids=['keep', 'change'],
    )
    async def test_another_date_for_a_known_lot_is_asked_about(
        self,
        chosen: str,
        rejected: str,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        user: User,
        shelf: StorageLocation,
    ) -> None:
        await _add(
            real_async_client,
            user,
            shelf,
            lot_name='AB12',
            expiry_date='2027-12-31',
        )

        refused = await _add(
            real_async_client,
            user,
            shelf,
            lot_name='AB12',
            expiry_date='2027-06-30',
        )

        assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
        detail = refused.json()['detail']
        assert detail['code'] == 'LOT_EXPIRY_CONFLICT'
        assert detail['lines'] == [
            {
                'product': 'Oat drink',
                'lot_name': 'AB12',
                'expiry_date': '2027-06-30',
                'known_expiry_date': '2027-12-31',
            }
        ]
        assert await _records(real_async_db_session, org) == [
            ('AB12', date(2027, 12, 31), Decimal('1'))
        ]

        answered = await _add(
            real_async_client,
            user,
            shelf,
            lot_name='AB12',
            expiry_date=chosen,
            rejected_expiry_date=rejected,
        )

        assert answered.is_success, answered.text
        assert await _records(real_async_db_session, org) == [
            ('AB12', date.fromisoformat(chosen), Decimal('2'))
        ]
        logged = await real_async_db_session.scalars(
            select(AuditLog).where(
                AuditLog.organization_id == org.id,
                AuditLog.target_type == 'stock_lot',
            )
        )
        assert len(list(logged)) == 1
