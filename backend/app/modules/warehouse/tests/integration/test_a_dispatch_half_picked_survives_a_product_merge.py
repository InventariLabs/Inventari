"""A dispatch being picked when its product is merged is finished as before.

The picker's sheet still names the old label, and the goods are already in the
basket: what is held for the dispatch moves with the product.
"""

from __future__ import annotations

from datetime import date
from typing import cast
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    confirm_document,
    create_document,
)
from app.modules.warehouse.tests.integration._records import sow

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def test_the_rest_is_picked_by_the_old_label_and_leaves_the_kept_product(
    client: TestClient,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    h: ModuleTestHelper,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_partner: Partner,
    doc_source_location: StorageLocation,
    doc_target_location: StorageLocation,
    doc_template: ProductTemplate,
    doc_item: Item,
) -> None:
    kept_id = h.create_template(doc_org, name='The entry to keep').id
    sow(
        db_session,
        async_engine_fixture,
        doc_org,
        doc_template,
        doc_source_location.id,
        '20',
    )
    merged_id, label = doc_template.id, doc_template.barcode
    document = create_document(
        client,
        doc_auth_headers,
        {
            'type': 'OUT',
            'partner_id': str(doc_partner.id),
            'source_location_id': str(doc_source_location.id),
            'target_location_id': str(doc_target_location.id),
            'scheduled_date': date.today().isoformat(),
            'lines': [
                {
                    'item_id': str(doc_item.id),
                    'product_template_id': str(merged_id),
                    'expected_quantity': quantity,
                }
                for quantity in (5, 3)
            ],
        },
    )
    confirm_document(client, doc_auth_headers, document['id'])
    base = f'/api/v1/warehouse/documents/{document["id"]}'

    def post(url: str, body: dict[str, object] | None = None) -> dict[str, str]:
        response = client.post(url, headers=doc_auth_headers, json=body)
        assert response.status_code in (200, 201), response.text
        return cast(dict[str, str], response.json())

    session = f'{base}/picking/{post(f"{base}/picking/start")["id"]}'
    post(f'{session}/scan', {'barcode': label, 'quantity': 5})

    post(
        f'/api/v1/items/product-templates/{kept_id}/merge',
        {'merged_template_id': str(merged_id)},
    )

    post(f'{session}/scan', {'barcode': label, 'quantity': 3})
    before = _held(db_session, kept_id, doc_source_location.id)
    done = client.patch(f'{base}/complete', headers=doc_auth_headers).json()
    assert done['status'] == 'COMPLETED'
    db_session.expire_all()
    assert _held(db_session, kept_id, doc_source_location.id) == before - 8


def _held(db: Session, product_id: UUID, shelf: UUID) -> int:
    return int(
        db.scalar(
            select(func.sum(Item.quantity)).where(
                Item.template_id == product_id,
                Item.storage_location_id == shelf,
                Item.is_deleted.is_(False),
            )
        )
        or 0
    )
