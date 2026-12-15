"""Reorder rules, price lists and order lines name their own organization's rows.

The product, location, supplier and unit ids are fields the client fills in,
and what is stored there is read back with the row's name. Another
organization's id is therefore refused at save, with the same answer an
unknown id gets. Shared rows — a built-in unit, a product that belongs to no
organization — stay open to everybody.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.uom import Uom, UomCategory

pytestmark = pytest.mark.integration

ORDERS = '/api/v1/purchase-orders'
RULES = f'{ORDERS}/reorder-rules'
PRICES = f'{ORDERS}/pricelist'


@pytest.fixture
def stranger_ids(
    h: ModuleTestHelper, db_session: Session, po_storage_type: StorageType
) -> dict[str, str]:
    """The id each reference field would take from the other organization."""
    org: Organization = h.create_org(
        'Stranger Buyers', ['core', 'items', 'locations', 'purchase_orders']
    )
    user = h.create_user(org, email='stranger-buyers@example.com')
    product = h.create_template(org, name='Stranger Product')
    location = h.create_storage_location(
        org, po_storage_type, user, name='Stranger Shelf'
    )
    partner = h.create_partner(org, user, name='Stranger Supplier')
    category = db_session.scalars(
        select(UomCategory).where(UomCategory.organization_id.is_(None))
    ).first()
    assert category is not None
    unit = Uom(
        organization_id=org.id,
        category_id=category.id,
        name='Stranger Unit',
        symbol='su',
    )
    db_session.add(unit)
    db_session.commit()
    return {
        'product_template_id': str(product.id),
        'location_id': str(location.id),
        'partner_id': str(partner.id),
        'preferred_partner_id': str(partner.id),
        'uom_id': str(unit.id),
    }


@pytest.fixture
def rule_body(
    po_template: ProductTemplate, po_location: StorageLocation, po_partner: Partner
) -> dict[str, Any]:
    return {
        'product_template_id': str(po_template.id),
        'location_id': str(po_location.id),
        'preferred_partner_id': str(po_partner.id),
        'min_quantity': '5',
        'max_quantity': '20',
    }


@pytest.fixture
def price_body(
    po_template: ProductTemplate, po_partner: Partner, po_uom_pcs: Uom
) -> dict[str, Any]:
    return {
        'partner_id': str(po_partner.id),
        'product_template_id': str(po_template.id),
        'uom_id': str(po_uom_pcs.id),
        'unit_price': '2.00',
        'valid_from': '2026-01-01',
    }


def _order_body(template_id: Any, uom_id: Any) -> dict[str, Any]:
    return {
        'lines': [
            {
                'product_template_id': str(template_id),
                'uom_id': str(uom_id),
                'quantity_ordered': 1,
            }
        ]
    }


def _total(client: TestClient, url: str, headers: dict[str, str]) -> int:
    response = client.get(url, headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    return int(response.json()['total'])


def _assert_refused_alike(foreign: Any, unknown: Any, code: str) -> None:
    assert foreign.status_code == status.HTTP_400_BAD_REQUEST, foreign.text
    assert foreign.json()['detail']['code'] == code
    assert unknown.status_code == foreign.status_code, unknown.text
    assert unknown.json() == foreign.json()


@pytest.mark.parametrize(
    ('field', 'code'),
    [
        ('product_template_id', 'PRODUCT_TEMPLATE_NOT_FOUND'),
        ('location_id', 'STORAGE_NOT_FOUND'),
        ('preferred_partner_id', 'PARTNER_NOT_FOUND_SUPPLIER'),
    ],
)
def test_a_new_reorder_rule_refuses_a_strangers_id(
    client: TestClient,
    po_auth_headers: dict[str, str],
    stranger_ids: dict[str, str],
    rule_body: dict[str, Any],
    field: str,
    code: str,
) -> None:
    foreign, unknown = (
        client.post(RULES, headers=po_auth_headers, json={**rule_body, field: value})
        for value in (stranger_ids[field], str(uuid.uuid4()))
    )

    _assert_refused_alike(foreign, unknown, code)
    assert _total(client, RULES, po_auth_headers) == 0


def test_a_reorder_rule_edit_refuses_a_strangers_supplier(
    client: TestClient,
    po_auth_headers: dict[str, str],
    stranger_ids: dict[str, str],
    rule_body: dict[str, Any],
) -> None:
    created = client.post(RULES, headers=po_auth_headers, json=rule_body)
    assert created.status_code == status.HTTP_201_CREATED, created.text
    url = f'{RULES}/{created.json()["id"]}'

    foreign, unknown = (
        client.patch(url, headers=po_auth_headers, json={'preferred_partner_id': value})
        for value in (stranger_ids['preferred_partner_id'], str(uuid.uuid4()))
    )

    _assert_refused_alike(foreign, unknown, 'PARTNER_NOT_FOUND_SUPPLIER')
    stored = client.get(url, headers=po_auth_headers).json()
    assert stored['preferred_partner_id'] == rule_body['preferred_partner_id']


@pytest.mark.parametrize(
    ('field', 'code'),
    [
        ('partner_id', 'PARTNER_NOT_FOUND_SUPPLIER'),
        ('product_template_id', 'PRODUCT_TEMPLATE_NOT_FOUND'),
        ('uom_id', 'UOM_NOT_FOUND'),
    ],
)
def test_a_new_price_refuses_a_strangers_id(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_partner: Partner,
    stranger_ids: dict[str, str],
    price_body: dict[str, Any],
    field: str,
    code: str,
) -> None:
    foreign, unknown = (
        client.post(PRICES, headers=po_auth_headers, json={**price_body, field: value})
        for value in (stranger_ids[field], str(uuid.uuid4()))
    )

    _assert_refused_alike(foreign, unknown, code)
    assert _total(client, f'{PRICES}/by-partner/{po_partner.id}', po_auth_headers) == 0


def test_a_price_edit_refuses_a_strangers_unit(
    client: TestClient,
    po_auth_headers: dict[str, str],
    stranger_ids: dict[str, str],
    price_body: dict[str, Any],
) -> None:
    created = client.post(PRICES, headers=po_auth_headers, json=price_body)
    assert created.status_code == status.HTTP_201_CREATED, created.text
    url = f'{PRICES}/{created.json()["id"]}'

    foreign, unknown = (
        client.patch(url, headers=po_auth_headers, json={'uom_id': value})
        for value in (stranger_ids['uom_id'], str(uuid.uuid4()))
    )

    _assert_refused_alike(foreign, unknown, 'UOM_NOT_FOUND')
    stored = client.get(url, headers=po_auth_headers).json()
    assert stored['uom_id'] == price_body['uom_id']


def test_a_new_order_refuses_a_strangers_unit(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_template: ProductTemplate,
    stranger_ids: dict[str, str],
) -> None:
    foreign, unknown = (
        client.post(
            ORDERS,
            headers=po_auth_headers,
            json=_order_body(po_template.id, value),
        )
        for value in (stranger_ids['uom_id'], uuid.uuid4())
    )

    _assert_refused_alike(foreign, unknown, 'UOM_NOT_FOUND')
    assert _total(client, ORDERS, po_auth_headers) == 0


def test_an_order_edit_refuses_a_strangers_unit_and_keeps_its_lines(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_template: ProductTemplate,
    po_uom_pcs: Uom,
    stranger_ids: dict[str, str],
) -> None:
    created = client.post(
        ORDERS,
        headers=po_auth_headers,
        json=_order_body(po_template.id, po_uom_pcs.id),
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    url = f'{ORDERS}/{created.json()["id"]}'
    before = client.get(url, headers=po_auth_headers).json()

    foreign, unknown = (
        client.patch(
            url, headers=po_auth_headers, json=_order_body(po_template.id, value)
        )
        for value in (stranger_ids['uom_id'], uuid.uuid4())
    )

    _assert_refused_alike(foreign, unknown, 'UOM_NOT_FOUND')
    assert client.get(url, headers=po_auth_headers).json() == before


def test_a_shared_product_and_a_built_in_unit_are_everybodys(
    client: TestClient,
    db_session: Session,
    po_auth_headers: dict[str, str],
    po_uom_pcs: Uom,
    rule_body: dict[str, Any],
    price_body: dict[str, Any],
) -> None:
    shared = ProductTemplate(organization_id=None, name='Shared Product')
    db_session.add(shared)
    db_session.commit()
    template = {'product_template_id': str(shared.id)}

    rule = client.post(RULES, headers=po_auth_headers, json={**rule_body, **template})
    price = client.post(
        PRICES, headers=po_auth_headers, json={**price_body, **template}
    )
    order = client.post(
        ORDERS, headers=po_auth_headers, json=_order_body(shared.id, po_uom_pcs.id)
    )

    assert rule.status_code == status.HTTP_201_CREATED, rule.text
    assert price.status_code == status.HTTP_201_CREATED, price.text
    assert order.status_code == status.HTTP_201_CREATED, order.text
