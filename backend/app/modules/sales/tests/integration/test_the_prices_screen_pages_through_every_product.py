"""The Prices screen pages through the whole catalogue and reports its count."""

from __future__ import annotations

from collections.abc import Iterator
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.modules.sales.models import SalesBasePrice

from ._scene import API

pytestmark = pytest.mark.integration

#: More products than the table once loaded at most.
_CATALOGUE = 501


@pytest.fixture
def catalogue(db_session: Session, sales_org: Organization) -> list[ProductTemplate]:
    products = [
        ProductTemplate(organization_id=sales_org.id, name=f'Bulk product {index:03d}')
        for index in range(_CATALOGUE)
    ]
    db_session.add_all(products)
    db_session.commit()
    return products


@pytest.fixture
def statements(async_engine_fixture: AsyncEngine) -> Iterator[list[str]]:
    """The statements the request ran."""
    seen: list[str] = []

    def record(*args: Any) -> None:
        seen.append(args[2])

    engine = async_engine_fixture.sync_engine
    event.listen(engine, 'before_cursor_execute', record)
    yield seen
    event.remove(engine, 'before_cursor_execute', record)


class TestThePricesScreenPagesThroughEveryProduct:
    def test_the_price_table_reports_every_product_and_serves_each_page(
        self,
        client: TestClient,
        headers: dict[str, str],
        catalogue: list[ProductTemplate],
    ) -> None:
        first = client.get(
            f'{API}/prices',
            headers=headers,
            params={'scope': 'base', 'limit': 100, 'offset': 0},
        )
        assert first.status_code == 200, first.text
        body = first.json()
        assert body['total'] >= _CATALOGUE
        assert len(body['items']) == 100
        assert body['has_more'] is True
        second = client.get(
            f'{API}/prices',
            headers=headers,
            params={'scope': 'base', 'limit': 100, 'offset': 100},
        )
        assert second.status_code == 200, second.text
        assert len(second.json()['items']) == 100
        assert {row['product_template_id'] for row in body['items']}.isdisjoint(
            {row['product_template_id'] for row in second.json()['items']}
        )

    def test_a_page_resolves_the_prices_of_its_own_products_only(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        catalogue: list[ProductTemplate],
        statements: list[str],
    ) -> None:
        # Every product priced: resolving a price reads its tax rate, so a
        # table that priced the whole catalogue for one page ran hundreds.
        db_session.add_all(
            [
                SalesBasePrice(
                    organization_id=sales_org.id,
                    product_template_id=product.id,
                    price=Decimal('1.00'),
                )
                for product in catalogue
            ]
        )
        db_session.commit()
        statements.clear()

        page = client.get(
            f'{API}/prices',
            headers=headers,
            params={'scope': 'base', 'limit': 10, 'offset': 490},
        )

        assert page.status_code == 200, page.text
        body = page.json()
        assert body['total'] >= _CATALOGUE
        assert len(body['items']) == 10
        assert all(row['price'] is not None for row in body['items'])
        assert len(statements) < 100, len(statements)
