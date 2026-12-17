"""A sales line sells in the product's own unit, not a unit the API sends beside it."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from tests.integration._shelf import put_on_shelf, run_in_async_session, shelf_keeper

from ._scene import place, stock_line

pytestmark = pytest.mark.integration


class TestASalesLineUsesTheProductsUnit:
    def test_a_line_in_another_unit_than_the_stock_unit_is_refused(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        syrup.uom_id = h.get_uom('kg').id
        db_session.commit()

        async def _put(session: AsyncSession) -> None:
            keeper = await shelf_keeper(session, sales_org.id)
            await put_on_shelf(session, keeper, syrup, shelf.id, Decimal('2'))

        run_in_async_session(async_engine_fixture, _put)
        db_session.expire_all()

        gram = h.get_uom('g')
        response = place(
            client,
            headers,
            customer,
            [stock_line(syrup, '500', uom_id=str(gram.id))],
        )
        assert response.status_code == 400, response.text
        assert response.json()['detail']['code'] == 'SALES_LINE_UNIT_NOT_PRODUCT'
