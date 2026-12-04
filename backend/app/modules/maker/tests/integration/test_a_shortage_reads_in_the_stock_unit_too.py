"""A run states each ingredient in one unit, its shortage included.

A run lists what it takes in the ingredient's stock unit, while a shortage is
counted in the unit of the recipe line. The shortage therefore also carries its
figures in the stock unit, so the run can read both in one.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.modules.maker.models import MakerRecipe

pytestmark = pytest.mark.integration

RECIPES = '/api/v1/maker/recipes'
ORDERS = '/api/v1/maker/production/orders'


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, f'the seed has no {symbol!r} unit'
    return uom


def _template(db: Session, org: Organization, name: str, uom: Uom) -> ProductTemplate:
    template = ProductTemplate(
        organization_id=org.id,
        name=name,
        sku=f'SKU-{uuid.uuid4().hex[:8]}',
        uom_id=uom.id,
    )
    db.add(template)
    db.commit()
    db.refresh(template)
    return template


def _short_run(
    client: TestClient,
    headers: dict[str, str],
    db: Session,
    org: Organization,
    location: StorageLocation,
    *,
    line_unit: str,
) -> Any:
    """A draft taking 18 of *line_unit* of salt kept in kilograms, none held."""
    salt = _template(db, org, 'Salt', _uom(db, 'kg'))
    sausage = _template(db, org, 'Sausage', _uom(db, 'pcs'))
    recipe = MakerRecipe(
        organization_id=org.id,
        output_template_id=sausage.id,
        name='Sausage',
        batch_yield_qty=Decimal('1'),
        is_default=True,
    )
    db.add(recipe)
    db.commit()
    db.refresh(recipe)
    line = client.post(
        f'{RECIPES}/{recipe.id}/bom-lines',
        headers=headers,
        json={
            'child_template_id': str(salt.id),
            'qty_per_batch': '18',
            'unit': line_unit,
            'uom_id': str(_uom(db, line_unit).id),
        },
    )
    assert line.status_code == 201, line.text
    created = client.post(
        ORDERS,
        headers=headers,
        json={
            'output_template_id': str(sausage.id),
            'recipe_id': str(recipe.id),
            'planned_qty': '1',
            'output_location_id': str(location.id),
            'confirm_shortage': True,
        },
    )
    assert created.status_code == 201, created.text
    return created.json()


def test_a_line_in_grams_is_also_told_in_kilograms(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    order = _short_run(
        client, mk_auth_headers, db_session, mk_org, mk_output_loc, line_unit='g'
    )

    refused = client.post(
        f'{ORDERS}/{order["id"]}/complete', headers=mk_auth_headers, json={}
    )
    shown = client.get(f'{ORDERS}/{order["id"]}', headers=mk_auth_headers).json()

    assert refused.status_code == 422, refused.text
    for short in (
        refused.json()['detail']['shortages'][0],
        shown['shortage_items'][0],
    ):
        assert short['uom_symbol'] == 'g'
        assert Decimal(short['shortage']) == Decimal('18')
        in_stock = short['in_stock_unit']
        assert in_stock['uom_symbol'] == 'kg'
        assert Decimal(in_stock['needed']) == Decimal('0.018')
        assert Decimal(in_stock['available']) == 0
        assert Decimal(in_stock['shortage']) == Decimal('0.018')


def test_a_line_in_the_stock_unit_has_one_reading(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    order = _short_run(
        client, mk_auth_headers, db_session, mk_org, mk_output_loc, line_unit='kg'
    )

    shown = client.get(f'{ORDERS}/{order["id"]}', headers=mk_auth_headers).json()

    assert shown['shortage_items'][0]['in_stock_unit'] is None
