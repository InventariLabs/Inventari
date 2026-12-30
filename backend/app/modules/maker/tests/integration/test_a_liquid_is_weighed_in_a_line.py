"""A product kept in litres is weighed in a line when it says what a litre weighs.

A baker weighs water. The product states what one litre of it weighs, and a
line in grams is then read through that weight everywhere the line meets the
stock: the save, the availability check, what is missing and what is bought,
and what the run takes off the shelf and what that cost.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ShelfRow
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.modules.maker.models import MakerRecipe
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration

RECIPES = '/api/v1/maker/recipes'
ORDERS = '/api/v1/maker/production/orders'


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, f'the seed has no {symbol!r} unit'
    return uom


def _template(
    db: Session,
    org: Organization,
    name: str,
    uom: Uom,
    *,
    one_weighs: tuple[str, Uom] | None = None,
) -> ProductTemplate:
    template = ProductTemplate(
        organization_id=org.id,
        name=name,
        sku=f'SKU-{uuid.uuid4().hex[:8]}',
        uom_id=uom.id,
        weight_value=Decimal(one_weighs[0]) if one_weighs else None,
        weight_uom_id=one_weighs[1].id if one_weighs else None,
    )
    db.add(template)
    db.commit()
    db.refresh(template)
    return template


def _bread_of_water(
    client: TestClient,
    headers: dict[str, str],
    db: Session,
    org: Organization,
) -> tuple[MakerRecipe, ProductTemplate]:
    """One loaf takes 500 g of water, kept in litres, a litre weighing a kilo."""
    water = _template(db, org, 'Water', _uom(db, 'l'), one_weighs=('1', _uom(db, 'kg')))
    bread = _template(db, org, 'Bread', _uom(db, 'pcs'))
    recipe = MakerRecipe(
        organization_id=org.id,
        output_template_id=bread.id,
        name='Bread',
        batch_yield_qty=Decimal('1'),
        is_default=True,
    )
    db.add(recipe)
    db.commit()
    db.refresh(recipe)
    added = client.post(
        f'{RECIPES}/{recipe.id}/bom-lines',
        headers=headers,
        json={
            'child_template_id': str(water.id),
            'qty_per_batch': '500',
            'unit': 'g',
            'uom_id': str(_uom(db, 'g').id),
        },
    )
    assert added.status_code == 201, added.text
    return recipe, water


def _availability(client: TestClient, headers: dict[str, str], recipe_id: UUID) -> Any:
    response = client.get(
        f'{RECIPES}/{recipe_id}/availability?batches=1', headers=headers
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_the_line_is_saved_and_read_as_the_stock(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    db_session: Session,
) -> None:
    recipe, water = _bread_of_water(client, mk_auth_headers, db_session, mk_org)

    detail = client.get(f'{RECIPES}/{recipe.id}', headers=mk_auth_headers).json()

    (line,) = detail['lines']
    assert line['unit_mismatch'] is False
    # What the line's editor may offer: litres, and the weight the card states.
    assert line['stock_uom_id'] == str(water.uom_id)
    assert line['measure_uom_ids'] == [str(water.weight_uom_id)]


def test_what_is_missing_is_bought_in_litres(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    db_session: Session,
) -> None:
    recipe, _water = _bread_of_water(client, mk_auth_headers, db_session, mk_org)

    (water,) = _availability(client, mk_auth_headers, recipe.id)['ingredients']

    assert water['convertible'] is True
    assert Decimal(water['shortage']) == Decimal('500')
    assert water['uom_symbol'] == 'g'
    assert Decimal(water['to_buy']) == Decimal('0.5')
    assert water['to_buy_uom_symbol'] == 'l'


def test_a_run_takes_litres_off_the_shelf_and_costs_them(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    recipe, water = _bread_of_water(client, mk_auth_headers, db_session, mk_org)
    post_on_shelf(
        client, mk_auth_headers, water, mk_input_loc.id, '2', purchase_price='4'
    )

    availability = _availability(client, mk_auth_headers, recipe.id)
    assert availability['has_shortage'] is False
    assert Decimal(availability['max_batches']) == 4
    assert Decimal(availability['ingredients'][0]['available']) == Decimal('2000')

    created = client.post(
        ORDERS,
        headers=mk_auth_headers,
        json={
            'output_template_id': str(recipe.output_template_id),
            'planned_qty': '1',
            'output_location_id': str(mk_output_loc.id),
        },
    )
    assert created.status_code == 201, created.text
    completed = client.post(
        f'{ORDERS}/{created.json()["id"]}/complete',
        headers=mk_auth_headers,
        json={},
    )

    assert completed.status_code == 200, completed.text
    assert Decimal(completed.json()['unit_cost_snapshot']) == Decimal('2')
    db_session.expire_all()
    left = db_session.scalars(
        select(ShelfRow).where(ShelfRow.product_template_id == water.id)
    ).first()
    assert left is not None
    assert Decimal(str(left.quantity)) == Decimal('1.5')


def test_the_estimate_prices_the_grams_by_the_litre(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    db_session: Session,
) -> None:
    recipe, water = _bread_of_water(client, mk_auth_headers, db_session, mk_org)
    post_on_shelf(
        client, mk_auth_headers, water, mk_input_loc.id, '2', purchase_price='4'
    )

    cost = client.post(
        '/api/v1/maker/pricing/compute',
        headers=mk_auth_headers,
        json={
            'template_id': str(recipe.output_template_id),
            'produced_qty': '1',
            'target_margin_pct': '0',
        },
    )

    assert cost.status_code == 200, cost.text
    assert Decimal(cost.json()['total_cost']) == Decimal('2')
