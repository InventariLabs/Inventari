"""The demo's waiting link order keeps what the customer sent.

The seller's order detail shows the incoming-order view and the refusal sheet
only when the order carries ``asked``, which a real link submission writes. The
seeded link order has to return it on the detail the screen reads.
"""

from __future__ import annotations

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import auth_headers_for
from app.modules.sales.models import SalesOrder
from tests.integration._demo_world import ids, seeded_organization

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def test_the_demo_link_order_detail_returns_what_was_asked(
    client: TestClient, demo_world, db_session: Session
) -> None:
    payload = demo_world('org-120', seeded_organization(items=120))
    org_id, admin_id = ids(payload)
    order = (
        db_session.query(SalesOrder)
        .filter(
            SalesOrder.organization_id == org_id,
            SalesOrder.origin == 'link',
        )
        .one()
    )
    expected_lines = [
        (str(line.id), str(line.product_template_id), f'{line.quantity:.3f}')
        for line in order.lines
    ]
    expected_total = (
        f'{sum((line.line_gross for line in order.lines), Decimal("0")):.2f}'
    )
    expected_date = order.promised_date.isoformat()

    response = client.get(
        f'/api/v1/sales/orders/{order.id}', headers=auth_headers_for(admin_id)
    )

    assert response.status_code == 200, response.text
    asked = response.json()['asked']
    assert asked is not None
    assert asked['wanted_date'] == expected_date
    assert asked['total_gross'] == expected_total
    assert [
        (line['line_id'], line['product_template_id'], line['quantity'])
        for line in asked['lines']
    ] == expected_lines
