"""One run's total and its unit cost are one figure on every screen.

The run page, the batch record and the recipe history all read the same run.
A total assembled from the ingredient lines has to equal the total stated
above them when the formula adds no other cost, and a unit cost is the one
the run closed at — not a second division of an already rounded total.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_valuation_layer import StockValuationLayer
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
    db: Session,
    org: Organization,
    name: str,
    *,
    uom_id: UUID | None = None,
) -> ProductTemplate:
    template = ProductTemplate(
        organization_id=org.id,
        name=f'{name} {uuid.uuid4().hex[:6]}',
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
    *,
    batch_yield_qty: str,
    lines: list[tuple[ProductTemplate, str]],
) -> MakerRecipe:
    recipe = MakerRecipe(
        organization_id=org.id,
        output_template_id=output.id,
        name='One total',
        batch_yield_qty=Decimal(batch_yield_qty),
        is_default=True,
        consumption_rule='ALLOW',
    )
    db.add(recipe)
    db.flush()
    for child, qty in lines:
        child_uom = db.get(Uom, child.uom_id) if child.uom_id else None
        db.add(
            BoMLine(
                organization_id=org.id,
                recipe_id=recipe.id,
                parent_template_id=output.id,
                child_template_id=child.id,
                qty_per_batch=Decimal(qty),
                unit=child_uom.symbol if child_uom else 'kg',
            )
        )
    db.commit()
    db.refresh(recipe)
    return recipe


def _order(
    client: TestClient, headers: dict[str, str], body: dict[str, Any]
) -> dict[str, Any]:
    response = client.post(ORDERS, headers=headers, json=body)
    assert response.status_code == 201, response.text
    return cast(dict[str, Any], response.json())


def _complete(
    client: TestClient, headers: dict[str, str], order_id: str
) -> dict[str, Any]:
    response = client.post(f'{ORDERS}/{order_id}/complete', headers=headers, json={})
    assert response.status_code == 200, response.text
    return cast(dict[str, Any], response.json())


def _record(
    client: TestClient, headers: dict[str, str], order_id: str
) -> dict[str, Any]:
    response = client.get(f'{ORDERS}/{order_id}/record', headers=headers)
    assert response.status_code == 200, response.text
    return cast(dict[str, Any], response.json())


def _listed(
    client: TestClient, headers: dict[str, str], template_id: UUID
) -> dict[str, Any]:
    response = client.get(
        ORDERS,
        headers=headers,
        params={'output_template_id': str(template_id), 'limit': 50},
    )
    assert response.status_code == 200, response.text
    return cast(dict[str, Any], response.json()['items'][0])


def test_the_record_lines_add_up_to_the_total_and_every_screen_quotes_one_unit_cost(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """Bacon from 1.7 kg: four lines, one total of 40.23 and 29.80 a kilo.

    The lines round to 39.10, 0.26, 0.43 and 0.44; their sum is the run's
    total, so the record cannot state 40.23 under a 40.22 total. The unit
    cost is the run's own figure, quoted by the page, the record and the
    recipe's history alike.
    """
    kg = _uom(db_session, 'kg')
    output = _template(db_session, mk_org, 'Bacon', uom_id=kg.id)
    belly = _template(db_session, mk_org, 'Pork belly', uom_id=kg.id)
    pepper = _template(db_session, mk_org, 'Pepper', uom_id=kg.id)
    salt = _template(db_session, mk_org, 'Curing salt', uom_id=kg.id)
    casings = _template(db_session, mk_org, 'Casings', uom_id=kg.id)
    _recipe(
        db_session,
        mk_org,
        output,
        batch_yield_qty='1.35',
        lines=[
            (belly, '1.7'),
            (pepper, '0.027'),
            (salt, '0.025'),
            (casings, '0.027'),
        ],
    )
    for template, price in (
        (belly, '23.00'),
        (pepper, '9.70'),
        (salt, '17.00'),
        (casings, '16.20'),
    ):
        post_on_shelf(
            client,
            mk_auth_headers,
            template,
            mk_input_loc.id,
            '10',
            purchase_price=price,
        )

    draft = _order(
        client,
        mk_auth_headers,
        {
            'output_template_id': str(output.id),
            'planned_qty': '1.35',
            'output_location_id': str(mk_output_loc.id),
        },
    )
    completed = _complete(client, mk_auth_headers, draft['id'])
    record = _record(client, mk_auth_headers, draft['id'])
    listed = _listed(client, mk_auth_headers, output.id)

    line_total = sum(
        (Decimal(line['cost']) for line in record['ingredients']), Decimal('0')
    )
    assert line_total == Decimal('40.23')
    assert Decimal(record['material_cost']) == line_total
    assert Decimal(record['total_cost']) == line_total
    assert Decimal(completed['total_cost']) == line_total

    # One unit cost on the run page, its record and the recipe's history.
    assert Decimal(completed['unit_cost']) == Decimal(record['unit_cost'])
    assert Decimal(listed['unit_cost']) == Decimal(completed['unit_cost'])
    assert Decimal(completed['unit_cost']).quantize(Decimal('0.01')) == Decimal('29.80')


def test_a_gram_run_keeps_the_money_below_a_grosz_on_the_record_and_the_history(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """600 g costing 0.014967 a gram: one unit cost, 0.01, everywhere.

    Four places held the rate as 0.0150 and a second rounding read it as
    0.02, beside a run page that divided the same cost to 0.01.
    """
    g = _uom(db_session, 'g')
    output = _template(db_session, mk_org, 'Curing mix', uom_id=g.id)
    salt = _template(db_session, mk_org, 'Curing salt', uom_id=g.id)
    _recipe(
        db_session,
        mk_org,
        output,
        batch_yield_qty='600',
        lines=[(salt, '600')],
    )
    post_on_shelf(
        client,
        mk_auth_headers,
        salt,
        mk_input_loc.id,
        '1000',
        purchase_price='0.014967',
    )

    draft = _order(
        client,
        mk_auth_headers,
        {
            'output_template_id': str(output.id),
            'planned_qty': '600',
            'output_location_id': str(mk_output_loc.id),
        },
    )
    completed = _complete(client, mk_auth_headers, draft['id'])
    record = _record(client, mk_auth_headers, draft['id'])
    listed = _listed(client, mk_auth_headers, output.id)

    [line] = record['ingredients']
    assert Decimal(line['cost']) == Decimal('8.98')
    assert Decimal(record['material_cost']) == Decimal('8.98')
    assert Decimal(record['total_cost']) == Decimal('8.98')

    assert Decimal(completed['unit_cost']) == Decimal('0.014967')
    assert Decimal(record['unit_cost']) == Decimal(completed['unit_cost'])
    assert Decimal(listed['unit_cost']) == Decimal(completed['unit_cost'])
    assert Decimal(record['unit_cost']).quantize(Decimal('0.01')) == Decimal('0.01')


def test_reversing_a_gram_run_puts_the_ingredient_back_at_its_six_place_rate(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """The way back is posted at 0.014967, not at a rounded 0.0150 (9.00)."""
    g = _uom(db_session, 'g')
    output = _template(db_session, mk_org, 'Curing mix', uom_id=g.id)
    salt = _template(db_session, mk_org, 'Curing salt', uom_id=g.id)
    _recipe(
        db_session,
        mk_org,
        output,
        batch_yield_qty='600',
        lines=[(salt, '600')],
    )
    post_on_shelf(
        client,
        mk_auth_headers,
        salt,
        mk_input_loc.id,
        '1000',
        purchase_price='0.014967',
    )

    draft = _order(
        client,
        mk_auth_headers,
        {
            'output_template_id': str(output.id),
            'planned_qty': '600',
            'output_location_id': str(mk_output_loc.id),
        },
    )
    _complete(client, mk_auth_headers, draft['id'])
    reversed_run = client.post(
        f'{ORDERS}/{draft["id"]}/reverse', headers=mk_auth_headers
    )
    assert reversed_run.status_code == 200, reversed_run.text

    db_session.expire_all()
    returned = db_session.scalars(
        select(StockValuationLayer).where(
            StockValuationLayer.organization_id == mk_org.id,
            StockValuationLayer.product_template_id == salt.id,
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.quantity == Decimal('600'),
        )
    ).one()
    assert Decimal(returned.unit_cost) == Decimal('0.014967')
    assert Decimal(returned.total_value) == Decimal('8.98')


def test_a_kilogram_bought_for_6_99_stays_6_99_on_the_line_and_on_the_way_back(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """1000 g of salt bought at 6.99 a kilogram is 0.00699 a gram everywhere.

    At four places the line reads 0.0070 beside a 6.99 total, and the way
    back posts the salt as a 7.00 layer, so the formula reads 7.00 a
    kilogram again.
    """
    g = _uom(db_session, 'g')
    output = _template(db_session, mk_org, 'Salt', uom_id=g.id)
    salt = _template(db_session, mk_org, 'Sea salt', uom_id=g.id)
    _recipe(
        db_session,
        mk_org,
        output,
        batch_yield_qty='1000',
        lines=[(salt, '1000')],
    )
    post_on_shelf(
        client,
        mk_auth_headers,
        salt,
        mk_input_loc.id,
        '2000',
        purchase_price='0.00699',
    )

    draft = _order(
        client,
        mk_auth_headers,
        {
            'output_template_id': str(output.id),
            'planned_qty': '1000',
            'output_location_id': str(mk_output_loc.id),
        },
    )
    completed = _complete(client, mk_auth_headers, draft['id'])
    record = _record(client, mk_auth_headers, draft['id'])

    [line] = record['ingredients']
    assert Decimal(line['unit_cost']) == Decimal('0.00699')
    assert Decimal(line['cost']) == Decimal('6.99')
    assert Decimal(record['total_cost']) == Decimal('6.99')
    assert Decimal(completed['unit_cost']) == Decimal('0.00699')

    reversed_run = client.post(
        f'{ORDERS}/{draft["id"]}/reverse', headers=mk_auth_headers
    )
    assert reversed_run.status_code == 200, reversed_run.text

    db_session.expire_all()
    returned = db_session.scalars(
        select(StockValuationLayer).where(
            StockValuationLayer.organization_id == mk_org.id,
            StockValuationLayer.product_template_id == salt.id,
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.quantity == Decimal('1000'),
        )
    ).one()
    assert Decimal(returned.unit_cost) == Decimal('0.00699')
    assert Decimal(returned.total_value) == Decimal('6.99')


def test_a_correction_keeps_the_six_place_rate_on_the_merged_line(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """Using 333 g of the 600 g taken keeps 0.014967 on the line, not 0.0150."""
    g = _uom(db_session, 'g')
    output = _template(db_session, mk_org, 'Curing mix', uom_id=g.id)
    salt = _template(db_session, mk_org, 'Curing salt', uom_id=g.id)
    _recipe(
        db_session,
        mk_org,
        output,
        batch_yield_qty='600',
        lines=[(salt, '600')],
    )
    post_on_shelf(
        client,
        mk_auth_headers,
        salt,
        mk_input_loc.id,
        '1000',
        purchase_price='0.014967',
    )

    draft = _order(
        client,
        mk_auth_headers,
        {
            'output_template_id': str(output.id),
            'planned_qty': '600',
            'output_location_id': str(mk_output_loc.id),
        },
    )
    started = client.post(f'{ORDERS}/{draft["id"]}/start', headers=mk_auth_headers)
    assert started.status_code == 200, started.text
    finished = client.post(
        f'{ORDERS}/{draft["id"]}/finish',
        headers=mk_auth_headers,
        json={
            'actual_qty': '600',
            'used': [{'template_id': str(salt.id), 'qty': '333'}],
        },
    )
    assert finished.status_code == 200, finished.text
    detail = finished.json()
    [line] = detail['lines']
    assert Decimal(line['unit_cost_snapshot']) == Decimal('0.014967')
    assert Decimal(detail['total_cost']) == Decimal('4.98')


@pytest.mark.usefixtures('frozen_clock')
def test_a_multi_line_batch_is_worth_in_stock_what_the_batch_states(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """Two 1.005 lines make a 2.02 batch, and stock on a date says 2.02 too."""
    kg = _uom(db_session, 'kg')
    output = _template(db_session, mk_org, 'Two-line batch', uom_id=kg.id)
    first = _template(db_session, mk_org, 'First', uom_id=kg.id)
    second = _template(db_session, mk_org, 'Second', uom_id=kg.id)
    _recipe(
        db_session,
        mk_org,
        output,
        batch_yield_qty='1',
        lines=[(first, '1'), (second, '1')],
    )
    for ingredient in (first, second):
        post_on_shelf(
            client,
            mk_auth_headers,
            ingredient,
            mk_input_loc.id,
            '10',
            purchase_price='1.005',
        )

    draft = _order(
        client,
        mk_auth_headers,
        {
            'output_template_id': str(output.id),
            'planned_qty': '1',
            'output_location_id': str(mk_output_loc.id),
        },
    )
    completed = _complete(client, mk_auth_headers, draft['id'])

    assert Decimal(completed['total_cost']) == Decimal('2.02')
    assert Decimal(completed['unit_cost']) == Decimal('2.02')

    db_session.expire_all()
    layer = db_session.scalars(
        select(StockValuationLayer).where(
            StockValuationLayer.organization_id == mk_org.id,
            StockValuationLayer.product_template_id == output.id,
            StockValuationLayer.direction == 'IN',
        )
    ).one()
    assert Decimal(layer.total_value) == Decimal('2.02')

    tomorrow = (datetime.now(UTC) + timedelta(days=1)).date().isoformat()
    report = client.get(
        '/api/v1/stock-as-of',
        headers=mk_auth_headers,
        params={'as_of': tomorrow},
    )
    assert report.status_code == 200, report.text
    row = next(
        row
        for row in report.json()['items']
        if row['product_template_id'] == str(output.id)
    )
    assert Decimal(row['value']) == Decimal(completed['total_cost'])


def test_a_finished_run_keeps_the_planned_standard_it_was_opened_at(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """12 planned at 0.70 kg, 11 made: the planned line stays 0.70, not 0.64."""
    kg = _uom(db_session, 'kg')
    pcs = _uom(db_session, 'pcs')
    output = _template(db_session, mk_org, 'Twelve pieces', uom_id=pcs.id)
    flour = _template(db_session, mk_org, 'Flour', uom_id=kg.id)
    _recipe(
        db_session,
        mk_org,
        output,
        batch_yield_qty='12',
        lines=[(flour, '0.70')],
    )
    post_on_shelf(
        client,
        mk_auth_headers,
        flour,
        mk_input_loc.id,
        '10',
        purchase_price='1.00',
    )

    draft = _order(
        client,
        mk_auth_headers,
        {
            'output_template_id': str(output.id),
            'planned_qty': '12',
            'output_location_id': str(mk_output_loc.id),
        },
    )
    finished = client.post(
        f'{ORDERS}/{draft["id"]}/complete',
        headers=mk_auth_headers,
        json={'actual_qty': '11'},
    )
    assert finished.status_code == 200, finished.text
    detail = client.get(f'{ORDERS}/{draft["id"]}', headers=mk_auth_headers)
    assert detail.status_code == 200, detail.text
    body = detail.json()

    [line] = body['lines']
    assert Decimal(line['consumed_qty']) == Decimal('0.70')
    assert Decimal(line['estimated_qty']) == Decimal('0.70')
    assert Decimal(body['estimated_total_cost']) == Decimal('0.70')
