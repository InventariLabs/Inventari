"""A run takes whole pieces and makes whole pieces.

A sachet of yeast is not halved: where an ingredient is counted in whole
pieces, a run that scales to a part of one takes the whole piece, and the
check, the cost and the draw agree on it. A product counted in whole pieces is
not planned as a fraction.

A line written in mass or volume asks the other question. When the product
says what one pack weighs, the recipe divides the pack and takes its share:
400 g of a 1 kg bag is 0,4 of the bag, on the check, the cost and the draw.
The whole-piece rule belongs to a line written in pieces, where nothing says
how much of the piece is used.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ShelfRow
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.modules.maker.models import BoMLine, MakerRecipe
from tests.integration._shelf import anchor_pending_records, post_on_shelf

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

ORDERS = '/api/v1/maker/production/orders'


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, f'the seed has no {symbol!r} unit'
    return uom


def _template(
    db: Session,
    org: Organization,
    name: str,
    symbol: str,
    *,
    one_weighs: tuple[str, str] | None = None,
    one_holds: tuple[str, str] | None = None,
) -> ProductTemplate:
    template = ProductTemplate(
        organization_id=org.id,
        name=name,
        sku=f'SKU-{uuid.uuid4().hex[:8]}',
        uom_id=_uom(db, symbol).id,
        weight_value=Decimal(one_weighs[0]) if one_weighs else None,
        weight_uom_id=_uom(db, one_weighs[1]).id if one_weighs else None,
        volume_value=Decimal(one_holds[0]) if one_holds else None,
        volume_uom_id=_uom(db, one_holds[1]).id if one_holds else None,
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
    **extra: Any,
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
            **extra,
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


def _bread(
    db: Session, org: Organization
) -> tuple[ProductTemplate, ProductTemplate, ProductTemplate, MakerRecipe]:
    """Two loaves take 400 g of rye and 600 g of wheat, a bag of each a kilo."""
    bread = _template(db, org, 'Bread', 'pcs')
    rye = _template(db, org, 'Rye flour', 'pack', one_weighs=('1', 'kg'))
    wheat = _template(db, org, 'Wheat flour', 'pack', one_weighs=('1', 'kg'))
    recipe = _recipe(db, org, bread, '2', [(rye, '400', 'g'), (wheat, '600', 'g')])
    return bread, rye, wheat, recipe


def _by_name(
    entries: list[dict[str, Any]], key: str = 'child_template_name'
) -> dict[str, dict[str, Any]]:
    return {entry[key]: entry for entry in entries}


def _on_shelf(db: Session, template: ProductTemplate) -> Decimal:
    db.expire_all()
    row = db.scalars(
        select(ShelfRow).where(ShelfRow.product_template_id == template.id)
    ).first()
    assert row is not None, f'{template.name} is gone from the shelf'
    return Decimal(str(row.quantity))


def _hold(
    db: Session,
    org: Organization,
    location: StorageLocation,
    *stocked: tuple[ProductTemplate, str],
) -> None:
    """A part of a pack on the shelf, as a run leaves it after drawing its share.

    The record is written directly because the manual door takes whole packs
    only; the draw writes the fraction a recipe reads.
    """
    for template, qty in stocked:
        db.add(
            Item(
                organization_id=org.id,
                name=template.name,
                template_id=template.id,
                storage_location_id=location.id,
                quantity=Decimal(qty),
            )
        )
    anchor_pending_records(db)
    db.commit()


def test_grams_of_a_weighed_pack_take_their_share_from_check_to_draw(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """400 g of a one-kilo bag is 0,4 of the bag in cost and on the shelf."""
    bread, rye, wheat, recipe = _bread(db_session, mk_org)
    post_on_shelf(
        client, mk_auth_headers, rye, mk_output_loc.id, '2', purchase_price='5.49'
    )
    post_on_shelf(
        client, mk_auth_headers, wheat, mk_output_loc.id, '3', purchase_price='4.79'
    )

    preview = _order(
        client, mk_auth_headers, bread, recipe, mk_output_loc, '2', '/preview'
    )
    created = _order(client, mk_auth_headers, bread, recipe, mk_output_loc, '2')
    assert created.status_code == 201, created.text
    closed = client.post(
        f'{ORDERS}/{created.json()["id"]}/complete', headers=mk_auth_headers, json={}
    )

    assert preview.status_code == 200, preview.text
    entries = _by_name(preview.json()['entries'])
    assert Decimal(entries['Rye flour']['consumed_qty']) == Decimal('0.4')
    assert entries['Rye flour']['unit'] == 'pack'
    assert Decimal(entries['Rye flour']['cost']) == Decimal('2.20')
    assert Decimal(entries['Wheat flour']['consumed_qty']) == Decimal('0.6')
    assert Decimal(entries['Wheat flour']['cost']) == Decimal('2.87')

    assert closed.status_code == 200, closed.text
    run = client.get(f'{ORDERS}/{created.json()["id"]}', headers=mk_auth_headers)
    lines = _by_name(run.json()['lines'])
    assert Decimal(lines['Rye flour']['consumed_qty']) == Decimal('0.4')
    assert Decimal(lines['Wheat flour']['consumed_qty']) == Decimal('0.6')
    assert _on_shelf(db_session, rye) == Decimal('1.6')
    assert _on_shelf(db_session, wheat) == Decimal('2.4')


def test_millilitres_of_a_bottled_pack_take_their_share(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """400 ml of a one-litre pack is 0,4 of the pack in cost and on the shelf."""
    pancakes = _template(db_session, mk_org, 'Pancakes', 'pcs')
    syrup = _template(db_session, mk_org, 'Syrup', 'pack', one_holds=('1', 'l'))
    recipe = _recipe(db_session, mk_org, pancakes, '1', [(syrup, '400', 'ml')])
    post_on_shelf(
        client, mk_auth_headers, syrup, mk_output_loc.id, '2', purchase_price='10'
    )

    preview = _order(
        client, mk_auth_headers, pancakes, recipe, mk_output_loc, '1', '/preview'
    )
    created = _order(client, mk_auth_headers, pancakes, recipe, mk_output_loc, '1')
    assert created.status_code == 201, created.text
    closed = client.post(
        f'{ORDERS}/{created.json()["id"]}/complete', headers=mk_auth_headers, json={}
    )

    assert preview.status_code == 200, preview.text
    entry = preview.json()['entries'][0]
    assert Decimal(entry['consumed_qty']) == Decimal('0.4')
    assert Decimal(entry['cost']) == Decimal('4.00')

    assert closed.status_code == 200, closed.text
    assert _on_shelf(db_session, syrup) == Decimal('1.6')


def test_eight_hundred_grams_cover_the_week_and_the_run_finishes(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """800 g held covers a bake of 400 and 600 g, and the run closes on it."""
    bread, rye, wheat, recipe = _bread(db_session, mk_org)
    _hold(db_session, mk_org, mk_output_loc, (rye, '0.8'), (wheat, '0.8'))

    availability = client.get(
        f'/api/v1/maker/recipes/{recipe.id}/availability',
        headers=mk_auth_headers,
        params={'batches': '1'},
    )
    created = _order(client, mk_auth_headers, bread, recipe, mk_output_loc, '2')
    assert created.status_code == 201, created.text
    closed = client.post(
        f'{ORDERS}/{created.json()["id"]}/complete', headers=mk_auth_headers, json={}
    )

    assert availability.status_code == 200, availability.text
    assert availability.json()['has_shortage'] is False
    assert all(
        Decimal(ingredient['shortage']) == 0
        for ingredient in availability.json()['ingredients']
    )

    assert closed.status_code == 200, closed.text
    assert _on_shelf(db_session, rye) == Decimal('0.4')
    assert _on_shelf(db_session, wheat) == Decimal('0.2')


def test_the_week_plan_needs_the_share_and_not_the_whole_bag(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """Two bakes need 0,8 and 1,2 packs; 1,2 and 1,4 held cover them."""
    bread, rye, wheat, recipe = _bread(db_session, mk_org)
    _hold(db_session, mk_org, mk_output_loc, (rye, '1.2'), (wheat, '1.4'))
    today = date.today()
    days = [today + timedelta(days=1), today + timedelta(days=4)]
    for day in days:
        planned = _order(
            client,
            mk_auth_headers,
            bread,
            recipe,
            mk_output_loc,
            '2',
            production_date=day.isoformat(),
        )
        assert planned.status_code == 201, planned.text

    needs = client.get(
        '/api/v1/maker/production/needs',
        headers=mk_auth_headers,
        params={'date_from': days[0].isoformat(), 'date_to': days[-1].isoformat()},
    )

    assert needs.status_code == 200, needs.text
    rows = _by_name(needs.json()['rows'], 'name')
    assert Decimal(rows['Rye flour']['needed']) == Decimal('0.8')
    assert Decimal(rows['Rye flour']['missing']) == 0
    assert Decimal(rows['Wheat flour']['needed']) == Decimal('1.2')
    assert Decimal(rows['Wheat flour']['missing']) == 0


def test_three_quarters_of_a_sachet_without_a_weight_is_a_whole_one(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """Nothing says how much of the sachet is used, so the run takes one."""
    beer, yeast, recipe = _beer(db_session, mk_org)
    post_on_shelf(client, mk_auth_headers, yeast, mk_output_loc.id, '2')

    preview = _order(
        client, mk_auth_headers, beer, recipe, mk_output_loc, '15', '/preview'
    )

    assert preview.status_code == 200, preview.text
    assert Decimal(preview.json()['entries'][0]['consumed_qty']) == 1
