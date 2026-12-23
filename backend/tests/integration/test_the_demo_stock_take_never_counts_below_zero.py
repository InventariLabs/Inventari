"""The demo's closed count is short on two shelves, and it takes its figures
from whatever the food seed stocked there. A shelf holding one piece cannot be
two short: the report would tell a visitor that somebody counted -1.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

import pytest
from sqlalchemy.orm import Session

from app.models import Item, StorageLocation
from app.modules.stock_takes.models import StockTake, StockTakeItem
from seed_demo_data import _create_stock_take_demo
from tests.integration._demo_world import ids, seeded_organization

pytestmark = pytest.mark.integration


@pytest.fixture
def seeded(demo_world) -> tuple[uuid.UUID, ...]:
    """An organization seeded with every module, and its administrator."""
    return ids(demo_world('org-120', seeded_organization(items=120)))


def test_a_shelf_with_one_piece_left_is_not_counted_below_zero(
    db_session: Session, seeded: tuple[uuid.UUID, ...]
) -> None:
    org_id, admin_id = seeded[0], seeded[1]
    for take in db_session.query(StockTake).filter_by(organization_id=org_id):
        db_session.delete(take)
    dry_goods = db_session.query(StorageLocation.id).filter_by(
        organization_id=org_id, name='Dry Goods'
    )
    shelves = db_session.query(StorageLocation.id).filter(
        StorageLocation.parent_id.in_(dry_goods)
    )
    db_session.query(Item).filter(Item.storage_location_id.in_(shelves)).update(
        {Item.quantity: Decimal('1')}
    )
    db_session.commit()

    assert _create_stock_take_demo(db_session, org_id, admin_id) == 1

    lines = (
        db_session.query(StockTakeItem)
        .join(StockTake)
        .filter(StockTake.organization_id == org_id)
        .all()
    )
    assert min(line.counted_quantity for line in lines) == 0
    assert all(
        bool(line.is_discrepancy) == (line.counted_quantity != line.system_quantity)
        for line in lines
    )
