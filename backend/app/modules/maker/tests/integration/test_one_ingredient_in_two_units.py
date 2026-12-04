"""One product written in two units is one need, in one unit.

A sourdough bread takes rye flour on its own line in kilograms and, inside its
starter, in grams. Every reader of the plan — availability, the batch count,
the shortage list, the run list, completion — adds the two as the same flour
converted, never as bare numbers. The starter line itself is read in its own
unit against what the starter recipe yields, and the multi-level view shows
the starter's ingredients as the bread takes them.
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

from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.modules.maker.models import BoMLine, MakerRecipe
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration

API = '/api/v1/maker'


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, f'the seed has no {symbol!r} unit'
    return uom


def _template(
    db: Session, org: Organization, name: str, uom_id: UUID
) -> ProductTemplate:
    template = ProductTemplate(
        organization_id=org.id,
        name=name,
        sku=f'SKU-{uuid.uuid4().hex[:8]}',
        uom_id=uom_id,
    )
    db.add(template)
    db.commit()
    db.refresh(template)
    return template


def _recipe(
    db: Session,
    org: Organization,
    output: ProductTemplate,
    batch_yield: str,
    lines: list[tuple[ProductTemplate, str, Uom]],
    *,
    fresh: tuple[UUID, ...] = (),
) -> MakerRecipe:
    recipe = MakerRecipe(
        organization_id=org.id,
        output_template_id=output.id,
        name=f'{output.name} formula',
        batch_yield_qty=Decimal(batch_yield),
        is_default=True,
    )
    db.add(recipe)
    db.commit()
    for child, qty, uom in lines:
        db.add(
            BoMLine(
                organization_id=org.id,
                recipe_id=recipe.id,
                parent_template_id=output.id,
                child_template_id=child.id,
                qty_per_batch=Decimal(qty),
                uom_id=uom.id,
                unit=uom.symbol,
                make_fresh=child.id in fresh,
            )
        )
    db.commit()
    db.refresh(recipe)
    return recipe


class _Sourdough:
    """Bread (20 pcs): a starter, 2 kg rye flour, 7 l water.

    The starter yields 1000 g from 450 g rye flour and 450 ml water. Flour is
    kept in kilograms, water in litres, the starter in grams. One batch of
    bread takes *starter_line* of starter.
    """

    def __init__(
        self,
        db: Session,
        org: Organization,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        *,
        flour: str,
        starter_line: tuple[str, str] = ('2000', 'g'),
        fresh: bool = False,
    ) -> None:
        self.client = client
        self.headers = headers
        kg, g, litre, ml, pcs = (_uom(db, s) for s in ('kg', 'g', 'l', 'ml', 'pcs'))
        self.flour = _template(db, org, 'Rye flour', kg.id)
        self.water = _template(db, org, 'Water', litre.id)
        self.starter = _template(db, org, 'Rye starter', g.id)
        self.bread = _template(db, org, 'Sourdough bread', pcs.id)
        _recipe(
            db,
            org,
            self.starter,
            '1000',
            [(self.flour, '450', g), (self.water, '450', ml)],
        )
        qty, symbol = starter_line
        self.recipe = _recipe(
            db,
            org,
            self.bread,
            '20',
            [
                (self.starter, qty, _uom(db, symbol)),
                (self.flour, '2', kg),
                (self.water, '7', litre),
            ],
            fresh=(self.starter.id,) if fresh else (),
        )
        post_on_shelf(client, headers, self.flour, shelf.id, flour, purchase_price='3')
        post_on_shelf(client, headers, self.water, shelf.id, '500', purchase_price='1')

    def availability(self, **params: str) -> dict[str, Any]:
        response = self.client.get(
            f'{API}/recipes/{self.recipe.id}/availability',
            headers=self.headers,
            params=params,
        )
        assert response.status_code == 200, response.text
        return dict(response.json())

    def draft(self, shelf: StorageLocation) -> str:
        created = self.client.post(
            f'{API}/production/orders',
            headers=self.headers,
            json={
                'output_template_id': str(self.bread.id),
                'planned_qty': '20',
                'output_location_id': str(shelf.id),
                'confirm_shortage': True,
            },
        )
        assert created.status_code == 201, created.text
        return str(created.json()['id'])


def _row(rows: list[dict[str, Any]], template: ProductTemplate) -> dict[str, Any]:
    (row,) = [r for r in rows if r['child_template_id'] == str(template.id)]
    return row


def _stated(row: dict[str, Any], field: str) -> tuple[Decimal, str]:
    return Decimal(str(row[field])), row['uom_symbol']


def test_the_sheet_adds_the_starters_flour_to_the_breads_in_one_unit(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    db_session: Session,
) -> None:
    bakery = _Sourdough(
        db_session, mk_org, client, mk_auth_headers, mk_input_loc, flour='2.1'
    )

    result = bakery.availability(batches='1')

    # 0.9 kg in the starter and 2 kg in the bread, against 2.1 kg on hand.
    flour = _row(result['ingredients'], bakery.flour)
    assert _stated(flour, 'needed') == (Decimal('2.9'), 'kg')
    assert Decimal(str(flour['shortage'])) == Decimal('0.8')
    water = _row(result['ingredients'], bakery.water)
    assert _stated(water, 'needed') == (Decimal('7.9'), 'l')
    assert result['has_shortage'] is True
    assert Decimal(str(result['max_batches'])) == 0


def test_the_batch_count_reads_the_converted_need(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    db_session: Session,
) -> None:
    bakery = _Sourdough(
        db_session, mk_org, client, mk_auth_headers, mk_input_loc, flour='6'
    )

    assert Decimal(str(bakery.availability()['max_batches'])) == 2


def test_the_run_list_and_completion_agree_the_run_is_short(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    bakery = _Sourdough(
        db_session, mk_org, client, mk_auth_headers, mk_input_loc, flour='2.1'
    )
    order_id = bakery.draft(mk_output_loc)

    listed = client.get(f'{API}/production/orders', headers=mk_auth_headers)
    refused = client.post(
        f'{API}/production/orders/{order_id}/complete', headers=mk_auth_headers
    )

    assert listed.status_code == 200, listed.text
    (order,) = [o for o in listed.json()['items'] if o['id'] == order_id]
    assert order['shortage_count'] == 1
    assert refused.status_code == 422, refused.text
    (short,) = refused.json()['detail']['shortages']
    assert short['child_template_id'] == str(bakery.flour.id)
    assert _stated(short, 'needed') == (Decimal('2.9'), 'kg')


def test_a_starter_made_fresh_is_planned_as_one_flour_need(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    bakery = _Sourdough(
        db_session,
        mk_org,
        client,
        mk_auth_headers,
        mk_input_loc,
        flour='2.1',
        fresh=True,
    )
    order_id = bakery.draft(mk_output_loc)

    detail = client.get(f'{API}/production/orders/{order_id}', headers=mk_auth_headers)

    assert detail.status_code == 200, detail.text
    (short,) = detail.json()['coverage_items']
    assert short['child_template_id'] == str(bakery.flour.id)
    assert _stated(short, 'needed') == (Decimal('2.9'), 'kg')


def test_a_starter_line_in_kilograms_takes_the_starter_recipe_in_grams(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    db_session: Session,
) -> None:
    bakery = _Sourdough(
        db_session,
        mk_org,
        client,
        mk_auth_headers,
        mk_input_loc,
        flour='2.1',
        starter_line=('2', 'kg'),
    )

    result = bakery.availability(batches='1')

    flour = _row(result['ingredients'], bakery.flour)
    assert _stated(flour, 'needed') == (Decimal('2.9'), 'kg')


def test_the_multi_level_view_shows_the_starter_as_the_bread_takes_it(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    db_session: Session,
) -> None:
    bakery = _Sourdough(
        db_session,
        mk_org,
        client,
        mk_auth_headers,
        mk_input_loc,
        flour='2.1',
        starter_line=('2', 'kg'),
    )

    response = client.get(f'{API}/bom/tree/{bakery.bread.id}', headers=mk_auth_headers)

    assert response.status_code == 200, response.text
    children = response.json()['root']['children']
    (starter,) = [
        c for c in children if c['line']['child_template_id'] == str(bakery.starter.id)
    ]
    taken = {
        c['line']['child_template_id']: (
            Decimal(str(c['line']['qty_taken'])),
            c['line']['unit'],
        )
        for c in starter['children']
    }
    assert taken == {
        str(bakery.flour.id): (Decimal('900'), 'g'),
        str(bakery.water.id): (Decimal('900'), 'ml'),
    }
    # The bread's own lines are what the bread takes as written.
    assert Decimal(str(starter['line']['qty_taken'])) == Decimal('2')
