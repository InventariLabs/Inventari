"""Closing a run records what each ingredient really used.

Every way a run closes — completing a draft, finishing a run in progress,
recording a run already made — may state, per ingredient, what was really
used. That is what leaves stock and what the run costs; lot choices add up to
it; each line keeps the formula's standard for the planned run beside it.
The recipe decides what a difference from the formula does: allowed, warned
(the default: refused until confirmed, with the lines and amounts named) or
refused (naming the line). Undoing a run returns what it really took. A run's
notes stay editable while it runs and after it closes, each change journalled.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.stock_move import StockMove
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from app.modules.maker.models import ProductionOrder, ProductionPortion
from tests.integration._shelf import post_on_shelf, put_on_shelf, run_in_async_session

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RECIPES = '/api/v1/maker/recipes'
ORDERS = '/api/v1/maker/production/orders'
PLAN = '/api/v1/maker/production/ingredient-batches'


@pytest.fixture
def org(h: ModuleTestHelper) -> Organization:
    return h.create_org(
        'Sauce Kitchen', ['core', 'items', 'locations', 'categories', 'maker']
    )


@pytest.fixture
def user(h: ModuleTestHelper, org: Organization) -> User:
    return h.create_user(org, email='sauce@example.com')


@pytest.fixture
def headers(h: ModuleTestHelper, user: User) -> dict[str, str]:
    return h.get_auth_headers(user)


@pytest.fixture
def pantry(h: ModuleTestHelper, org: Organization, user: User) -> StorageLocation:
    return h.create_storage_location(
        org, h.create_storage_type('Pantry', 'PANTRY'), user, name='Pantry'
    )


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, symbol
    return uom


def _dec(value: object) -> Decimal:
    assert value is not None
    return Decimal(str(value))


class Kitchen:
    """Sauce: eight jars a batch from 5 kg of tomatoes and 0.1 kg of salt."""

    def __init__(
        self,
        db: Session,
        client: TestClient,
        org: Organization,
        headers: dict[str, str],
        pantry: StorageLocation,
    ) -> None:
        self.db, self.client, self.headers = db, client, headers
        self.org, self.pantry = org, pantry
        self.kg, self.pcs = _uom(db, 'kg'), _uom(db, 'pcs')
        self.tomatoes = self.template('Tomatoes', self.kg)
        self.salt = self.template('Salt', self.kg)
        self.sauce = self.template('Sauce', self.pcs)
        self.recipe_id = self.recipe(
            self.sauce, 'Sauce', '8', [(self.tomatoes, '5'), (self.salt, '0.1')]
        )
        post_on_shelf(
            client, headers, self.tomatoes, pantry.id, '30', purchase_price='2.00'
        )
        post_on_shelf(client, headers, self.salt, pantry.id, '5', purchase_price='1.00')

    def template(self, name: str, uom: Uom) -> ProductTemplate:
        template = ProductTemplate(
            organization_id=self.org.id,
            name=name,
            sku=f'SKU-{uuid.uuid4().hex[:8]}',
            uom_id=uom.id,
        )
        self.db.add(template)
        self.db.commit()
        self.db.refresh(template)
        return template

    def recipe(
        self,
        output: ProductTemplate,
        name: str,
        batch_yield: str,
        lines: list[tuple[ProductTemplate, str]],
        **extra: Any,
    ) -> str:
        created = self.post(
            RECIPES,
            {
                'output_template_id': str(output.id),
                'name': name,
                'batch_yield_qty': batch_yield,
                'is_default': True,
                **extra,
            },
            expect=201,
        )
        for child, qty in lines:
            uom = self.db.get(Uom, child.uom_id)
            assert uom is not None
            self.post(
                f'{RECIPES}/{created["id"]}/bom-lines',
                {
                    'child_template_id': str(child.id),
                    'qty_per_batch': qty,
                    'unit': uom.symbol,
                    'uom_id': str(uom.id),
                },
                expect=201,
            )
        return cast(str, created['id'])

    def rule(self, rule: str, recipe_id: str | None = None) -> dict[str, Any]:
        response = self.client.patch(
            f'{RECIPES}/{recipe_id or self.recipe_id}',
            headers=self.headers,
            json={'consumption_rule': rule},
        )
        assert response.status_code == 200, response.text
        return cast(dict[str, Any], response.json())

    def plan(self, qty: str = '8', output: ProductTemplate | None = None) -> str:
        draft = self.post(
            ORDERS,
            {
                'output_template_id': str((output or self.sauce).id),
                'planned_qty': qty,
                'output_location_id': str(self.pantry.id),
            },
            expect=201,
        )
        return cast(str, draft['id'])

    def post(
        self, path: str, body: dict[str, Any] | None = None, expect: int = 200
    ) -> dict[str, Any]:
        response = self.client.post(path, headers=self.headers, json=body or {})
        assert response.status_code == expect, response.text
        return cast(dict[str, Any], response.json())

    def patch(
        self, path: str, body: dict[str, Any], expect: int = 200
    ) -> dict[str, Any]:
        response = self.client.patch(path, headers=self.headers, json=body)
        assert response.status_code == expect, response.text
        return cast(dict[str, Any], response.json())

    def get(self, path: str, **params: Any) -> dict[str, Any]:
        response = self.client.get(path, headers=self.headers, params=params)
        assert response.status_code == 200, response.text
        return cast(dict[str, Any], response.json())

    def on_hand(self, template: ProductTemplate) -> Decimal:
        self.db.expire_all()
        return sum(
            (
                item.quantity
                for item in self.db.scalars(
                    select(Item).where(
                        Item.template_id == template.id, Item.deleted_at.is_(None)
                    )
                )
            ),
            Decimal('0'),
        )

    def sauce_worth(self) -> Decimal:
        """What the sauce on the shelf is worth: its open layers added up."""
        self.db.expire_all()
        return sum(
            (
                layer.remaining_qty * layer.unit_cost
                for layer in self.db.scalars(
                    select(StockValuationLayer).where(
                        StockValuationLayer.product_template_id == self.sauce.id,
                        StockValuationLayer.direction == 'IN',
                    )
                )
            ),
            Decimal('0'),
        ).quantize(Decimal('0.01'))

    def detail(self, order_id: str) -> dict[str, Any]:
        return self.get(f'{ORDERS}/{order_id}')

    @staticmethod
    def line(order: dict[str, Any], template: ProductTemplate) -> dict[str, Any]:
        rows = [
            row
            for row in order['lines']
            if row['child_template_id'] == str(template.id)
        ]
        assert len(rows) == 1, order['lines']
        return cast(dict[str, Any], rows[0])

    def used(self, *pairs: tuple[ProductTemplate, str]) -> list[dict[str, str]]:
        return [{'template_id': str(t.id), 'qty': qty} for t, qty in pairs]


@pytest.fixture
def kitchen(
    db_session: Session,
    client: TestClient,
    org: Organization,
    headers: dict[str, str],
    pantry: StorageLocation,
) -> Kitchen:
    return Kitchen(db_session, client, org, headers, pantry)


class TestCompletingTakesWhatWasUsed:
    def test_stock_cost_and_the_line_take_the_amount_entered(
        self, kitchen: Kitchen
    ) -> None:
        """6 kg of tomatoes used for a 5 kg formula: 6 leave, 6 are paid for."""
        kitchen.rule('ALLOW')
        order_id = kitchen.plan()

        done = kitchen.post(
            f'{ORDERS}/{order_id}/complete',
            {'used': kitchen.used((kitchen.tomatoes, '6'))},
        )

        assert done['status'] == 'COMPLETED'
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('24')
        # The salt nobody touched leaves as the formula says.
        assert kitchen.on_hand(kitchen.salt) == Decimal('4.9')
        detail = kitchen.detail(order_id)
        tomatoes = kitchen.line(detail, kitchen.tomatoes)
        assert _dec(tomatoes['consumed_qty']) == Decimal('6')
        # The standard for the eight jars that came out stays beside it.
        assert _dec(tomatoes['estimated_qty']) == Decimal('5')
        # 6 kg at 2.00 and 0.1 kg at 1.00.
        assert _dec(detail['total_cost']) == Decimal('12.10')

    def test_an_amount_equal_to_the_formula_is_no_difference(
        self, kitchen: Kitchen
    ) -> None:
        """The form's own figure, sent back unchanged, closes under any rule."""
        assert kitchen.rule('BLOCK')['consumption_rule'] == 'BLOCK'
        order_id = kitchen.plan()

        kitchen.post(
            f'{ORDERS}/{order_id}/complete',
            {'used': kitchen.used((kitchen.tomatoes, '5.0000'))},
        )

        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('25')

    def test_a_batch_choice_adds_up_to_the_amount_entered(
        self,
        kitchen: Kitchen,
        db_session: Session,
        user: User,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        """The batch choice adds up to the entered amount, not to the formula."""
        kitchen.rule('ALLOW')
        order_id = kitchen.plan()
        lot = self._batch_of_tomatoes(kitchen, db_session, user, async_engine_fixture)

        refused = kitchen.post(
            f'{ORDERS}/{order_id}/complete',
            {
                'used': kitchen.used((kitchen.tomatoes, '6')),
                'ingredient_lots': [
                    {
                        'template_id': str(kitchen.tomatoes.id),
                        'lot_id': lot,
                        'quantity': '5',
                    }
                ],
            },
            expect=400,
        )
        assert refused['detail']['code'] == 'PRODUCTION_BATCH_CHOICE_MISMATCH'

        kitchen.post(
            f'{ORDERS}/{order_id}/complete',
            {
                'used': kitchen.used((kitchen.tomatoes, '6')),
                'ingredient_lots': [
                    {
                        'template_id': str(kitchen.tomatoes.id),
                        'lot_id': lot,
                        'quantity': '6',
                    }
                ],
            },
        )
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('34')

    @staticmethod
    def _batch_of_tomatoes(
        kitchen: Kitchen, db_session: Session, keeper: User, engine: AsyncEngine
    ) -> str:
        """Ten kilograms of tomatoes in a batch of their own."""
        lot = StockLot(
            organization_id=kitchen.org.id,
            product_template_id=kitchen.tomatoes.id,
            name='T-1',
        )
        db_session.add(lot)
        db_session.commit()
        lot_id = lot.id

        async def _put(session: AsyncSession) -> None:
            await put_on_shelf(
                session,
                keeper,
                kitchen.tomatoes,
                kitchen.pantry.id,
                10,
                lot_id=lot_id,
                purchase_price='2.00',
            )

        run_in_async_session(engine, _put)
        return str(lot_id)

    def test_more_than_the_shelf_holds_is_a_shortage(self, kitchen: Kitchen) -> None:
        """Using more than the shelf has is refused with the shortage list."""
        kitchen.rule('ALLOW')
        order_id = kitchen.plan()

        refused = kitchen.post(
            f'{ORDERS}/{order_id}/complete',
            {'used': kitchen.used((kitchen.tomatoes, '31'))},
            expect=422,
        )

        assert refused['detail']['error'] == 'insufficient_stock'
        assert [
            row['child_template_name'] for row in refused['detail']['shortages']
        ] == ['Tomatoes']
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('30')

    def test_an_ingredient_the_run_does_not_take_is_refused(
        self, kitchen: Kitchen
    ) -> None:
        kitchen.rule('ALLOW')
        stranger = kitchen.template('Basil', kitchen.kg)
        order_id = kitchen.plan()

        refused = kitchen.post(
            f'{ORDERS}/{order_id}/complete',
            {'used': kitchen.used((stranger, '1'))},
            expect=400,
        )

        assert refused['detail']['code'] == 'PRODUCTION_USED_NOT_IN_RUN'
        assert 'Basil' in refused['detail']['message']

    def test_a_run_from_ingredients_takes_the_corrected_amount(
        self, kitchen: Kitchen
    ) -> None:
        """What was stated at the plan is the starting point, not the last word."""
        kitchen.rule('ALLOW')
        draft = kitchen.post(
            ORDERS,
            {
                'output_template_id': str(kitchen.sauce.id),
                'output_location_id': str(kitchen.pantry.id),
                'from_ingredients': {
                    'method': 'LIMITING',
                    'ingredients': kitchen.used(
                        (kitchen.tomatoes, '5'), (kitchen.salt, '0.1')
                    ),
                },
            },
            expect=201,
        )

        kitchen.post(
            f'{ORDERS}/{draft["id"]}/complete',
            {'used': kitchen.used((kitchen.tomatoes, '4.5'))},
        )

        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('25.5')
        # The yield is read against what really went in: 4.5 kg of a 5 kg
        # batch is 0.9 of a batch by the limiting ingredient.
        run = kitchen.detail(draft['id'])['from_ingredients']
        assert _dec(run['batches']) == Decimal('0.9')
        tomatoes = next(
            row
            for row in run['ingredients']
            if row['template_id'] == str(kitchen.tomatoes.id)
        )
        assert _dec(tomatoes['qty']) == Decimal('4.5')


class TestARunRecordedAsMade:
    def test_it_takes_the_amount_entered(self, kitchen: Kitchen) -> None:
        kitchen.rule('ALLOW')

        made = kitchen.post(
            f'{ORDERS}/made',
            {
                'output_template_id': str(kitchen.sauce.id),
                'planned_qty': '16',
                'output_location_id': str(kitchen.pantry.id),
                'used': kitchen.used((kitchen.salt, '0.25')),
            },
            expect=201,
        )

        assert made['status'] == 'COMPLETED'
        assert kitchen.on_hand(kitchen.salt) == Decimal('4.75')
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('20')
        salt = kitchen.line(kitchen.detail(made['id']), kitchen.salt)
        assert _dec(salt['consumed_qty']) == Decimal('0.25')
        assert _dec(salt['estimated_qty']) == Decimal('0.2')


class TestFinishingARunInProgress:
    def _started(self, kitchen: Kitchen) -> str:
        order_id = kitchen.plan()
        kitchen.post(f'{ORDERS}/{order_id}/start')
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('25')
        return order_id

    def test_using_more_takes_the_rest_off_the_shelf(self, kitchen: Kitchen) -> None:
        kitchen.rule('ALLOW')
        order_id = self._started(kitchen)

        done = kitchen.post(
            f'{ORDERS}/{order_id}/finish',
            {'used': kitchen.used((kitchen.tomatoes, '6'))},
        )

        assert done['status'] == 'COMPLETED'
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('24')
        assert _dec(done['material_cost']) == Decimal('12.10')
        assert _dec(kitchen.line(done, kitchen.tomatoes)['consumed_qty']) == Decimal(
            '6'
        )
        assert _dec(done['total_cost']) == Decimal('12.10')

    def test_using_less_puts_the_rest_back(self, kitchen: Kitchen) -> None:
        kitchen.rule('ALLOW')
        order_id = self._started(kitchen)

        done = kitchen.post(
            f'{ORDERS}/{order_id}/finish',
            {'used': kitchen.used((kitchen.tomatoes, '4'))},
        )

        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('26')
        assert _dec(done['material_cost']) == Decimal('8.10')
        assert _dec(kitchen.line(done, kitchen.tomatoes)['consumed_qty']) == Decimal(
            '4'
        )
        # The standard for the eight jars stays the formula's.
        assert _dec(kitchen.line(done, kitchen.tomatoes)['estimated_qty']) == Decimal(
            '5'
        )

    def test_the_batch_record_names_the_whole_way_to_the_shelf(
        self, kitchen: Kitchen, h: ModuleTestHelper, user: User
    ) -> None:
        cellar = h.create_storage_location(
            kitchen.org,
            h.create_storage_type('Cellar', 'CELLAR'),
            user,
            name='Cellar',
        )
        kitchen.pantry.parent_id = cellar.id
        kitchen.db.commit()
        order_id = self._started(kitchen)
        kitchen.post(f'{ORDERS}/{order_id}/finish', {})

        record = kitchen.get(f'{ORDERS}/{order_id}/record')

        assert record['output_location_name'] == 'Cellar › Pantry'

    def test_the_batch_record_reads_what_the_run_kept(self, kitchen: Kitchen) -> None:
        kitchen.rule('ALLOW')
        order_id = self._started(kitchen)
        kitchen.post(
            f'{ORDERS}/{order_id}/finish',
            {'used': kitchen.used((kitchen.tomatoes, '4'))},
        )

        record = kitchen.get(f'{ORDERS}/{order_id}/record')

        tomatoes = next(
            row
            for row in record['ingredients']
            if row['template_id'] == str(kitchen.tomatoes.id)
        )
        assert [_dec(batch['quantity']) for batch in tomatoes['batches']] == [
            Decimal('4')
        ]

    def test_the_rule_is_asked_at_the_finish_too(self, kitchen: Kitchen) -> None:
        order_id = self._started(kitchen)

        refused = kitchen.post(
            f'{ORDERS}/{order_id}/finish',
            {'used': kitchen.used((kitchen.tomatoes, '6'))},
            expect=400,
        )

        assert refused['detail']['code'] == 'PRODUCTION_USED_DIFFERS'
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('25')
        assert kitchen.detail(order_id)['status'] == 'IN_PROGRESS'


class TestAFinishThatUsedLessThanThePortionsCarry:
    """The output on the shelf is worth what the run cost, portions included.

    A portion is booked at what the start took per jar planned (1.2625 here:
    10.10 for eight jars). When the finish says much less went in, the run
    costs less than the portions already hold, and their layers give up the
    difference.
    """

    def _four_jars_out(self, kitchen: Kitchen) -> str:
        kitchen.rule('ALLOW')
        order_id = kitchen.plan()
        kitchen.post(f'{ORDERS}/{order_id}/start')
        kitchen.post(f'{ORDERS}/{order_id}/portions', {'qty': '4'}, expect=201)
        assert kitchen.sauce_worth() == Decimal('5.05')
        return order_id

    def test_a_run_that_used_nothing_leaves_its_output_worth_nothing(
        self, kitchen: Kitchen
    ) -> None:
        order_id = self._four_jars_out(kitchen)

        done = kitchen.post(
            f'{ORDERS}/{order_id}/finish',
            {
                'actual_qty': '8',
                'used': kitchen.used((kitchen.tomatoes, '0'), (kitchen.salt, '0')),
            },
        )

        assert _dec(done['total_cost']) == Decimal('0')
        # The closing jars are a stated zero, not the rate of the jars already
        # out; the jars already out give up what they were booked at.
        assert kitchen.sauce_worth() == Decimal('0.00')

    def test_the_portions_give_up_what_the_run_no_longer_cost(
        self, kitchen: Kitchen
    ) -> None:
        order_id = self._four_jars_out(kitchen)

        done = kitchen.post(
            f'{ORDERS}/{order_id}/finish',
            {'actual_qty': '8', 'used': kitchen.used((kitchen.tomatoes, '1'))},
        )

        # 1 kg of tomatoes and 0.1 kg of salt: 2.10, all of the eight jars.
        assert _dec(done['total_cost']) == Decimal('2.10')
        assert kitchen.sauce_worth() == Decimal('2.10')
        assert _dec(done['unshelved_cost']) == Decimal('0')

    def test_jars_gone_before_the_finish_keep_what_they_left_at(
        self, kitchen: Kitchen
    ) -> None:
        order_id = self._four_jars_out(kitchen)
        kitchen.db.expire_all()
        jars = kitchen.db.scalars(
            select(Item).where(Item.template_id == kitchen.sauce.id)
        ).one()
        kitchen.patch(f'/api/v1/items/{jars.id}/consume', {'quantity': '2'})

        done = kitchen.post(
            f'{ORDERS}/{order_id}/finish',
            {
                'actual_qty': '8',
                'used': kitchen.used((kitchen.tomatoes, '0'), (kitchen.salt, '0')),
            },
        )

        # The two jars still on the shelf give up their 2.53; the two that
        # left took 2.52 more than the run came to cost, and the run says so.
        assert kitchen.sauce_worth() == Decimal('0.00')
        assert _dec(done['unshelved_cost']) == Decimal('-2.52')


class TestARunThatCostNothingWithoutPortions:
    """A run whose ingredients all carried a price states its cost, zero too.

    Nothing of them used, the run cost nothing, and its output goes on the
    shelf at a stated zero — not as "nobody named a price", which the cost
    ledger answers with the rate of the product's older stock: the 1.2625 a
    jar of the first run here.
    """

    @pytest.fixture(autouse=True)
    def _older_jars(self, kitchen: Kitchen) -> None:
        kitchen.rule('ALLOW')
        kitchen.post(f'{ORDERS}/{kitchen.plan()}/complete')
        assert kitchen.sauce_worth() == Decimal('10.10')

    @staticmethod
    def _nothing(kitchen: Kitchen) -> list[dict[str, str]]:
        return kitchen.used((kitchen.tomatoes, '0'), (kitchen.salt, '0'))

    @staticmethod
    def _output_layer(kitchen: Kitchen, order_id: str) -> StockValuationLayer:
        kitchen.db.expire_all()
        order = kitchen.db.get(ProductionOrder, uuid.UUID(order_id))
        assert order is not None
        layer_id = (
            order.output_layer_id
            or kitchen.db.scalars(
                select(ProductionPortion.layer_id).where(
                    ProductionPortion.production_order_id == order.id
                )
            ).one()
        )
        layer = kitchen.db.get(StockValuationLayer, layer_id)
        assert layer is not None
        return layer

    def _assert_posted_at_a_stated_zero(
        self, kitchen: Kitchen, order_id: str, run: dict[str, Any]
    ) -> None:
        assert _dec(run['total_cost']) == Decimal('0')
        layer = self._output_layer(kitchen, order_id)
        assert (layer.quantity, layer.unit_cost, layer.cost_basis) == (
            Decimal('8'),
            Decimal('0'),
            'stated',
        )
        # Sixteen jars, worth what the two runs cost: 10.10 and nothing.
        assert kitchen.sauce_worth() == Decimal('10.10')

    def test_a_draft_completed_with_nothing_used(self, kitchen: Kitchen) -> None:
        order_id = kitchen.plan()

        done = kitchen.post(
            f'{ORDERS}/{order_id}/complete', {'used': self._nothing(kitchen)}
        )

        self._assert_posted_at_a_stated_zero(kitchen, order_id, done)

    def test_a_run_recorded_as_made_with_nothing_used(self, kitchen: Kitchen) -> None:
        made = kitchen.post(
            f'{ORDERS}/made',
            {
                'output_template_id': str(kitchen.sauce.id),
                'planned_qty': '8',
                'output_location_id': str(kitchen.pantry.id),
                'used': self._nothing(kitchen),
            },
            expect=201,
        )

        self._assert_posted_at_a_stated_zero(kitchen, made['id'], made)

    def test_a_finish_with_no_portions_and_nothing_used(self, kitchen: Kitchen) -> None:
        order_id = kitchen.plan()
        kitchen.post(f'{ORDERS}/{order_id}/start')

        done = kitchen.post(
            f'{ORDERS}/{order_id}/finish', {'used': self._nothing(kitchen)}
        )

        self._assert_posted_at_a_stated_zero(kitchen, order_id, done)

    def test_an_ingredient_nobody_priced_still_borrows_the_older_rate(
        self, kitchen: Kitchen
    ) -> None:
        """The zero is stated only when the run's cost is known."""
        herbs = kitchen.template('Herbs', kitchen.kg)
        post_on_shelf(kitchen.client, kitchen.headers, herbs, kitchen.pantry.id, '1')
        recipe_id = kitchen.recipe(
            kitchen.sauce, 'Herb sauce', '8', [(herbs, '0.5')], is_default=False
        )
        order_id = kitchen.post(
            ORDERS,
            {
                'output_template_id': str(kitchen.sauce.id),
                'recipe_id': recipe_id,
                'planned_qty': '8',
                'output_location_id': str(kitchen.pantry.id),
            },
            expect=201,
        )['id']

        done = kitchen.post(f'{ORDERS}/{order_id}/complete')

        assert _dec(done['total_cost']) == Decimal('0')
        assert self._output_layer(kitchen, order_id).cost_basis == 'average'


class TestTheRecipesRuleForDifferences:
    def test_a_new_recipe_warns(self, kitchen: Kitchen) -> None:
        recipe = kitchen.get(f'{RECIPES}/{kitchen.recipe_id}')

        assert recipe['consumption_rule'] == 'WARN'

    def test_warned_names_the_lines_and_amounts_until_confirmed(
        self, kitchen: Kitchen
    ) -> None:
        order_id = kitchen.plan()
        used = kitchen.used((kitchen.tomatoes, '6'), (kitchen.salt, '0.1'))

        refused = kitchen.post(
            f'{ORDERS}/{order_id}/complete', {'used': used}, expect=400
        )

        assert refused['detail']['code'] == 'PRODUCTION_USED_DIFFERS'
        message = refused['detail']['message']
        assert 'Tomatoes' in message and '6' in message and '5' in message
        # The salt was used as the formula says, so it is not named.
        assert 'Salt' not in message
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('30')

        kitchen.post(
            f'{ORDERS}/{order_id}/complete',
            {'used': used, 'confirm_difference': True},
        )
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('24')

    def test_refused_names_the_line_even_when_confirmed(self, kitchen: Kitchen) -> None:
        kitchen.rule('BLOCK')
        order_id = kitchen.plan()

        refused = kitchen.post(
            f'{ORDERS}/{order_id}/complete',
            {
                'used': kitchen.used((kitchen.salt, '0.2')),
                'confirm_difference': True,
            },
            expect=400,
        )

        assert refused['detail']['code'] == 'PRODUCTION_USED_REFUSED'
        assert 'Salt' in refused['detail']['message']
        assert kitchen.on_hand(kitchen.salt) == Decimal('5')
        # Without a statement the run takes the formula, as before.
        kitchen.post(f'{ORDERS}/{order_id}/complete')
        assert kitchen.on_hand(kitchen.salt) == Decimal('4.9')

    def test_a_change_of_rule_is_journalled(
        self, kitchen: Kitchen, db_session: Session
    ) -> None:
        kitchen.rule('BLOCK')

        entries = db_session.scalars(
            select(AuditLog).where(AuditLog.target_id == uuid.UUID(kitchen.recipe_id))
        ).all()
        assert any(
            (entry.snapshot or {}).get('after', {}).get('consumption_rule') == 'BLOCK'
            for entry in entries
        )

    def test_an_unknown_rule_is_refused(self, kitchen: Kitchen) -> None:
        response = kitchen.client.patch(
            f'{RECIPES}/{kitchen.recipe_id}',
            headers=kitchen.headers,
            json={'consumption_rule': 'MAYBE'},
        )

        assert response.status_code == 422


class TestUndoingARun:
    def test_it_returns_what_the_run_really_took(self, kitchen: Kitchen) -> None:
        kitchen.rule('ALLOW')
        order_id = kitchen.plan()
        kitchen.post(
            f'{ORDERS}/{order_id}/complete',
            {'used': kitchen.used((kitchen.tomatoes, '6'))},
        )
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('24')

        kitchen.post(f'{ORDERS}/{order_id}/reverse')

        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('30')
        assert kitchen.on_hand(kitchen.salt) == Decimal('5')
        assert kitchen.on_hand(kitchen.sauce) == Decimal('0')

    def test_a_run_that_gave_some_back_at_its_finish_returns_the_rest(
        self, kitchen: Kitchen
    ) -> None:
        kitchen.rule('ALLOW')
        order_id = kitchen.plan()
        kitchen.post(f'{ORDERS}/{order_id}/start')
        kitchen.post(
            f'{ORDERS}/{order_id}/finish',
            {'used': kitchen.used((kitchen.tomatoes, '4'))},
        )
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('26')

        kitchen.post(f'{ORDERS}/{order_id}/reverse')

        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('30')


class TestNotesWhileItRunsAndAfter:
    def test_a_run_in_progress_and_a_closed_one_take_notes(
        self, kitchen: Kitchen, db_session: Session
    ) -> None:
        order_id = kitchen.plan()
        kitchen.post(f'{ORDERS}/{order_id}/start')

        def run_moves() -> int:
            """The movements this run posted, and no other test's."""
            return len(
                db_session.scalars(
                    select(StockMove).where(
                        StockMove.reference_type == 'maker_production',
                        StockMove.reference_id == uuid.UUID(order_id),
                    )
                ).all()
            )

        moves_after_start = run_moves()

        running = kitchen.patch(f'{ORDERS}/{order_id}', {'notes': 'Brix 21 on day two'})
        assert running['notes'] == 'Brix 21 on day two'
        assert run_moves() == moves_after_start

        kitchen.post(f'{ORDERS}/{order_id}/finish')
        # The finish puts the output on the shelf: one movement, no more.
        moves_after_finish = run_moves()
        assert moves_after_finish == moves_after_start + 1
        closed = kitchen.patch(
            f'{ORDERS}/{order_id}', {'notes': 'Brix 21 on day two; jars sealed'}
        )
        assert closed['notes'] == 'Brix 21 on day two; jars sealed'
        assert run_moves() == moves_after_finish

        db_session.expire_all()
        entries = [
            entry.snapshot or {}
            for entry in db_session.scalars(
                select(AuditLog).where(AuditLog.target_id == uuid.UUID(order_id))
            ).all()
        ]
        # The file holds the clock still, so every entry carries the same
        # stamp: each note is journalled once, whichever way the database
        # hands the entries back.
        notes = [
            entry['after']['notes']
            for entry in entries
            if 'notes' in entry.get('after', {})
        ]
        assert sorted(notes) == [
            'Brix 21 on day two',
            'Brix 21 on day two; jars sealed',
        ]

    def test_the_plan_of_a_started_run_stays_closed(self, kitchen: Kitchen) -> None:
        """The quantity of a started run is not a note: it stays refused.

        Passes before and after notes opened up; it pins the half that stays.
        """
        order_id = kitchen.plan()
        kitchen.post(f'{ORDERS}/{order_id}/start')

        refused = kitchen.patch(
            f'{ORDERS}/{order_id}', {'planned_qty': '9'}, expect=400
        )

        assert refused['detail']['code'] == 'PRODUCTION_UPDATE_NOT_DRAFT'

    def test_the_day_a_closed_run_was_made_is_not_cleared_with_its_notes(
        self, kitchen: Kitchen
    ) -> None:
        order_id = kitchen.plan()
        kitchen.post(f'{ORDERS}/{order_id}/start')
        kitchen.post(f'{ORDERS}/{order_id}/finish')
        made_on = kitchen.detail(order_id)['production_date']
        assert made_on is not None

        refused = kitchen.patch(
            f'{ORDERS}/{order_id}',
            {'notes': 'jars sealed', 'production_date': None},
            expect=400,
        )

        assert refused['detail']['code'] == 'PRODUCTION_UPDATE_NOT_DRAFT'
        assert kitchen.detail(order_id)['production_date'] == made_on


class TestPackingOneBatchIntoJars:
    """Jam made by the kilogram, then packed through a recipe per jar size."""

    def test_packing_lists_and_takes_the_bulk_that_went_into_the_jars(
        self, kitchen: Kitchen
    ) -> None:
        jam = kitchen.template('Jam (bulk)', kitchen.kg)
        jar = kitchen.template('Jar 250 ml', kitchen.pcs)
        lid = kitchen.template('Lid', kitchen.pcs)
        small = kitchen.template('Jam 250 g', kitchen.pcs)
        kitchen.recipe(jam, 'Jam', '10', [(kitchen.tomatoes, '10')])
        packing = kitchen.recipe(
            small,
            'Jam 250 g',
            '1',
            [(jam, '0.25'), (jar, '1'), (lid, '1')],
            consumption_rule='ALLOW',
        )
        for template in (jam, jar, lid):
            post_on_shelf(
                kitchen.client,
                kitchen.headers,
                template,
                kitchen.pantry.id,
                '10' if template is jam else '50',
                purchase_price='1.00',
            )

        plan = kitchen.get(
            PLAN,
            output_template_id=str(small.id),
            planned_qty='20',
            output_location_id=str(kitchen.pantry.id),
            recipe_id=packing,
        )
        # The bulk on the shelf is what the packing takes, not the tomatoes
        # it was made of.
        assert {
            row['template_name']: _dec(row['needed']) for row in plan['ingredients']
        } == {
            'Jam (bulk)': Decimal('5'),
            'Jar 250 ml': Decimal('20'),
            'Lid': Decimal('20'),
        }

        order_id = kitchen.plan('20', output=small)
        kitchen.post(
            f'{ORDERS}/{order_id}/complete',
            {'used': kitchen.used((jam, '4.8'))},
        )

        assert kitchen.on_hand(jam) == Decimal('5.2')
        assert kitchen.on_hand(kitchen.tomatoes) == Decimal('30')


class TestThePreviewFollowsWhatWasUsed:
    """Before saving, the list and the cost name what the close will do."""

    def test_the_list_and_the_cost_follow_the_amount_typed(
        self, kitchen: Kitchen
    ) -> None:
        """6 kg of tomatoes typed: 6 leave and 6 are paid for, not the formula's 5."""
        preview = kitchen.post(
            f'{ORDERS}/preview',
            {
                'output_template_id': str(kitchen.sauce.id),
                'planned_qty': '8',
                'output_location_id': str(kitchen.pantry.id),
                'used': kitchen.used((kitchen.tomatoes, '6')),
            },
        )

        # 6 kg at 2.00 and the formula's 0.1 kg of salt at 1.00.
        assert _dec(preview['total_cost']) == Decimal('12.10')
        tomatoes = next(
            row
            for row in preview['ingredients']
            if row['child_template_id'] == str(kitchen.tomatoes.id)
        )
        assert _dec(tomatoes['needed']) == Decimal('6')
        assert _dec(tomatoes['shortage']) == Decimal('0')

    def test_a_part_of_a_pack_reads_in_the_unit_the_line_names(
        self, kitchen: Kitchen
    ) -> None:
        """0.4 of a 1 kg bag is 400 g, and only that share is charged."""
        g = _uom(kitchen.db, 'g')
        rye = ProductTemplate(
            organization_id=kitchen.org.id,
            name='Rye flour',
            sku=f'SKU-{uuid.uuid4().hex[:8]}',
            uom_id=kitchen.pcs.id,
            weight_value=Decimal('1000'),
            weight_uom_id=g.id,
        )
        kitchen.db.add(rye)
        kitchen.db.commit()
        kitchen.db.refresh(rye)
        post_on_shelf(
            kitchen.client,
            kitchen.headers,
            rye,
            kitchen.pantry.id,
            '2',
            purchase_price='5.49',
        )
        recipe = kitchen.post(
            RECIPES,
            {
                'output_template_id': str(kitchen.sauce.id),
                'name': 'Rye loaf',
                'batch_yield_qty': '1',
            },
            expect=201,
        )
        kitchen.post(
            f'{RECIPES}/{recipe["id"]}/bom-lines',
            {
                'child_template_id': str(rye.id),
                'qty_per_batch': '1000',
                'unit': 'g',
                'uom_id': str(g.id),
            },
            expect=201,
        )

        preview = kitchen.post(
            f'{ORDERS}/preview',
            {
                'output_template_id': str(kitchen.sauce.id),
                'recipe_id': recipe['id'],
                'planned_qty': '1',
                'output_location_id': str(kitchen.pantry.id),
                'used': kitchen.used((rye, '0.4')),
            },
        )

        # 0.4 of a bag at 5.49 is 2.20, not the bag the formula takes.
        assert _dec(preview['total_cost']) == Decimal('2.20')
        (row,) = preview['ingredients']
        assert row['uom_symbol'] == 'g'
        assert _dec(row['needed']) == Decimal('400')
        assert _dec(row['shortage']) == Decimal('0')
