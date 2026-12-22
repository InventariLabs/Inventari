"""To do reads the reorder shortages and the expected deliveries together.

Each round adds, for a product of its own, a pick face below its minimum with
stock of a batch on the reserve rack, and a confirmed order due today. Three
rounds and nine are answered with the same number of statements.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.modules.purchase_orders.models import (
    PurchaseOrder,
    PurchaseOrderLine,
    ReorderRule,
)
from tests.integration._query_count import read_todo
from tests.integration._shelf import put_on_shelf, run_in_async_session, shelf_keeper

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def test_more_reorder_rules_cost_to_do_no_more_statements(
    client: TestClient,
    po_auth_headers: dict[str, str],
    h: ModuleTestHelper,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    po_org: Any,
    po_user: Any,
    po_partner: Any,
    po_location: StorageLocation,
) -> None:
    def _shelf(name: str, **settings: Any) -> StorageLocation:
        location = StorageLocation(
            organization_id=po_org.id,
            name=name,
            parent_id=po_location.id,
            created_by=po_user.id,
            settings=settings or None,
        )
        db_session.add(location)
        db_session.commit()
        return location

    reserve = _shelf('Reserve', is_reserve=True)

    def _round(number: int) -> None:
        product = h.create_template(po_org, name=f'Part {number}', sku=f'PT-{number}')
        pick = _shelf(f'Pick {number}')
        lot = StockLot(
            organization_id=po_org.id,
            product_template_id=product.id,
            name=f'LOT-{number}',
        )
        db_session.add(lot)
        db_session.add(
            ReorderRule(
                organization_id=po_org.id,
                product_template_id=product.id,
                storage_location_id=pick.id,
                min_quantity=Decimal('10'),
                max_quantity=Decimal('20'),
                safety_stock=Decimal('0'),
                preferred_partner_id=po_partner.id,
            )
        )
        order = PurchaseOrder(
            organization_id=po_org.id,
            number=f'PO/{number}',
            status='CONFIRMED',
            partner_id=po_partner.id,
            scheduled_date=date.today(),
            created_by=po_user.id,
        )
        order.lines = [
            PurchaseOrderLine(
                product_template_id=product.id,
                name=product.name,
                quantity_ordered=Decimal('1'),
            )
        ]
        db_session.add(order)
        db_session.commit()

        async def _stock(session: AsyncSession) -> None:
            keeper = await shelf_keeper(session, po_org.id)
            await put_on_shelf(session, keeper, product, reserve.id, 20, lot_id=lot.id)

        run_in_async_session(async_engine_fixture, _stock)

    for number in range(3):
        _round(number)
    read_todo(client, po_auth_headers, async_engine_fixture, date.today())
    three, first = read_todo(
        client, po_auth_headers, async_engine_fixture, date.today()
    )

    for number in range(3, 9):
        _round(number)
    nine, second = read_todo(
        client, po_auth_headers, async_engine_fixture, date.today()
    )

    for body, rounds in ((first, 3), (second, 9)):
        kinds = [item['kind'] for item in body['work_items']['items']]
        assert {kind: kinds.count(kind) for kind in set(kinds)} == {
            'expected_delivery': rounds,
            'replenish': rounds,
        }
    assert nine == three
