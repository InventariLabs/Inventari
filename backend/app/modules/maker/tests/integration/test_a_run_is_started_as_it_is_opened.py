"""A run is started in the same step that opens it.

The person has the ingredients in front of them and begins: one request takes
them off the records and leaves the run in progress. Goods the records do not
hold do not stop the work, whatever the shortage strategy says about planning,
and a refusal leaves no half-opened run behind.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.maker.models import (
    BoMLine,
    MakerModuleSettings,
    MakerRecipe,
    ProductionOrder,
)
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration

ORDERS = '/api/v1/maker/production/orders'


@pytest.fixture
def org(h: ModuleTestHelper) -> Organization:
    return h.create_org(
        'Smokehouse', ['core', 'items', 'locations', 'categories', 'maker']
    )


class _Smokehouse:
    """A cured ham takes one unit of pork and one of salt; four pork are in."""

    def __init__(
        self,
        db: Session,
        org: Organization,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
        cellar: StorageLocation,
    ) -> None:
        self.db, self.org, self.client = db, org, client
        self.headers, self.cellar = headers, cellar
        self.pork = self._template('Pork')
        self.salt = self._template('Salt')
        self.ham = self._template('Ham')
        self.recipe = MakerRecipe(
            organization_id=org.id,
            output_template_id=self.ham.id,
            name='Ham',
            batch_yield_qty=Decimal('1'),
            is_default=True,
            process_steps=[{'text': 'Cure', 'wait_minutes': 1440}],
        )
        db.add(self.recipe)
        db.commit()
        for child in (self.pork, self.salt):
            db.add(
                BoMLine(
                    organization_id=org.id,
                    recipe_id=self.recipe.id,
                    parent_template_id=self.ham.id,
                    child_template_id=child.id,
                    qty_per_batch=Decimal('1'),
                    unit='pcs',
                )
            )
        db.commit()
        post_on_shelf(client, headers, self.pork, shelf.id, 4, purchase_price='3.00')

    def _template(self, name: str) -> ProductTemplate:
        template = ProductTemplate(
            organization_id=self.org.id, name=name, sku=f'SKU-{uuid.uuid4().hex[:8]}'
        )
        self.db.add(template)
        self.db.commit()
        self.db.refresh(template)
        return template

    def body(self, **extra: Any) -> dict[str, Any]:
        return {
            'output_template_id': str(self.ham.id),
            'planned_qty': '3',
            'output_location_id': str(self.cellar.id),
            **extra,
        }

    def start(
        self, *, expect: int = 201, key: str | None = None, **extra: Any
    ) -> dict[str, Any]:
        headers = {**self.headers, **({'Idempotency-Key': key} if key else {})}
        response = self.client.post(
            f'{ORDERS}/started', headers=headers, json=self.body(**extra)
        )
        assert response.status_code == expect, response.text
        return cast(dict[str, Any], response.json())

    def on_hand(self, template: ProductTemplate) -> Decimal:
        self.db.expire_all()
        return self.db.scalar(
            select(func.coalesce(func.sum(Item.quantity), 0)).where(
                Item.template_id == template.id, Item.deleted_at.is_(None)
            )
        ) or Decimal('0')

    def runs(self) -> int:
        self.db.expire_all()
        return self.db.scalar(select(func.count(ProductionOrder.id))) or 0

    def line(
        self, order: dict[str, Any], template: ProductTemplate
    ) -> tuple[Decimal, Decimal]:
        """What the line says went in, and how much of it the records lacked."""
        row = next(
            row
            for row in order['lines']
            if row['child_template_id'] == str(template.id)
        )
        return Decimal(row['consumed_qty']), Decimal(row['shortfall_qty'] or '0')


@pytest.fixture
def smokehouse(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> _Smokehouse:
    return _Smokehouse(
        db_session, org, client, mk_auth_headers, mk_input_loc, mk_output_loc
    )


@pytest.fixture
def mk_org(org: Organization) -> Organization:
    return org


@pytest.mark.usefixtures('frozen_clock')
def test_a_run_is_opened_and_started_in_one_request(
    smokehouse: _Smokehouse,
) -> None:
    day = (date.today() - timedelta(days=2)).isoformat()

    body = smokehouse.start(production_date=day)

    assert body['status'] == 'IN_PROGRESS'
    assert body['started_on'] == day
    # The day it began is not a day it was planned for.
    assert body['production_date'] is None
    assert [step['text'] for step in body['steps']] == ['Cure']
    assert smokehouse.line(body, smokehouse.pork) == (Decimal('3'), Decimal('0'))
    assert smokehouse.on_hand(smokehouse.pork) == Decimal('1')


def test_a_shortage_does_not_stop_the_start_even_where_it_stops_a_plan(
    smokehouse: _Smokehouse,
) -> None:
    smokehouse.db.add(
        MakerModuleSettings(
            organization_id=smokehouse.org.id, create_on_shortage_strategy='BLOCK'
        )
    )
    smokehouse.db.commit()

    body = smokehouse.start()

    assert body['status'] == 'IN_PROGRESS'
    # No salt is on record: the line says it went in, all of it short.
    assert smokehouse.line(body, smokehouse.salt) == (Decimal('3'), Decimal('3'))
    assert smokehouse.on_hand(smokehouse.pork) == Decimal('1')


def test_what_was_really_put_in_is_what_leaves_stock(
    smokehouse: _Smokehouse,
) -> None:
    body = smokehouse.start(
        used=[{'template_id': str(smokehouse.pork.id), 'qty': '4'}],
        confirm_difference=True,
    )

    assert smokehouse.line(body, smokehouse.pork)[0] == Decimal('4')
    assert smokehouse.on_hand(smokehouse.pork) == Decimal('0')


def test_a_planned_run_starts_with_what_was_really_put_in(
    smokehouse: _Smokehouse,
) -> None:
    created = smokehouse.client.post(
        ORDERS,
        headers=smokehouse.headers,
        json=smokehouse.body(confirm_shortage=True),
    )
    assert created.status_code == 201, created.text

    started = smokehouse.client.post(
        f'{ORDERS}/{created.json()["id"]}/start',
        headers=smokehouse.headers,
        json={
            'allow_shortfall': True,
            'used': [{'template_id': str(smokehouse.pork.id), 'qty': '2'}],
            'confirm_difference': True,
        },
    )

    assert started.status_code == 200, started.text
    assert smokehouse.line(started.json(), smokehouse.pork)[0] == Decimal('2')
    assert smokehouse.on_hand(smokehouse.pork) == Decimal('2')


def test_the_recipes_rule_refuses_a_different_amount_and_opens_nothing(
    smokehouse: _Smokehouse,
) -> None:
    smokehouse.recipe.consumption_rule = 'BLOCK'
    smokehouse.db.commit()

    smokehouse.start(
        expect=400, used=[{'template_id': str(smokehouse.pork.id), 'qty': '4'}]
    )

    assert smokehouse.runs() == 0
    assert smokehouse.on_hand(smokehouse.pork) == Decimal('4')


def test_a_request_sent_twice_starts_one_run(smokehouse: _Smokehouse) -> None:
    key = str(uuid.uuid4())

    first = smokehouse.start(key=key)
    again = smokehouse.start(key=key)

    assert again['id'] == first['id']
    assert smokehouse.runs() == 1
    assert smokehouse.on_hand(smokehouse.pork) == Decimal('1')
