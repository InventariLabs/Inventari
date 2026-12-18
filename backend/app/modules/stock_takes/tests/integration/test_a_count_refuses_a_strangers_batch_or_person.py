"""A counted row names a batch and an assignee of its own organization.

``lot_id`` and ``assignee_id`` are fields of the count payload. The batch id
travels on to the records and movements when the count closes, and both are
read back through the row, so another organization's id is refused with the
same answer an unknown id gets.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.stock_lot import StockLot
from app.models.user import User
from app.modules.stock_takes.models import StockTake, StockTakeItem, StockTakeStatus

pytestmark = pytest.mark.integration

_MODULES = ['core', 'items', 'locations', 'categories', 'stock_takes']
_REFERENCES = [
    ('lot_id', 'STOCK_LOT_NOT_FOUND'),
    ('assignee_id', 'USER_NOT_FOUND'),
]


def _member_and_batch(h: ModuleTestHelper, name: str) -> tuple[User, StockLot]:
    org: Organization = h.create_org(name, _MODULES)
    user = h.create_user(org, email=f'{name.lower()}@example.com')
    product = h.create_template(org, name=f'{name} Goods')
    batch = StockLot(
        organization_id=org.id, product_template_id=product.id, name=f'{name} batch'
    )
    h.db.add(batch)
    h.db.commit()
    return user, batch


@pytest.fixture
def own(h: ModuleTestHelper) -> tuple[User, StockLot]:
    return _member_and_batch(h, 'Counting')


@pytest.fixture
def stranger_ids(h: ModuleTestHelper) -> dict[str, str]:
    user, batch = _member_and_batch(h, 'Stranger')
    return {'lot_id': str(batch.id), 'assignee_id': str(user.id)}


@pytest.fixture
def headers(h: ModuleTestHelper, own: tuple[User, StockLot]) -> dict[str, str]:
    return h.get_auth_headers(own[0])


@pytest.fixture
def row(
    h: ModuleTestHelper, db_session: Session, own: tuple[User, StockLot]
) -> StockTakeItem:
    """The one uncounted row of a count under way."""
    user, _batch = own
    org = db_session.get(Organization, user.organization_id)
    assert org is not None
    storage_type = h.create_storage_type(
        'Warehouse', 'WAREHOUSE', organization_id=org.id
    )
    location = h.create_storage_location(org, storage_type, user, name='Aisle A')
    stock_take = StockTake(
        user_id=user.id,
        organization_id=org.id,
        storage_location_id=location.id,
        name='Aisle count',
        status=StockTakeStatus.IN_PROGRESS,
    )
    db_session.add(stock_take)
    db_session.flush()
    item = StockTakeItem(
        stock_take_id=stock_take.id, item_name='Goods', system_quantity=Decimal('10')
    )
    db_session.add(item)
    db_session.commit()
    return item


def _count(
    client: TestClient,
    headers: dict[str, str],
    row: StockTakeItem,
    door: str,
    fields: dict[str, Any],
) -> Any:
    items = f'/api/v1/stock-takes/{row.stock_take_id}/items'
    body = {'counted_quantity': 8, **fields}
    if door == 'one row':
        return client.patch(f'{items}/{row.id}/count', headers=headers, json=body)
    return client.patch(
        f'{items}/bulk-count', headers=headers, json=[{'item_id': str(row.id), **body}]
    )


@pytest.mark.parametrize(('field', 'code'), _REFERENCES)
@pytest.mark.parametrize('door', ['one row', 'bulk'])
def test_a_count_refuses_a_strangers_id_like_an_unknown_one(
    client: TestClient,
    db_session: Session,
    headers: dict[str, str],
    row: StockTakeItem,
    stranger_ids: dict[str, str],
    door: str,
    field: str,
    code: str,
) -> None:
    foreign, unknown = (
        _count(client, headers, row, door, {field: value})
        for value in (stranger_ids[field], str(uuid.uuid4()))
    )

    assert foreign.status_code == status.HTTP_400_BAD_REQUEST, foreign.text
    assert foreign.json()['detail']['code'] == code
    assert unknown.status_code == foreign.status_code, unknown.text
    assert unknown.json() == foreign.json()
    db_session.refresh(row)
    assert getattr(row, field) is None
    assert row.counted_quantity is None


@pytest.mark.parametrize('door', ['one row', 'bulk'])
def test_a_count_names_its_own_batch_and_member(
    client: TestClient,
    db_session: Session,
    headers: dict[str, str],
    row: StockTakeItem,
    own: tuple[User, StockLot],
    door: str,
) -> None:
    user, batch = own

    response = _count(
        client,
        headers,
        row,
        door,
        {'lot_id': str(batch.id), 'assignee_id': str(user.id)},
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    db_session.refresh(row)
    assert (row.lot_id, row.assignee_id) == (batch.id, user.id)
