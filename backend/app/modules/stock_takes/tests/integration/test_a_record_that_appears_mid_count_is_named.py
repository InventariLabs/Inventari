"""A record that appears on a counted shelf mid-count waits for the close.

A production run that finishes while a count is open puts the rest of its
batch on the shelf as a new record. The count's list was frozen when it
opened, so the new record is not on it. Counting the batch's whole weight
into the row that was on the list then writes that weight onto the row's
record and leaves the new record untouched beside it: the batch ends holding
both.

The close names every record standing in the counted places without a row,
with its batch and quantity, before anything is written. Adding the record
to the count and counting what belongs to it separately is the counter's
answer; the batch then ends holding what was counted.
"""

from __future__ import annotations

from decimal import Decimal
from typing import cast
from uuid import UUID

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.stock_quants_from_records import stock_quants_from_records
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.stock_takes.models import StockTake, StockTakeStatus
from tests.integration._shelf import put_on_shelf, run_in_async_session

pytestmark = pytest.mark.integration


@pytest.fixture
def org(db_session: Session) -> Organization:
    return ModuleTestHelper(db_session).create_org(
        'Mid-count Record Org',
        ['core', 'items', 'locations', 'categories', 'stock_takes'],
    )


@pytest.fixture
def user(db_session: Session, org: Organization) -> User:
    return ModuleTestHelper(db_session).create_user(org, email='mid-count@example.com')


@pytest.fixture
def headers(db_session: Session, user: User) -> dict[str, str]:
    return ModuleTestHelper(db_session).get_auth_headers(user)


@pytest.fixture
def location(db_session: Session, org: Organization, user: User) -> StorageLocation:
    helper = ModuleTestHelper(db_session)
    storage_type = helper.create_storage_type(
        'Warehouse', 'WAREHOUSE', organization_id=org.id
    )
    return helper.create_storage_location(
        org, storage_type, user, name='Counted Cold Store'
    )


@pytest.fixture
def template(db_session: Session, org: Organization) -> ProductTemplate:
    helper = ModuleTestHelper(db_session)
    return helper.create_template(org, name='Sausage', uom_id=helper.get_uom('kg').id)


def _put(
    db_session: Session,
    engine: AsyncEngine,
    keeper: User,
    template: ProductTemplate,
    location_id: UUID,
    quantity: str,
    lot_id: UUID | None = None,
) -> Item:
    """One record on the shelf, through the items service, as a run makes it."""
    db_session.commit()

    async def _work(session: AsyncSession) -> UUID:
        record = await put_on_shelf(
            session,
            keeper,
            template,
            location_id,
            Decimal(quantity),
            lot_id=lot_id,
        )
        return record.id

    item_id = run_in_async_session(engine, _work)
    db_session.expire_all()
    item = db_session.get(Item, item_id)
    assert item is not None
    return item


def _run_cycle_count(
    client: TestClient,
    headers: dict[str, str],
    location_id: UUID,
    *,
    name: str,
    scope: str = 'all',
    scope_filter: dict[str, str] | None = None,
    sample_size: int | None = None,
) -> dict[str, object]:
    """A generated count, opened the way a schedule opens it."""
    payload: dict[str, object] = {
        'name': name,
        'frequency': 'monthly',
        'scope': scope,
        'location_id': str(location_id),
    }
    if scope_filter is not None:
        payload['scope_filter'] = scope_filter
    if sample_size is not None:
        payload['sample_size'] = sample_size
    created = client.post(
        '/api/v1/stock-takes/cycle-count-schedules',
        headers=headers,
        json=payload,
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    opened = client.post(
        f'/api/v1/stock-takes/cycle-count-schedules/{created.json()["id"]}/run',
        headers=headers,
    )
    assert opened.status_code == status.HTTP_201_CREATED, opened.text
    return cast(dict[str, object], opened.json())


def _count_every_row(
    client: TestClient, headers: dict[str, str], stock_take_id: str
) -> None:
    """Count each row as the record holds it, leaving the shelf as it is."""
    rows = client.get(f'/api/v1/stock-takes/{stock_take_id}/items', headers=headers)
    assert rows.status_code == status.HTTP_200_OK, rows.text
    for row in rows.json()['items']:
        counted = client.patch(
            f'/api/v1/stock-takes/{stock_take_id}/items/{row["id"]}/count',
            headers=headers,
            json={'counted_quantity': row['system_quantity']},
        )
        assert counted.status_code == status.HTTP_200_OK, counted.text


def _on_hand(
    db_session: Session, template_id: UUID, location_id: UUID, lot_id: UUID
) -> Decimal:
    """What the batch holds on the counted shelf, read from the records."""
    db_session.expire_all()
    row = db_session.execute(
        select(stock_quants_from_records.c.quantity).where(
            stock_quants_from_records.c.product_template_id == template_id,
            stock_quants_from_records.c.storage_location_id == location_id,
            stock_quants_from_records.c.lot_id == lot_id,
        )
    ).one()
    return Decimal(str(row[0]))


def test_the_close_names_the_new_record_and_the_batch_ends_as_counted(
    client: TestClient,
    headers: dict[str, str],
    db_session: Session,
    org: Organization,
    user: User,
    location: StorageLocation,
    template: ProductTemplate,
    async_engine_fixture: AsyncEngine,
) -> None:
    lot = StockLot(
        organization_id=org.id,
        product_template_id=template.id,
        name='06.12/2',
    )
    db_session.add(lot)
    db_session.flush()

    stored = _put(
        db_session,
        async_engine_fixture,
        user,
        template,
        location.id,
        '1.1',
        lot.id,
    )

    opened = client.post(
        '/api/v1/stock-takes',
        headers=headers,
        json={'name': 'Cold store before the fair', 'location_id': str(location.id)},
    )
    assert opened.status_code == status.HTTP_201_CREATED, opened.text
    stock_take_id = opened.json()['id']
    rows = client.get(f'/api/v1/stock-takes/{stock_take_id}/items', headers=headers)
    assert rows.status_code == status.HTTP_200_OK, rows.text
    [row] = [
        entry for entry in rows.json()['items'] if entry['item_id'] == str(stored.id)
    ]

    # The run finishes while the shelf is being counted and puts the rest of
    # the batch beside the portion the count expected.
    counted_by_the_run = _put(
        db_session,
        async_engine_fixture,
        user,
        template,
        location.id,
        '1.25',
        lot.id,
    )

    counted = client.patch(
        f'/api/v1/stock-takes/{stock_take_id}/items/{row["id"]}/count',
        headers=headers,
        json={'counted_quantity': '2.35'},
    )
    assert counted.status_code == status.HTTP_200_OK, counted.text

    refused = client.post(
        f'/api/v1/stock-takes/{stock_take_id}/complete',
        headers=headers,
        json={'apply_adjustments': True},
    )

    assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
    detail = refused.json()['detail']
    assert detail['code'] == 'STOCK_TAKE_RECORDS_OUTSIDE_LIST'
    [outside] = detail['outside_items']
    assert outside['item_id'] == str(counted_by_the_run.id)
    assert outside['batch'] == '06.12/2'
    assert Decimal(outside['quantity']) == Decimal('1.25')

    # Nothing was written: both records hold what they held and the count is
    # still open.
    db_session.expire_all()
    stored_record = db_session.get(Item, stored.id)
    run_record = db_session.get(Item, counted_by_the_run.id)
    open_count = db_session.get(StockTake, UUID(stock_take_id))
    assert stored_record is not None and stored_record.quantity == Decimal('1.1')
    assert run_record is not None and run_record.quantity == Decimal('1.25')
    assert open_count is not None
    assert open_count.status == StockTakeStatus.IN_PROGRESS

    # The counter adds the record to the count, where it waits with no number,
    # and says none of the batch belongs to it separately.
    added = client.post(
        f'/api/v1/stock-takes/{stock_take_id}/items',
        headers=headers,
        json={'item_id': str(counted_by_the_run.id)},
    )
    assert added.status_code == status.HTTP_201_CREATED, added.text
    added_row = added.json()
    assert added_row['counted_quantity'] is None
    assert Decimal(added_row['system_quantity']) == Decimal('1.25')
    assert added_row['lot_name'] == '06.12/2'
    detail = client.get(f'/api/v1/stock-takes/{stock_take_id}', headers=headers)
    [shown] = [
        entry
        for entry in detail.json()['items']
        if entry['item_id'] == str(counted_by_the_run.id)
    ]
    assert shown['lot_name'] == '06.12/2'
    assert shown['uom_symbol'] == 'kg'
    assert Decimal(shown['system_quantity']) == Decimal('1.25')
    assert shown['counted_quantity'] is None

    counted_added = client.patch(
        f'/api/v1/stock-takes/{stock_take_id}/items/{added_row["id"]}/count',
        headers=headers,
        json={'counted_quantity': '0'},
    )
    assert counted_added.status_code == status.HTTP_200_OK, counted_added.text

    closed = client.post(
        f'/api/v1/stock-takes/{stock_take_id}/complete',
        headers=headers,
        json={'apply_adjustments': True},
    )
    assert closed.status_code == status.HTTP_200_OK, closed.text
    assert _on_hand(db_session, template.id, location.id, lot.id) == Decimal('2.35')


def test_a_close_that_posts_nothing_names_the_record_too(
    client: TestClient,
    headers: dict[str, str],
    db_session: Session,
    user: User,
    location: StorageLocation,
    template: ProductTemplate,
    async_engine_fixture: AsyncEngine,
) -> None:
    """A close claims the shelf even when it posts no difference."""
    _put(db_session, async_engine_fixture, user, template, location.id, '2')
    opened = client.post(
        '/api/v1/stock-takes',
        headers=headers,
        json={'name': 'Close without posting', 'location_id': str(location.id)},
    )
    assert opened.status_code == status.HTTP_201_CREATED, opened.text
    stock_take_id = opened.json()['id']
    rows = client.get(f'/api/v1/stock-takes/{stock_take_id}/items', headers=headers)
    [row] = rows.json()['items']
    counted = client.patch(
        f'/api/v1/stock-takes/{stock_take_id}/items/{row["id"]}/count',
        headers=headers,
        json={'counted_quantity': '2'},
    )
    assert counted.status_code == status.HTTP_200_OK, counted.text

    arrived = _put(db_session, async_engine_fixture, user, template, location.id, '3')

    refused = client.post(
        f'/api/v1/stock-takes/{stock_take_id}/complete',
        headers=headers,
        json={'apply_adjustments': False},
    )

    assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
    [outside] = refused.json()['detail']['outside_items']
    assert outside['item_id'] == str(arrived.id)
    assert Decimal(outside['quantity']) == Decimal('3')


def test_a_category_count_does_not_name_another_categorys_record(
    client: TestClient,
    headers: dict[str, str],
    db_session: Session,
    org: Organization,
    user: User,
    location: StorageLocation,
    template: ProductTemplate,
    async_engine_fixture: AsyncEngine,
) -> None:
    """A count that set out for one category is complete without the rest."""
    counted = _put(db_session, async_engine_fixture, user, template, location.id, '2')
    other = _put(db_session, async_engine_fixture, user, template, location.id, '3')
    counted_category = Category(organization_id=org.id, name='Counted category')
    other_category = Category(organization_id=org.id, name='Other category')
    db_session.add_all([counted_category, other_category])
    db_session.flush()
    counted.category_id = counted_category.id
    other.category_id = other_category.id
    db_session.commit()

    stock_take = _run_cycle_count(
        client,
        headers,
        location.id,
        name='One category',
        scope='category',
        scope_filter={
            'storage_location_id': str(location.id),
            'category_id': str(counted_category.id),
        },
    )
    _count_every_row(client, headers, str(stock_take['id']))

    closed = client.post(
        f'/api/v1/stock-takes/{stock_take["id"]}/complete',
        headers=headers,
        json={'apply_adjustments': True},
    )

    assert closed.status_code == status.HTTP_200_OK, closed.text
    db_session.expire_all()
    untouched = db_session.get(Item, other.id)
    assert untouched is not None
    assert untouched.quantity == Decimal('3')


def test_a_sampled_count_does_not_name_records_outside_its_sample(
    client: TestClient,
    headers: dict[str, str],
    db_session: Session,
    user: User,
    location: StorageLocation,
    template: ProductTemplate,
    async_engine_fixture: AsyncEngine,
) -> None:
    """A count of a sample is complete without the records it did not pick."""
    _put(db_session, async_engine_fixture, user, template, location.id, '2')
    _put(db_session, async_engine_fixture, user, template, location.id, '3')

    stock_take = _run_cycle_count(
        client,
        headers,
        location.id,
        name='One of two',
        sample_size=1,
    )
    _count_every_row(client, headers, str(stock_take['id']))

    closed = client.post(
        f'/api/v1/stock-takes/{stock_take["id"]}/complete',
        headers=headers,
        json={'apply_adjustments': True},
    )

    assert closed.status_code == status.HTTP_200_OK, closed.text
