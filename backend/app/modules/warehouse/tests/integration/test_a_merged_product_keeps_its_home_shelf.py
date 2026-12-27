"""Two products made one go on being put away on the kept product's shelf.

Of two rules of one product the newer wins, so the merged product's newer rule
would move the kept product's home.
"""

from __future__ import annotations

from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.warehouse.home_shelf_service import _product_rule_async
from tests.integration._shelf import run_in_async_session

pytestmark = pytest.mark.integration


@pytest.mark.parametrize('kept_has_a_home', [True, False])
def test_the_kept_products_home_wins_over_a_newer_one(
    client: TestClient,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    h: ModuleTestHelper,
    doc_org: Organization,
    doc_user: User,
    doc_auth_headers: dict[str, str],
    kept_has_a_home: bool,
) -> None:
    kept = h.create_template(doc_org, name='Basmati')
    merged = h.create_template(doc_org, name='Basmati rice')
    kind = h.create_storage_type('Warehouse', 'WAREHOUSE')

    def home(product: ProductTemplate, name: str) -> UUID:
        shelf: StorageLocation = h.create_storage_location(
            doc_org, kind, doc_user, name=name
        )
        made = client.post(
            '/api/v1/warehouse/putaway-rules',
            headers=doc_auth_headers,
            json={
                'product_template_id': str(product.id),
                'target_location_id': str(shelf.id),
            },
        )
        assert made.status_code == 201, made.text
        return UUID(made.json()['id'])

    expected = home(kept, 'Old home') if kept_has_a_home else None
    newer = home(merged, 'Newer home')
    org_id, kept_id = doc_org.id, kept.id

    response = client.post(
        f'/api/v1/items/product-templates/{kept_id}/merge',
        headers=doc_auth_headers,
        json={'merged_template_id': str(merged.id)},
    )
    assert response.status_code == 200, response.text

    rule = run_in_async_session(
        async_engine_fixture, lambda db: _product_rule_async(db, org_id, kept_id)
    )
    assert rule is not None
    assert rule.id == (expected or newer)
