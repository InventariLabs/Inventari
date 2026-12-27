"""Two products made one keep the kept product's low-stock rule on a shelf.

An order line the merged product's rule asked for then names the rule that
stays; a rule on a shelf only the merged product had one for moves.
"""

from __future__ import annotations

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.audit_log import AuditLog
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.user import User
from app.modules.purchase_orders.models import (
    PurchaseOrder,
    PurchaseOrderLine,
    ReorderRule,
)

pytestmark = pytest.mark.integration


def test_the_kept_rule_stays_and_order_lines_name_it(
    client: TestClient,
    db_session: Session,
    h: ModuleTestHelper,
    po_org: Organization,
    po_user: User,
    po_auth_headers: dict[str, str],
    po_location: StorageLocation,
    po_storage_type: StorageType,
) -> None:
    other = h.create_storage_location(po_org, po_storage_type, po_user, name='Shop')
    kept = h.create_template(po_org, name='Gloves', sku='GLOVES-1')
    merged = h.create_template(po_org, name='Work gloves', sku='GLOVES-2')
    rules = {
        name: ReorderRule(
            organization_id=po_org.id,
            product_template_id=product.id,
            storage_location_id=shelf.id,
            max_quantity=Decimal(maximum),
        )
        for name, product, shelf, maximum in (
            ('kept', kept, po_location, 10),
            ('same shelf', merged, po_location, 20),
            ('own shelf', merged, other, 30),
        )
    }
    order = PurchaseOrder(
        organization_id=po_org.id, number='PO-MERGE-1', created_by=po_user.id
    )
    db_session.add_all([*rules.values(), order])
    db_session.flush()
    line = PurchaseOrderLine(
        purchase_order_id=order.id,
        product_template_id=merged.id,
        name='Work gloves',
        quantity_ordered=Decimal(5),
        source_reorder_rule_id=rules['same shelf'].id,
    )
    db_session.add(line)
    db_session.commit()
    kept_id, line_id = kept.id, line.id
    ids = {name: rule.id for name, rule in rules.items()}

    response = client.post(
        f'/api/v1/items/product-templates/{kept_id}/merge',
        headers=po_auth_headers,
        json={'merged_template_id': str(merged.id)},
    )

    assert response.status_code == 200, response.text
    db_session.expire_all()
    left = db_session.scalars(
        select(ReorderRule).where(ReorderRule.organization_id == po_org.id)
    )
    assert {(rule.id, rule.product_template_id) for rule in left} == {
        (ids['kept'], kept_id),
        (ids['own shelf'], kept_id),
    }
    moved = db_session.get(PurchaseOrderLine, line_id)
    assert moved is not None
    assert (moved.product_template_id, moved.source_reorder_rule_id) == (
        kept_id,
        ids['kept'],
    )
    # The dropped rule can still be read in the journal.
    journal = db_session.scalars(
        select(AuditLog).where(
            AuditLog.target_id == kept_id, AuditLog.action == 'UPDATE'
        )
    ).one()
    [dropped] = journal.meta_data['merged_rows_dropped']  # type: ignore[index]
    assert (dropped['table'], dropped['id']) == (
        'po_reorder_rules',
        str(ids['same shelf']),
    )
