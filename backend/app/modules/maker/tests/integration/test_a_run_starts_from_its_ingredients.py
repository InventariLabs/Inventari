"""A production run can start from the ingredients put in.

A cook knows what went into the pot and only afterwards what came out. Such a
run states the quantity of every ingredient; its planned quantity is the
estimate of what they give, by weight or by the limiting ingredient, which the
recipe remembers. The stated quantities are what leaves stock, the formula's
standard for the planned run stands beside each, coming out above the
estimate is never refused, and the recipe reads the yields of its recent runs.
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
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from app.modules.maker.models import MakerModuleSettings
from tests.integration._shelf import post_on_shelf, put_on_shelf, run_in_async_session

pytestmark = pytest.mark.integration

PRODUCTION = '/api/v1/maker/production'
ORDERS = f'{PRODUCTION}/orders'


@pytest.fixture
def org(h: ModuleTestHelper) -> Organization:
    return h.create_org(
        'Passata Kitchen', ['core', 'items', 'locations', 'categories', 'maker']
    )


@pytest.fixture
def user(h: ModuleTestHelper, org: Organization) -> User:
    return h.create_user(org, email='preserves@example.com')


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


class Passata:
    """Eight jars from 5 kg of tomatoes and 5 onions of 100 g: 5.5 kg in."""

    def __init__(
        self,
        db: Session,
        client: TestClient,
        org: Organization,
        headers: dict[str, str],
        pantry: StorageLocation,
        *,
        onion_weighs: str | None = '100',
        output_unit: str = 'pcs',
        onion_group: str | None = None,
    ) -> None:
        self.db, self.client, self.headers = db, client, headers
        self.pantry = pantry
        self.kg, self.g = _uom(db, 'kg'), _uom(db, 'g')
        self.pcs = _uom(db, 'pcs')
        self.tomatoes = self._template(org, 'Tomatoes', self.kg)
        self.onions = self._template(org, 'Onions', self.pcs, weight=onion_weighs)
        self.jars = self._template(org, 'Passata', _uom(db, output_unit))
        recipe = client.post(
            '/api/v1/maker/recipes',
            headers=headers,
            json={
                'output_template_id': str(self.jars.id),
                'name': 'Passata',
                'batch_yield_qty': '8',
                'is_default': True,
            },
        )
        assert recipe.status_code == 201, recipe.text
        self.recipe_id: str = recipe.json()['id']
        for template, qty, uom in (
            (self.tomatoes, '5', self.kg),
            (self.onions, '5', self.pcs),
        ):
            line = client.post(
                f'/api/v1/maker/recipes/{self.recipe_id}/bom-lines',
                headers=headers,
                json={
                    'child_template_id': str(template.id),
                    'qty_per_batch': qty,
                    'unit': uom.symbol,
                    'uom_id': str(uom.id),
                    'group_name': onion_group if template is self.onions else None,
                },
            )
            assert line.status_code == 201, line.text

    def _template(
        self, org: Organization, name: str, uom: Uom, *, weight: str | None = None
    ) -> ProductTemplate:
        template = ProductTemplate(
            organization_id=org.id,
            name=name,
            sku=f'SKU-{uuid.uuid4().hex[:8]}',
            uom_id=uom.id,
            weight_value=Decimal(weight) if weight else None,
            weight_uom_id=self.g.id if weight else None,
        )
        self.db.add(template)
        self.db.commit()
        self.db.refresh(template)
        return template

    def stock(self, tomatoes: str = '30', onions: str = '30') -> None:
        post_on_shelf(
            self.client,
            self.headers,
            self.tomatoes,
            self.pantry.id,
            tomatoes,
            purchase_price='2.00',
        )
        post_on_shelf(
            self.client,
            self.headers,
            self.onions,
            self.pantry.id,
            onions,
            purchase_price='0.50',
        )

    def ingredients(self, tomatoes: str, onions: str) -> list[dict[str, str]]:
        return [
            {'template_id': str(self.tomatoes.id), 'qty': tomatoes},
            {'template_id': str(self.onions.id), 'qty': onions},
        ]

    def run(
        self, tomatoes: str, onions: str, method: str = 'WEIGHT', **extra: Any
    ) -> dict[str, Any]:
        return {
            'output_template_id': str(self.jars.id),
            'output_location_id': str(self.pantry.id),
            'from_ingredients': {
                'method': method,
                'ingredients': self.ingredients(tomatoes, onions),
            },
            **extra,
        }

    def estimate(self, **body: Any) -> dict[str, Any]:
        response = self.client.post(
            f'{ORDERS}/estimate',
            headers=self.headers,
            json={'output_template_id': str(self.jars.id), **body},
        )
        assert response.status_code == 200, response.text
        return cast(dict[str, Any], response.json())

    def post(
        self, path: str, body: dict[str, Any] | None = None, expect: int = 200
    ) -> dict[str, Any]:
        response = self.client.post(path, headers=self.headers, json=body or {})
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

    def line(self, order: dict[str, Any], template: ProductTemplate) -> dict[str, Any]:
        rows = [
            row
            for row in order['lines']
            if row['child_template_id'] == str(template.id)
        ]
        assert len(rows) == 1, order['lines']
        return cast(dict[str, Any], rows[0])


@pytest.fixture
def passata(
    db_session: Session,
    client: TestClient,
    org: Organization,
    headers: dict[str, str],
    pantry: StorageLocation,
) -> Passata:
    return Passata(db_session, client, org, headers, pantry)


def _dec(value: str | None) -> Decimal:
    assert value is not None
    return Decimal(value)


class TestTheEstimate:
    def test_the_form_starts_from_one_batch_of_the_recipe(
        self, passata: Passata
    ) -> None:
        """Every line at one batch, estimated at the recipe's own yield."""
        answer = passata.estimate()

        assert answer['method'] == 'WEIGHT'
        assert [
            (row['name'], _dec(row['batch_qty']), row['uom_symbol'])
            for row in answer['ingredients']
        ] == [('Tomatoes', Decimal('5'), 'kg'), ('Onions', Decimal('5'), 'pcs')]
        assert _dec(answer['planned_qty']) == Decimal('8')
        assert _dec(answer['batch_weight_g']) == Decimal('5500')

    def test_by_weight_the_total_weight_put_in_decides(self, passata: Passata) -> None:
        """11 kg put in against 5.5 kg a batch: two batches, sixteen jars."""
        answer = passata.estimate(
            method='WEIGHT', ingredients=passata.ingredients('10.5', '5')
        )

        assert _dec(answer['weight_in_g']) == Decimal('11000')
        assert _dec(answer['batches']) == Decimal('2')
        assert _dec(answer['planned_qty']) == Decimal('16')

    def test_by_the_limiting_ingredient_the_scarcest_decides(
        self, passata: Passata
    ) -> None:
        """Three batches of tomatoes and one of onions give one batch."""
        answer = passata.estimate(
            method='LIMITING', ingredients=passata.ingredients('15', '5')
        )

        assert _dec(answer['planned_qty']) == Decimal('8')
        assert answer['limiting_name'] == 'Onions'

    def test_an_ingredient_put_in_as_zero_does_not_limit(
        self, passata: Passata
    ) -> None:
        answer = passata.estimate(
            method='LIMITING', ingredients=passata.ingredients('10', '0')
        )

        assert _dec(answer['planned_qty']) == Decimal('16')
        assert answer['skipped'] == ['Onions']

    def test_weight_names_the_ingredient_without_weight(
        self,
        db_session: Session,
        client: TestClient,
        org: Organization,
        headers: dict[str, str],
        pantry: StorageLocation,
    ) -> None:
        """No estimate and no run by weight; the other method still answers."""
        passata = Passata(db_session, client, org, headers, pantry, onion_weighs=None)

        by_weight = passata.estimate(
            method='WEIGHT', ingredients=passata.ingredients('5', '5')
        )
        assert by_weight['problem'] == 'weight'
        assert by_weight['unweighed'] == ['Onions']
        assert by_weight['planned_qty'] is None
        refusal = passata.post(ORDERS, passata.run('5', '5'), expect=400)
        assert 'Onions' in refusal['detail']['message']

        limiting = passata.estimate(
            method='LIMITING', ingredients=passata.ingredients('5', '5')
        )
        assert _dec(limiting['planned_qty']) == Decimal('8')

    def test_an_ingredient_without_weight_does_not_stop_a_run_nobody_asked_to_weigh(
        self,
        db_session: Session,
        client: TestClient,
        org: Organization,
        headers: dict[str, str],
        pantry: StorageLocation,
    ) -> None:
        """Asked no method, the recipe is counted by the ingredient that runs out."""
        passata = Passata(db_session, client, org, headers, pantry, onion_weighs=None)

        one_batch = passata.estimate()
        assert one_batch['method'] == 'LIMITING'
        assert one_batch['problem'] is None

        answer = passata.estimate(ingredients=passata.ingredients('5', '5'))
        assert _dec(answer['planned_qty']) == Decimal('8')
        passata.stock()
        order = passata.post(
            ORDERS, passata.run('5', '5', method=answer['method']), expect=201
        )
        assert _dec(order['planned_qty']) == Decimal('8')

    def test_another_category_converts_through_the_weight_per_unit(
        self, passata: Passata
    ) -> None:
        """1 kg of 100 g onions is ten of them: two batches' worth."""
        ingredients = passata.ingredients('10', '1')
        ingredients[1]['uom_id'] = str(passata.kg.id)

        answer = passata.estimate(method='LIMITING', ingredients=ingredients)

        assert _dec(answer['planned_qty']) == Decimal('16')

    def test_a_fraction_of_a_counted_product_is_refused_by_name(
        self, passata: Passata
    ) -> None:
        """1.05 kg of 100 g onions is ten and a half: no stock can give that."""
        run = passata.run('5', '1.05', method='LIMITING')
        run['from_ingredients']['ingredients'][1]['uom_id'] = str(passata.kg.id)

        refusal = passata.post(ORDERS, run, expect=400)

        assert 'Onions' in refusal['detail']['message']

    def test_a_unit_nothing_converts_is_refused_by_name(
        self,
        db_session: Session,
        client: TestClient,
        org: Organization,
        headers: dict[str, str],
        pantry: StorageLocation,
    ) -> None:
        passata = Passata(db_session, client, org, headers, pantry, onion_weighs=None)
        run = passata.run('5', '1', method='LIMITING')
        run['from_ingredients']['ingredients'][1]['uom_id'] = str(passata.kg.id)

        refusal = passata.post(ORDERS, run, expect=400)

        assert 'Onions' in refusal['detail']['message']

    def test_every_ingredient_is_stated(self, passata: Passata) -> None:
        run = passata.run('5', '5')
        del run['from_ingredients']['ingredients'][1]

        refusal = passata.post(ORDERS, run, expect=400)

        assert 'Onions' in refusal['detail']['message']

    def test_a_run_is_sized_one_way(self, passata: Passata) -> None:
        """A quantity to make and the ingredients put in cannot both size it."""
        passata.stock()
        both = passata.run('5', '5', planned_qty='8')

        refusal = passata.post(ORDERS, both, expect=422)

        assert 'one way' in str(refusal)

    def test_the_recipe_remembers_the_method(
        self, passata: Passata, db_session: Session
    ) -> None:
        """The method of the last run is the next run's default, and journalled."""
        passata.stock()
        passata.post(ORDERS, passata.run('5', '5', method='LIMITING'), expect=201)

        assert passata.estimate()['method'] == 'LIMITING'
        entries = db_session.scalars(
            select(AuditLog).where(AuditLog.target_id == uuid.UUID(passata.recipe_id))
        ).all()
        assert any('estimate_method' in str(entry.snapshot) for entry in entries)


class TestALineNothingWeighs:
    """By weight it is left out and named, as the recipe page leaves it out."""

    @pytest.fixture
    def sauce(
        self,
        db_session: Session,
        client: TestClient,
        org: Organization,
        headers: dict[str, str],
        pantry: StorageLocation,
    ) -> Passata:
        """8 kg from 5 kg of tomatoes and 5 onions counted, with no weight."""
        return Passata(
            db_session,
            client,
            org,
            headers,
            pantry,
            onion_weighs=None,
            output_unit='kg',
        )

    def test_the_recipes_own_quantities_give_the_yield_its_page_states(
        self, sauce: Passata
    ) -> None:
        """A tenth lost on 5 kg of tomatoes is 4.5 kg, on the page and in the run."""
        recipe = sauce.client.patch(
            f'/api/v1/maker/recipes/{sauce.recipe_id}',
            headers=sauce.headers,
            json={'expected_loss_pct': '10'},
        )
        assert recipe.status_code == 200, recipe.text
        page = sauce.get(f'/api/v1/maker/recipes/{sauce.recipe_id}')
        assert page['loss_leaves_out'] == ['Onions']

        answer = sauce.estimate()

        assert answer['problem'] is None
        assert _dec(answer['planned_qty']) == _dec(page['batch_yield_qty'])
        assert _dec(answer['planned_qty']) == Decimal('4.5')
        assert answer['unweighed'] == ['Onions']

    def test_the_weighed_lines_size_the_run_and_it_is_planned(
        self, sauce: Passata
    ) -> None:
        """Twice the tomatoes are two batches, however many onions go in."""
        sauce.stock()

        answer = sauce.estimate(ingredients=sauce.ingredients('10', '3'))

        assert _dec(answer['weight_in_g']) == Decimal('10000')
        assert _dec(answer['batch_weight_g']) == Decimal('5000')
        assert _dec(answer['planned_qty']) == Decimal('16')
        # What went in weighs more than the lines read, so it bounds nothing.
        assert answer['put_in_qty'] is None
        order = sauce.post(ORDERS, sauce.run('10', '3'), expect=201)
        assert _dec(order['planned_qty']) == Decimal('16')

    def test_a_run_with_no_line_to_weigh_is_refused(self, sauce: Passata) -> None:
        recipe = sauce.get(f'/api/v1/maker/recipes/{sauce.recipe_id}')
        tomatoes = next(
            line
            for line in recipe['lines']
            if line['child_template_id'] == str(sauce.tomatoes.id)
        )
        removed = sauce.client.delete(
            f'/api/v1/maker/bom/{tomatoes["id"]}', headers=sauce.headers
        )
        assert removed.status_code == 204, removed.text

        answer = sauce.estimate(method='WEIGHT')

        assert answer['problem'] == 'weight'
        assert answer['unweighed'] == ['Onions']
        assert answer['planned_qty'] is None

    def test_a_stand_in_nothing_weighs_is_the_one_named(
        self,
        db_session: Session,
        client: TestClient,
        org: Organization,
        headers: dict[str, str],
        pantry: StorageLocation,
    ) -> None:
        """The class line weighs; the product filling it here does not."""
        sauce = Passata(
            db_session,
            client,
            org,
            headers,
            pantry,
            output_unit='kg',
            onion_group='Alliums',
        )
        shallots = sauce._template(org, 'Shallots', sauce.pcs)

        answer = sauce.estimate(
            ingredients=[
                {'template_id': str(sauce.tomatoes.id), 'qty': '5'},
                {
                    'template_id': str(shallots.id),
                    'qty': '5',
                    'fills': str(sauce.onions.id),
                },
            ]
        )

        assert answer['unweighed'] == ['Shallots']
        assert _dec(answer['batch_weight_g']) == Decimal('5000')


class TestARunAlreadyMade:
    def test_what_went_in_reads_in_the_output_unit(self, passata: Passata) -> None:
        """6 kg of tomatoes and 5 onions of 100 g are 6.5 kg in — but jars count pieces."""
        passata.stock()

        order = passata.post(
            f'{ORDERS}/made', passata.run('6', '5', actual_qty='6'), expect=201
        )

        assert order['from_ingredients']['put_in_qty'] is None

    def test_what_went_in_leaves_stock_beside_the_standard(
        self, passata: Passata
    ) -> None:
        """6 kg of tomatoes went in, so 6 kg leave, whatever the formula says.

        Fourteen jars came out of 1.2 batches' tomatoes and one of onions: each
        line keeps what the formula would have taken for fourteen jars' worth.
        """
        passata.stock()

        order = passata.post(
            f'{ORDERS}/made', passata.run('6', '5', actual_qty='9'), expect=201
        )

        batches = Decimal('6.5') / Decimal('5.5')
        assert passata.on_hand(passata.tomatoes) == Decimal('24')
        assert passata.on_hand(passata.onions) == Decimal('25')
        assert passata.on_hand(passata.jars) == Decimal('9')
        # 9.45 jars, estimated in whole ones.
        assert _dec(order['planned_qty']) == (8 * batches).quantize(Decimal('1'))
        tomatoes = passata.line(order, passata.tomatoes)
        assert _dec(tomatoes['consumed_qty']) == Decimal('6')
        standard = Decimal('5') * Decimal('9') / Decimal('8')
        assert abs(_dec(tomatoes['estimated_qty']) - standard) < Decimal('0.001')
        run = order['from_ingredients']
        assert [_dec(row['qty']) for row in run['ingredients']] == [
            Decimal('6'),
            Decimal('5'),
        ]

    def test_above_the_estimate_is_never_refused(
        self, passata: Passata, org: Organization, db_session: Session
    ) -> None:
        """Overproduction switched off gates targets, and an estimate is not one."""
        db_session.add(
            MakerModuleSettings(organization_id=org.id, allow_overproduction=False)
        )
        db_session.commit()
        passata.stock()

        order = passata.post(
            f'{ORDERS}/made', passata.run('5', '5', actual_qty='10'), expect=201
        )

        assert order['overproduced'] is False
        assert _dec(order['scrap_qty']) == Decimal('0')
        run = order['from_ingredients']
        assert _dec(run['recipe_yield_qty']) == Decimal('8')
        assert _dec(run['batch_yield_qty']) == Decimal('10')
        assert _dec(run['loss_percent']) == Decimal('-25')

    def test_closing_states_the_yield_and_the_loss_in_money(
        self, passata: Passata
    ) -> None:
        """Six jars of an estimated eight: a quarter of 12.50 is lost."""
        passata.stock()

        order = passata.post(
            f'{ORDERS}/made', passata.run('5', '5', actual_qty='6'), expect=201
        )

        run = order['from_ingredients']
        assert _dec(order['total_cost']) == Decimal('12.50')
        assert _dec(run['batch_yield_qty']) == Decimal('6')
        assert _dec(run['loss_percent']) == Decimal('25')
        assert _dec(run['loss_cost']) == Decimal('3.13')

    def test_the_loss_is_read_against_what_went_in_not_the_rounded_estimate(
        self, passata: Passata
    ) -> None:
        """6.5 kg in give 9.45 jars, estimated as 9: nine jars are still short."""
        passata.stock()

        order = passata.post(
            f'{ORDERS}/made', passata.run('6', '5', actual_qty='9'), expect=201
        )

        assert _dec(order['planned_qty']) == Decimal('9')
        assert order['planned_is_estimate'] is True
        run = order['from_ingredients']
        assert _dec(run['batch_yield_qty']) == Decimal('7.6154')
        # 9 of 9.4545 jars: 4.8% of the 14.50 the ingredients cost.
        assert _dec(run['loss_percent']) == Decimal('4.8')
        assert _dec(run['loss_cost']) == Decimal('0.70')
        listed = passata.get(ORDERS)['items']
        assert [row['planned_is_estimate'] for row in listed] == [True]

    def test_an_ingredient_left_out_keeps_its_standard(self, passata: Passata) -> None:
        passata.stock()

        order = passata.post(
            f'{ORDERS}/made',
            passata.run('10', '0', method='LIMITING', actual_qty='16'),
            expect=201,
        )

        onions = passata.line(order, passata.onions)
        assert _dec(onions['consumed_qty']) == Decimal('0')
        assert _dec(onions['estimated_qty']) == Decimal('10')
        assert passata.on_hand(passata.onions) == Decimal('30')
        record = passata.get(f'{ORDERS}/{order["id"]}/record')
        assert [row['template_name'] for row in record['ingredients']] == ['Tomatoes']
        assert record['uncosted_ingredients'] == 0
        listed = passata.get(ORDERS)['items'][0]
        assert listed['uncosted_ingredients'] == 0


class TestAPlannedRun:
    def test_it_is_judged_and_closed_by_what_it_states(self, passata: Passata) -> None:
        """Shortage, needs, batches and completion all read the stated quantities.

        The formula for sixteen jars asks 10 kg and 10 onions; this run states
        12 kg and 9, and 11 kg are on the shelf.
        """
        passata.stock(tomatoes='11')
        order = passata.post(
            ORDERS,
            passata.run('12', '9', method='LIMITING', confirm_shortage=True),
            expect=201,
        )
        # 1.8 batches of onions: 14.4 jars, estimated in whole ones.
        assert _dec(order['planned_qty']) == Decimal('14')
        assert [
            (row['child_template_name'], _dec(row['needed']))
            for row in order['shortage_items']
        ] == [('Tomatoes', Decimal('12'))]
        assert [_dec(row['needed']) for row in order['coverage_items']] == [
            Decimal('12')
        ]
        needs = passata.get(f'{PRODUCTION}/needs', order_id=order['id'])
        assert {_dec(row['needed']) for row in needs['rows']} == {
            Decimal('12'),
            Decimal('9'),
        }
        preview = passata.client.get(
            f'/api/v1/maker/breakdown/{passata.jars.id}',
            headers=passata.headers,
            params={
                'qty': order['planned_qty'],
                'recipe_id': passata.recipe_id,
                'order_id': order['id'],
            },
        ).json()
        assert {_dec(row['consumed_qty']) for row in preview['entries']} == {
            Decimal('12'),
            Decimal('9'),
        }

        passata.stock(tomatoes='1', onions='1')
        passata.post(f'{ORDERS}/{order["id"]}/complete', {'actual_qty': '15'})
        closed = passata.get(f'{ORDERS}/{order["id"]}')

        assert passata.on_hand(passata.tomatoes) == Decimal('0')
        assert _dec(passata.line(closed, passata.onions)['consumed_qty']) == Decimal(
            '9'
        )

    def test_lot_choices_add_up_to_what_went_in(
        self,
        passata: Passata,
        org: Organization,
        user: User,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        lots = [
            StockLot(
                organization_id=org.id,
                product_template_id=passata.tomatoes.id,
                name=name,
            )
            for name in ('T-1', 'T-2')
        ]
        passata.db.add_all(lots)
        passata.db.commit()
        first, second = lots[0].id, lots[1].id

        async def _put(session: AsyncSession) -> None:
            for lot_id in (first, second):
                await put_on_shelf(
                    session,
                    user,
                    passata.tomatoes,
                    passata.pantry.id,
                    5,
                    lot_id=lot_id,
                )

        run_in_async_session(async_engine_fixture, _put)
        passata.stock(tomatoes='0.001')
        order = passata.post(ORDERS, passata.run('7', '5'), expect=201)

        plan = passata.get(
            f'{PRODUCTION}/ingredient-batches',
            output_template_id=str(passata.jars.id),
            planned_qty=order['planned_qty'],
            output_location_id=str(passata.pantry.id),
            recipe_id=passata.recipe_id,
            order_id=order['id'],
        )
        unsaved = passata.post(f'{ORDERS}/preview', passata.run('7', '5'))
        for rows in (plan['ingredients'], unsaved['ingredient_batches']):
            needed = {row['template_name']: _dec(row['needed']) for row in rows}
            assert needed == {'Tomatoes': Decimal('7'), 'Onions': Decimal('5')}

        closed = passata.post(
            f'{ORDERS}/{order["id"]}/complete',
            {
                'ingredient_lots': [
                    {
                        'template_id': str(passata.tomatoes.id),
                        'lot_id': str(second),
                        'quantity': '5',
                    },
                    {
                        'template_id': str(passata.tomatoes.id),
                        'lot_id': str(first),
                        'quantity': '2',
                    },
                ]
            },
        )
        assert closed['status'] == 'COMPLETED'

    def test_the_preview_and_a_copy_read_what_went_in(self, passata: Passata) -> None:
        passata.stock()
        preview = passata.post(f'{ORDERS}/preview', passata.run('6', '5'))
        assert {_dec(row['consumed_qty']) for row in preview['entries']} == {
            Decimal('6'),
            Decimal('5'),
        }

        order = passata.post(ORDERS, passata.run('6', '5'), expect=201)
        copy = passata.post(f'{ORDERS}/{order["id"]}/duplicate', expect=201)

        assert (
            copy['from_ingredients']['ingredients']
            == (order['from_ingredients']['ingredients'])
        )
        assert copy['planned_qty'] == order['planned_qty']

    def test_the_preview_costs_a_unit_of_what_came_out(self, passata: Passata) -> None:
        """12.50 of ingredients over the five jars that came out, not the eight."""
        passata.stock()

        preview = passata.post(
            f'{ORDERS}/preview', passata.run('5', '5', actual_qty='5')
        )

        assert _dec(preview['unit_cost']) == Decimal('2.5')
        assert _dec(preview['planned_qty']) == Decimal('5')

    def test_its_quantity_is_not_edited(self, passata: Passata) -> None:
        passata.stock()
        order = passata.post(ORDERS, passata.run('5', '5'), expect=201)

        response = passata.client.patch(
            f'{ORDERS}/{order["id"]}',
            headers=passata.headers,
            json={'planned_qty': '20'},
        )

        assert response.status_code == 400, response.text

    def test_a_staged_run_takes_portions_past_the_estimate(
        self, passata: Passata
    ) -> None:
        """Ten jars bottled from an estimated eight; the cost is booked once."""
        passata.stock()
        order = passata.post(ORDERS, passata.run('5', '5'), expect=201)
        path = f'{ORDERS}/{order["id"]}'
        started = passata.post(f'{path}/start')
        assert _dec(started['material_cost']) == Decimal('12.50')

        passata.post(f'{path}/portions', {'qty': '7'}, expect=201)
        passata.post(f'{path}/portions', {'qty': '3'}, expect=201)
        closed = passata.post(f'{path}/finish', {'actual_qty': '10'})

        booked = sum(
            _dec(row['qty']) * _dec(row['unit_cost']) for row in closed['portions']
        )
        assert booked <= Decimal('12.50')
        assert _dec(closed['from_ingredients']['batch_yield_qty']) == Decimal('10')
        standard = passata.line(closed, passata.tomatoes)['estimated_qty']
        # The standard stays the plan the run was opened at (8 jars), not
        # rescaled to the 10 that came out.
        assert _dec(standard) == Decimal('5')


class TestTheRecipesYields:
    def test_recent_runs_average_and_set_the_yield(
        self, passata: Passata, db_session: Session
    ) -> None:
        """9 jars and 6 jars from a batch each: 7.5 on average."""
        passata.stock()
        for jars in ('9', '6'):
            passata.post(
                f'{ORDERS}/made',
                passata.run('5', '5', actual_qty=jars),
                expect=201,
            )
        passata.post(
            f'{ORDERS}/made',
            {
                'output_template_id': str(passata.jars.id),
                'output_location_id': str(passata.pantry.id),
                'planned_qty': '8',
            },
            expect=201,
        )

        yields = passata.get(f'/api/v1/maker/recipes/{passata.recipe_id}/yields')

        assert [_dec(row['yield_qty']) for row in yields['runs']] == [
            Decimal('6'),
            Decimal('9'),
        ]
        assert _dec(yields['average_yield_qty']) == Decimal('7.5')
        assert [row['name'] for row in yields['runs'][0]['ingredients']] == [
            'Tomatoes',
            'Onions',
        ]
        response = passata.client.patch(
            f'/api/v1/maker/recipes/{passata.recipe_id}',
            headers=passata.headers,
            json={'batch_yield_qty': yields['average_yield_qty']},
        )
        assert response.status_code == 200, response.text
        # The recipe's yield is the average; jars are still counted whole.
        assert _dec(passata.estimate()['batch_yield_qty']) == Decimal('7.5')
        entries = db_session.scalars(
            select(AuditLog).where(AuditLog.target_id == uuid.UUID(passata.recipe_id))
        ).all()
        assert any('batch_yield_qty' in str(entry.snapshot) for entry in entries)


class TestAPlanSizedFromIngredientsIsSizedAgain:
    """The plan said what would go in; on the day, something else does."""

    def test_the_new_amounts_are_what_the_start_takes(self, passata: Passata) -> None:
        passata.stock()
        planned = passata.post(ORDERS, passata.run('5', '5'), expect=201)

        resized = passata.client.patch(
            f'{ORDERS}/{planned["id"]}',
            headers=passata.headers,
            json={'from_ingredients': passata.run('10', '10')['from_ingredients']},
        )
        assert resized.status_code == 200, resized.text
        started = passata.post(f'{ORDERS}/{planned["id"]}/start')

        assert _dec(resized.json()['planned_qty']) == 2 * _dec(planned['planned_qty'])
        assert _dec(passata.line(started, passata.tomatoes)['consumed_qty']) == 10
        assert passata.on_hand(passata.tomatoes) == Decimal('20')

    def test_two_sizes_at_once_are_refused(self, passata: Passata) -> None:
        passata.stock()
        planned = passata.post(ORDERS, passata.run('5', '5'), expect=201)

        refused = passata.client.patch(
            f'{ORDERS}/{planned["id"]}',
            headers=passata.headers,
            json={
                'planned_qty': '4',
                'from_ingredients': passata.run('10', '10')['from_ingredients'],
            },
        )

        assert refused.status_code == 422, refused.text
