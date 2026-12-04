"""A run takes whole pieces and makes whole pieces.

A sachet of yeast is not halved: where an ingredient is counted in whole
pieces, a run that scales to a part of one takes the whole piece, and the
check, the cost and the draw agree on it. A product counted in whole pieces is
not planned as a fraction.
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
from app.modules.maker.models import BoMLine, MakerRecipe
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration

ORDERS = '/api/v1/maker/production/orders'


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, f'the seed has no {symbol!r} unit'
    return uom


def _template(
    db: Session, org: Organization, name: str, symbol: str
) -> ProductTemplate:
    template = ProductTemplate(
        organization_id=org.id,
        name=name,
        sku=f'SKU-{uuid.uuid4().hex[:8]}',
        uom_id=_uom(db, symbol).id,
    )
    db.add(template)
    db.commit()
    db.refresh(template)
    return template


def _recipe(
    db: Session,
    org: Organization,
    output: ProductTemplate,
    batch: str,
    lines: list[tuple[ProductTemplate, str, str]],
) -> MakerRecipe:
    recipe = MakerRecipe(
        organization_id=org.id,
        output_template_id=output.id,
        name=output.name,
        batch_yield_qty=Decimal(batch),
        is_default=True,
    )
    db.add(recipe)
    db.flush()
    for child, qty, symbol in lines:
        db.add(
            BoMLine(
                organization_id=org.id,
                recipe_id=recipe.id,
                parent_template_id=output.id,
                child_template_id=child.id,
                qty_per_batch=Decimal(qty),
                unit=symbol,
                uom_id=_uom(db, symbol).id,
            )
        )
    db.commit()
    db.refresh(recipe)
    return recipe


def _beer(
    db: Session, org: Organization
) -> tuple[ProductTemplate, ProductTemplate, MakerRecipe]:
    """20 l of beer take one sachet of yeast."""
    beer = _template(db, org, 'Beer', 'l')
    yeast = _template(db, org, 'Yeast', 'pack')
    return beer, yeast, _recipe(db, org, beer, '20', [(yeast, '1', 'pack')])


def _order(
    client: TestClient,
    headers: dict[str, str],
    output: ProductTemplate,
    recipe: MakerRecipe,
    location: StorageLocation,
    qty: str,
    path: str = '',
) -> Any:
    return client.post(
        f'{ORDERS}{path}',
        headers=headers,
        json={
            'output_template_id': str(output.id),
            'recipe_id': str(recipe.id),
            'planned_qty': qty,
            'output_location_id': str(location.id),
            'confirm_shortage': True,
        },
    )


def test_thirty_litres_take_two_sachets_from_check_to_draw(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    beer, yeast, recipe = _beer(db_session, mk_org)
    post_on_shelf(client, mk_auth_headers, yeast, mk_output_loc.id, '5')

    preview = _order(
        client, mk_auth_headers, beer, recipe, mk_output_loc, '30', '/preview'
    )
    created = _order(client, mk_auth_headers, beer, recipe, mk_output_loc, '30')
    assert created.status_code == 201, created.text
    closed = client.post(
        f'{ORDERS}/{created.json()["id"]}/complete', headers=mk_auth_headers, json={}
    )

    assert preview.status_code == 200, preview.text
    assert Decimal(preview.json()['entries'][0]['consumed_qty']) == 2
    assert Decimal(preview.json()['ingredients'][0]['needed']) == 2
    assert closed.status_code == 200, closed.text
    run = client.get(f'{ORDERS}/{created.json()["id"]}', headers=mk_auth_headers)
    assert Decimal(run.json()['lines'][0]['consumed_qty']) == 2


def test_one_sachet_is_one_short_of_thirty_litres(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    beer, yeast, recipe = _beer(db_session, mk_org)
    post_on_shelf(client, mk_auth_headers, yeast, mk_output_loc.id, '1.0')

    created = _order(client, mk_auth_headers, beer, recipe, mk_output_loc, '30')

    assert created.status_code == 201, created.text
    short = created.json()['shortage_items'][0]
    assert Decimal(short['needed']) == 2
    assert Decimal(short['shortage']) == 1


def test_two_halves_reached_two_ways_take_one_piece(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """The step is the ingredient's, over every line that takes it."""
    cake = _template(db_session, mk_org, 'Cake', 'kg')
    filling = _template(db_session, mk_org, 'Filling', 'kg')
    egg = _template(db_session, mk_org, 'Egg', 'pcs')
    _recipe(db_session, mk_org, filling, '1', [(egg, '0.5', 'pcs')])
    recipe = _recipe(
        db_session, mk_org, cake, '1', [(egg, '0.5', 'pcs'), (filling, '1', 'kg')]
    )
    post_on_shelf(client, mk_auth_headers, egg, mk_output_loc.id, '3')

    preview = _order(
        client, mk_auth_headers, cake, recipe, mk_output_loc, '1', '/preview'
    )

    assert preview.status_code == 200, preview.text
    entries = preview.json()['entries']
    assert sum(Decimal(entry['consumed_qty']) for entry in entries) == 1


def test_the_list_of_needs_asks_for_whole_sachets(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    beer, _yeast, recipe = _beer(db_session, mk_org)
    created = _order(client, mk_auth_headers, beer, recipe, mk_output_loc, '30')
    assert created.status_code == 201, created.text

    needs = client.get(
        '/api/v1/maker/production/needs',
        headers=mk_auth_headers,
        params={'order_id': created.json()['id']},
    )

    assert needs.status_code == 200, needs.text
    assert Decimal(needs.json()['rows'][0]['needed']) == 2


@pytest.mark.parametrize('path', ['', '/preview'])
def test_half_a_piece_of_output_is_not_planned(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
    path: str,
) -> None:
    soap = _template(db_session, mk_org, 'Soap', 'pcs')
    oil = _template(db_session, mk_org, 'Oil', 'g')
    recipe = _recipe(db_session, mk_org, soap, '13', [(oil, '600', 'g')])

    answer = _order(client, mk_auth_headers, soap, recipe, mk_output_loc, '19.5', path)

    assert answer.status_code == 400, answer.text
    assert answer.json()['detail']['code'] == 'UOM_QUANTITY_REQUIRES_WHOLE_NUMBER'


def test_a_draft_is_not_resized_to_half_a_piece(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    soap = _template(db_session, mk_org, 'Soap', 'pcs')
    oil = _template(db_session, mk_org, 'Oil', 'g')
    recipe = _recipe(db_session, mk_org, soap, '13', [(oil, '600', 'g')])
    created = _order(client, mk_auth_headers, soap, recipe, mk_output_loc, '13')
    assert created.status_code == 201, created.text

    answer = client.patch(
        f'{ORDERS}/{created.json()["id"]}',
        headers=mk_auth_headers,
        json={'planned_qty': '19.5'},
    )

    assert answer.status_code == 400, answer.text
    assert answer.json()['detail']['code'] == 'UOM_QUANTITY_REQUIRES_WHOLE_NUMBER'
