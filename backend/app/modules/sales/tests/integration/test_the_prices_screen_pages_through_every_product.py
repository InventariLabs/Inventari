"""The Prices screen pages through the whole catalogue and reports its count."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.models.product_template import ProductTemplate

from ._scene import API

pytestmark = pytest.mark.integration


class TestThePricesScreenPagesThroughEveryProduct:
    def test_the_price_table_reports_every_product_and_serves_each_page(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
    ) -> None:
        db_session.add_all(
            [
                ProductTemplate(
                    organization_id=sales_org.id,
                    name=f'Bulk product {index:03d}',
                )
                for index in range(501)
            ]
        )
        db_session.commit()
        first = client.get(
            f'{API}/prices',
            headers=headers,
            params={'scope': 'base', 'limit': 100, 'offset': 0},
        )
        assert first.status_code == 200, first.text
        body = first.json()
        assert body['total'] >= 501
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
