"""A receipt speaks of its own organization's orders, and no others.

``source_po_line_id`` is a field the client fills in, and the scoped session
filters the tables it reads, not the foreign keys a request body stores. A
member of one organization could therefore save a receipt naming another
organization's order line and, on completing or cancelling it, rewrite the
quantity that line shows as received.

Two doors close it: the document line is refused at save, with the same
answer an unknown order line gets, and the recalculation that follows a
completed or cancelled document reads only the lines of the organization it
runs for.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.purchase_orders._service_po_completion import (
    recalculate_po_quantities,
)
from app.modules.purchase_orders.models import PurchaseOrderLine
from app.modules.warehouse.tests.integration._documents import create_document
from tests.integration._shelf import run_in_async_session

pytestmark = pytest.mark.integration

ORDERS = '/api/v1/purchase-orders'
DOCUMENTS = '/api/v1/warehouse/documents'
_ORG_MODULES = [
    'core',
    'items',
    'locations',
    'categories',
    'warehouse',
    'purchase_orders',
]


@pytest.fixture
def stranger_org(h: ModuleTestHelper) -> Organization:
    return h.create_org('Stranger Purchasing', _ORG_MODULES)


@pytest.fixture
def stranger_user(h: ModuleTestHelper, stranger_org: Organization) -> Any:
    return h.create_user(stranger_org, email='stranger-purchasing@example.com')


@pytest.fixture
def stranger_headers(h: ModuleTestHelper, stranger_user: Any) -> dict[str, str]:
    return h.get_auth_headers(stranger_user)


@pytest.fixture
def stranger_partner(
    h: ModuleTestHelper, stranger_org: Organization, stranger_user: Any
) -> Partner:
    return h.create_partner(stranger_org, stranger_user, name='Stranger Supplier')


@pytest.fixture
def stranger_template(
    h: ModuleTestHelper, stranger_org: Organization
) -> ProductTemplate:
    return h.create_template(
        stranger_org, name='Stranger Product', sku='PO-STRANGER-001'
    )


def _confirmed_line(
    client: TestClient,
    headers: dict[str, str],
    *,
    partner_id: Any,
    template_id: Any,
    quantity: int = 10,
) -> str:
    """A confirmed order's only line id, created in the caller's organization."""
    created = client.post(
        ORDERS,
        headers=headers,
        json={
            'partner_id': str(partner_id),
            'lines': [
                {
                    'product_template_id': str(template_id),
                    'quantity_ordered': quantity,
                    'unit_price': '2.00',
                }
            ],
        },
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    confirmed = client.post(f'{ORDERS}/{created.json()["id"]}/confirm', headers=headers)
    assert confirmed.status_code == status.HTTP_200_OK, confirmed.text
    return cast(str, confirmed.json()['lines'][0]['id'])


def _receipt_body(
    *,
    partner_id: Any,
    location_id: Any,
    template_id: Any,
    po_line_id: Any,
) -> dict[str, Any]:
    return {
        'type': 'IN',
        'partner_id': str(partner_id),
        'target_location_id': str(location_id),
        'lines': [
            {
                'product_template_id': str(template_id),
                'expected_quantity': '1',
                'source_po_line_id': str(po_line_id),
            }
        ],
    }


class TestAReceiptRefusesAForeignOrderLineAtSave:
    def test_a_strangers_order_line_is_refused_like_an_unknown_one(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        po_partner: Partner,
        po_template: ProductTemplate,
        po_location: StorageLocation,
        stranger_headers: dict[str, str],
        stranger_partner: Partner,
        stranger_template: ProductTemplate,
    ) -> None:
        stranger_line_id = _confirmed_line(
            client,
            stranger_headers,
            partner_id=stranger_partner.id,
            template_id=stranger_template.id,
        )

        foreign = client.post(
            DOCUMENTS,
            headers=po_auth_headers,
            json=_receipt_body(
                partner_id=po_partner.id,
                location_id=po_location.id,
                template_id=po_template.id,
                po_line_id=stranger_line_id,
            ),
        )
        unknown = client.post(
            DOCUMENTS,
            headers=po_auth_headers,
            json=_receipt_body(
                partner_id=po_partner.id,
                location_id=po_location.id,
                template_id=po_template.id,
                po_line_id=uuid.uuid4(),
            ),
        )

        assert foreign.status_code == status.HTTP_400_BAD_REQUEST, foreign.text
        assert unknown.status_code == status.HTTP_400_BAD_REQUEST, unknown.text
        assert (
            foreign.json()['detail']['code']
            == unknown.json()['detail']['code']
            == 'PO_LINE_NOT_FOUND'
        )
        assert 'Stranger' not in foreign.text

    def test_the_organizations_own_order_line_still_saves(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        po_partner: Partner,
        po_template: ProductTemplate,
        po_location: StorageLocation,
    ) -> None:
        own_line_id = _confirmed_line(
            client,
            po_auth_headers,
            partner_id=po_partner.id,
            template_id=po_template.id,
        )
        create_document(
            client,
            po_auth_headers,
            _receipt_body(
                partner_id=po_partner.id,
                location_id=po_location.id,
                template_id=po_template.id,
                po_line_id=own_line_id,
            ),
        )


class TestRecalculationStaysInsideItsOrganization:
    def test_completing_for_one_organization_leaves_a_strangers_line_alone(
        self,
        client: TestClient,
        db_session: Session,
        async_engine_fixture: Any,
        po_org: Organization,
        stranger_headers: dict[str, str],
        stranger_partner: Partner,
        stranger_template: ProductTemplate,
    ) -> None:
        stranger_line_id = _confirmed_line(
            client,
            stranger_headers,
            partner_id=stranger_partner.id,
            template_id=stranger_template.id,
        )
        line = db_session.get(PurchaseOrderLine, uuid.UUID(stranger_line_id))
        assert line is not None
        line.quantity_received = Decimal('4')
        db_session.commit()

        run_in_async_session(
            async_engine_fixture,
            lambda db: recalculate_po_quantities(
                db, po_org.id, [uuid.UUID(stranger_line_id)]
            ),
        )

        db_session.expire_all()
        again = db_session.get(PurchaseOrderLine, uuid.UUID(stranger_line_id))
        assert again is not None
        assert again.quantity_received == Decimal('4')
