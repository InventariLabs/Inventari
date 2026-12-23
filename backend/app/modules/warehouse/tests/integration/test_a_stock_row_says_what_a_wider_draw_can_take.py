"""A stock row states what its batch and its shelf hold, not only its record."""

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._records import hold, sow


@pytest.mark.integration
def test_every_row_states_its_batch_and_shelf_totals(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    doc_org: Organization,
    doc_source_location: StorageLocation,
) -> None:
    """A summed row names no batch, so no client can add one up from the rows."""
    flour = ProductTemplate(organization_id=doc_org.id, name='Rye flour', sku='RF-1')
    db_session.add(flour)
    db_session.flush()
    lot = StockLot(organization_id=doc_org.id, product_template_id=flour.id, name='L-1')
    db_session.add(lot)
    db_session.flush()
    shelf = doc_source_location.id
    for quantity, lot_id in ((3, lot.id), (2, lot.id), (4, None)):
        sow(
            db_session,
            async_engine_fixture,
            doc_org,
            flour,
            shelf,
            quantity,
            lot_id=lot_id,
        )

    def rows(**flags: str) -> list[dict[str, Any]]:
        response = client.get(
            '/api/v1/warehouse/product-search',
            headers=doc_auth_headers,
            params={'q': 'rye flour', 'location_id': str(shelf), **flags},
        )
        assert response.status_code == 200, response.text
        found: list[dict[str, Any]] = response.json()
        return found

    def figure(row: dict[str, Any], key: str) -> Decimal | None:
        return None if row[key] is None else Decimal(str(row[key]))

    for row in rows():
        assert figure(row, 'shelf_quantity') == 9
        assert figure(row, 'batchless_quantity') == 4
        assert figure(row, 'lot_quantity') == (5 if row['batch_number'] else None)

    merged = rows(merge='true')
    assert [row['merged'] for row in merged] == [True]
    assert figure(merged[0], 'shelf_quantity') == 9
    assert figure(merged[0], 'lot_quantity') is None

    hold(db_session, async_engine_fixture, flour, shelf, '8')
    for row in rows():
        assert figure(row, 'shelf_quantity') == 1
        assert figure(row, 'batchless_quantity') in (0, 1)
