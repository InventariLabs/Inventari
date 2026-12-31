"""Production counts the way a home cook does.

A sausage is made from meat sorted into classes — lean, medium, fatty — and
which cut fills a class is the cook's choice on the day. A ham loses a quarter
of its weight in the smokehouse, which is the recipe working, not failing; ten
days of curing are waiting, not work. A batch that turned out especially well
is marked, to be made again the same way.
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
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from tests.integration._shelf import post_on_shelf, put_on_shelf, run_in_async_session

pytestmark = pytest.mark.integration

RECIPES = '/api/v1/maker/recipes'
ORDERS = '/api/v1/maker/production/orders'


@pytest.fixture
def org(h: ModuleTestHelper) -> Organization:
    return h.create_org(
        'Home Smokehouse', ['core', 'items', 'locations', 'categories', 'maker']
    )


@pytest.fixture
def user(h: ModuleTestHelper, org: Organization) -> User:
    return h.create_user(org, email='smokehouse@example.com')


@pytest.fixture
def headers(h: ModuleTestHelper, user: User) -> dict[str, str]:
    return h.get_auth_headers(user)


@pytest.fixture
def cellar(h: ModuleTestHelper, org: Organization, user: User) -> StorageLocation:
    return h.create_storage_location(
        org, h.create_storage_type('Cellar', 'PANTRY'), user, name='Cellar'
    )


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, symbol
    return uom


def _dec(value: object) -> Decimal:
    assert value is not None
    return Decimal(str(value))


class Sausage:
    """1 kg of meat a batch — class I 600 g, II 300 g, III 100 g — and 18 g of salt."""

    def __init__(
        self,
        db: Session,
        client: TestClient,
        org: Organization,
        headers: dict[str, str],
        cellar: StorageLocation,
    ) -> None:
        self.db, self.client, self.headers, self.cellar = db, client, headers, cellar
        self.kg, self.g, self.pcs = _uom(db, 'kg'), _uom(db, 'g'), _uom(db, 'pcs')
        self.shoulder = self._template(org, 'Pork shoulder', self.kg)
        self.belly = self._template(org, 'Pork belly', self.kg)
        self.jowl = self._template(org, 'Pork jowl', self.kg)
        self.ham = self._template(org, 'Pork ham', self.kg)
        self.salt = self._template(org, 'Curing salt', self.kg)
        self.casing = self._template(org, 'Casing', self.pcs)
        self.sausage = self._template(org, 'Sausage', self.kg)
        recipe = self.call(
            'post',
            RECIPES,
            {
                'output_template_id': str(self.sausage.id),
                'name': 'Sausage',
                'batch_yield_qty': '1',
                'is_default': True,
            },
            expect=201,
        )
        self.recipe_id: str = recipe['id']
        for template, qty, uom, group in (
            (self.shoulder, '0.6', self.kg, 'Class I'),
            (self.belly, '0.3', self.kg, 'Class II'),
            (self.jowl, '0.1', self.kg, 'Class III'),
            (self.salt, '18', self.g, None),
        ):
            self.add_line(template, qty, uom, group=group)

    def _template(self, org: Organization, name: str, uom: Uom) -> ProductTemplate:
        template = ProductTemplate(
            organization_id=org.id,
            name=name,
            sku=f'SKU-{uuid.uuid4().hex[:8]}',
            uom_id=uom.id,
        )
        self.db.add(template)
        self.db.commit()
        self.db.refresh(template)
        return template

    def call(
        self, method: str, path: str, body: Any = None, expect: int = 200
    ) -> dict[str, Any]:
        response = getattr(self.client, method)(
            path, headers=self.headers, **({'json': body} if body is not None else {})
        )
        assert response.status_code == expect, response.text
        return cast(dict[str, Any], response.json())

    def add_line(
        self,
        template: ProductTemplate,
        qty: str,
        uom: Uom,
        *,
        group: str | None = None,
        expect: int = 201,
    ) -> dict[str, Any]:
        return self.call(
            'post',
            f'{RECIPES}/{self.recipe_id}/bom-lines',
            {
                'child_template_id': str(template.id),
                'qty_per_batch': qty,
                'unit': uom.symbol,
                'uom_id': str(uom.id),
                'group_name': group,
            },
            expect=expect,
        )

    def recipe(self) -> dict[str, Any]:
        return self.call('get', f'{RECIPES}/{self.recipe_id}')

    def patch_recipe(self, expect: int = 200, **body: Any) -> dict[str, Any]:
        return self.call('patch', f'{RECIPES}/{self.recipe_id}', body, expect=expect)

    def stock(self) -> None:
        for template, qty in (
            (self.shoulder, '10'),
            (self.belly, '10'),
            (self.jowl, '10'),
            (self.ham, '10'),
            (self.salt, '1'),
        ):
            post_on_shelf(
                self.client,
                self.headers,
                template,
                self.cellar.id,
                qty,
                purchase_price='20.00',
            )

    def put_in(
        self,
        class_one: str,
        class_two: str,
        class_three: str,
        salt_g: str,
        *,
        class_one_by: ProductTemplate | None = None,
        class_two_by: ProductTemplate | None = None,
    ) -> list[dict[str, Any]]:
        def filled(
            line: ProductTemplate, by: ProductTemplate | None, qty: str
        ) -> dict[str, Any]:
            if by is None:
                return {'template_id': str(line.id), 'qty': qty}
            return {'template_id': str(by.id), 'qty': qty, 'fills': str(line.id)}

        return [
            filled(self.shoulder, class_one_by, class_one),
            filled(self.belly, class_two_by, class_two),
            {'template_id': str(self.jowl.id), 'qty': class_three},
            {'template_id': str(self.salt.id), 'qty': salt_g},
        ]

    def estimate(self, ingredients: list[dict[str, Any]], expect: int = 200) -> Any:
        return self.call(
            'post',
            f'{ORDERS}/estimate',
            {
                'output_template_id': str(self.sausage.id),
                'method': 'WEIGHT',
                'ingredients': ingredients,
            },
            expect=expect,
        )

    def run(self, ingredients: list[dict[str, Any]], expect: int = 201) -> Any:
        return self.call(
            'post',
            ORDERS,
            {
                'output_template_id': str(self.sausage.id),
                'output_location_id': str(self.cellar.id),
                'from_ingredients': {'method': 'WEIGHT', 'ingredients': ingredients},
            },
            expect=expect,
        )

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

    def went_in(self, order_id: str) -> list[tuple[str, str, Decimal]]:
        """The two meat classes of a run: class, product, quantity put in."""
        order = self.call('get', f'{ORDERS}/{order_id}')
        return [
            (row['group_name'], row['name'], _dec(row['qty']))
            for row in order['from_ingredients']['ingredients'][:2]
        ]

    def complete(self, order_id: str, actual: str) -> dict[str, Any]:
        """Close the run and read it back whole, with its lines."""
        self.call('post', f'{ORDERS}/{order_id}/complete', {'actual_qty': actual})
        return self.call('get', f'{ORDERS}/{order_id}')


@pytest.fixture
def sausage(
    db_session: Session,
    client: TestClient,
    org: Organization,
    headers: dict[str, str],
    cellar: StorageLocation,
) -> Sausage:
    return Sausage(db_session, client, org, headers, cellar)


class TestMeatClasses:
    def test_a_line_keeps_the_class_it_stands_for(self, sausage: Sausage) -> None:
        lines = {
            line['child_template_name']: line for line in sausage.recipe()['lines']
        }

        assert lines['Pork shoulder']['group_name'] == 'Class I'
        assert lines['Curing salt']['group_name'] is None

    def test_a_class_is_taken_out_with_an_empty_name(self, sausage: Sausage) -> None:
        line = next(
            row
            for row in sausage.recipe()['lines']
            if row['child_template_name'] == 'Pork jowl'
        )

        edited = sausage.call(
            'patch',
            f'{RECIPES}/{sausage.recipe_id}/bom-lines/{line["id"]}',
            {'group_name': '  '},
        )

        assert edited['group_name'] is None

    def test_a_class_is_filled_at_the_run_with_another_product(
        self, sausage: Sausage
    ) -> None:
        """Ham stands in for shoulder as class I: the run takes ham."""
        sausage.stock()
        order = sausage.run(
            sausage.put_in('2', '1', '1', '72', class_one_by=sausage.ham)
        )

        done = sausage.complete(order['id'], '3.8')

        taken = {line['child_template_id'] for line in done['lines']}
        assert str(sausage.ham.id) in taken
        assert str(sausage.shoulder.id) not in taken
        went_in = {row['name']: row for row in done['from_ingredients']['ingredients']}
        assert went_in['Pork ham']['fills'] == str(sausage.shoulder.id)
        assert went_in['Pork ham']['group_name'] == 'Class I'
        assert went_in['Pork belly']['fills'] is None

    def test_the_split_of_classes_is_read_beside_the_recipe(
        self, sausage: Sausage
    ) -> None:
        """2 + 1 + 1 kg is 50/25/25 against the recipe's 60/30/10: a hint."""
        answer = sausage.estimate(
            sausage.put_in('2', '1', '1', '72', class_one_by=sausage.ham)
        )

        assert answer['problem'] is None
        assert [
            (
                row['group_name'],
                row['product_name'],
                _dec(row['recipe_percent']),
                _dec(row['percent']),
            )
            for row in answer['class_split']
        ] == [
            ('Class I', 'Pork ham', Decimal('60.0'), Decimal('50.0')),
            ('Class II', 'Pork belly', Decimal('30.0'), Decimal('25.0')),
            ('Class III', 'Pork jowl', Decimal('10.0'), Decimal('25.0')),
        ]

    def test_the_estimate_states_what_went_in_in_the_output_unit(
        self, sausage: Sausage
    ) -> None:
        """2 + 1 + 1 kg and 72 g in: 4.072 kg of sausage at most."""
        answer = sausage.estimate(sausage.put_in('2', '1', '1', '72'))

        assert _dec(answer['put_in_qty']) == Decimal('4.072')

    def test_a_line_that_is_no_class_takes_no_other_product(
        self, sausage: Sausage
    ) -> None:
        ingredients = sausage.put_in('0.6', '0.3', '0.1', '18')
        ingredients[3] = {
            'template_id': str(sausage.ham.id),
            'qty': '18',
            'fills': str(sausage.salt.id),
        }

        refusal = sausage.estimate(ingredients, expect=400)

        assert 'Curing salt' in refusal['detail']['message']

    def test_another_lines_own_product_fills_a_class(self, sausage: Sausage) -> None:
        """Belly is class II's own cut and goes in as class I too."""
        sausage.stock()
        ingredients = sausage.put_in('2', '1', '1', '72', class_one_by=sausage.belly)

        split = sausage.estimate(ingredients)['class_split']
        order = sausage.run(ingredients)
        done = sausage.complete(order['id'], '3.8')

        assert [row['product_name'] for row in split] == [
            'Pork belly',
            'Pork belly',
            'Pork jowl',
        ]
        assert [
            (row['name'], row['group_name'], row['fills'], _dec(row['qty']))
            for row in done['from_ingredients']['ingredients'][:2]
        ] == [
            ('Pork belly', 'Class I', str(sausage.shoulder.id), Decimal('2')),
            ('Pork belly', 'Class II', None, Decimal('1')),
        ]
        assert sum(
            _dec(line['consumed_qty'])
            for line in done['lines']
            if line['child_template_id'] == str(sausage.belly.id)
        ) == Decimal('3')
        assert sausage.on_hand(sausage.belly) == Decimal('7')
        assert sausage.on_hand(sausage.shoulder) == Decimal('10')

    @pytest.mark.parametrize(
        ('first', 'second'),
        [
            ({'fills': None}, {'fills': None}),
            ({'fills': None}, {'fills': 'shoulder'}),
            ({'fills': 'belly'}, {'fills': 'belly'}),
        ],
        ids=['own twice', 'own and filled', 'filled twice'],
    )
    def test_a_line_is_filled_only_once(
        self,
        sausage: Sausage,
        first: dict[str, str | None],
        second: dict[str, str | None],
    ) -> None:
        def entry(named: dict[str, str | None], product: ProductTemplate) -> Any:
            line = named['fills']
            if line is None:
                return {'template_id': str(sausage.shoulder.id), 'qty': '1'}
            return {
                'template_id': str(product.id),
                'qty': '1',
                'fills': str(getattr(sausage, line).id),
            }

        ingredients = sausage.put_in('0.6', '0.3', '0.1', '18')
        ingredients[:2] = [entry(first, sausage.ham), entry(second, sausage.jowl)]

        refusal = sausage.estimate(ingredients, expect=422)

        assert 'more than once' in refusal['detail'][0]['msg']

    def test_the_form_learns_how_each_unit_converts(self, sausage: Sausage) -> None:
        """Salt is written in grams: a kilogram is a thousand of them."""
        answer = sausage.call(
            'post',
            f'{ORDERS}/estimate',
            {'output_template_id': str(sausage.sausage.id)},
        )

        salt = next(
            row for row in answer['ingredients'] if row['name'] == 'Curing salt'
        )
        assert _dec(salt['grams_per_unit']) == Decimal('1')
        # Kept in kilograms to three places: a run takes whole grams.
        assert _dec(salt['qty_step']) == Decimal('1')
        factors = {
            option['symbol']: _dec(option['factor']) for option in salt['unit_options']
        }
        assert factors['kg'] == Decimal('1000')
        meat = next(
            row for row in answer['ingredients'] if row['name'] == 'Pork shoulder'
        )
        assert meat['group_name'] == 'Class I'
        assert _dec(meat['grams_per_unit']) == Decimal('1000')


class TestOneCutInTwoClasses:
    """A shoulder trimmed into lean and medium: one product on two lines.

    The run keeps what each class took; everything about the stock — what is
    needed, the batch, the amount really used — is the shoulder's, once.
    """

    def trimmed(
        self, sausage: Sausage, class_one: str = '2', class_two: str = '1'
    ) -> list[dict[str, Any]]:
        return sausage.put_in(
            class_one, class_two, '1', '72', class_two_by=sausage.shoulder
        )

    def of_shoulder(
        self, sausage: Sausage, rows: list[dict[str, Any]], key: str = 'template_id'
    ) -> list[dict[str, Any]]:
        return [row for row in rows if row[key] == str(sausage.shoulder.id)]

    def test_it_is_estimated_and_planned_as_one_need(self, sausage: Sausage) -> None:
        """6 kg and 5 kg ask 11 of the 10 on the shelf, though each fits alone."""
        sausage.stock()
        ingredients = self.trimmed(sausage, '6', '5')

        split = sausage.estimate(ingredients)['class_split']
        order = sausage.call(
            'post',
            ORDERS,
            {
                'output_template_id': str(sausage.sausage.id),
                'output_location_id': str(sausage.cellar.id),
                'from_ingredients': {'method': 'WEIGHT', 'ingredients': ingredients},
                'confirm_shortage': True,
            },
            expect=201,
        )

        assert [(row['group_name'], row['product_name']) for row in split][:2] == [
            ('Class I', 'Pork shoulder'),
            ('Class II', 'Pork shoulder'),
        ]
        for rows in (order['shortage_items'], order['coverage_items']):
            assert [
                (row['child_template_name'], _dec(row['needed'])) for row in rows
            ] == [('Pork shoulder', Decimal('11'))]

    def test_it_closes_with_the_amount_used_from_the_batch_chosen(
        self,
        sausage: Sausage,
        org: Organization,
        user: User,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        """3.1 kg used of the 3 planned: each class takes its part of the extra."""
        sausage.stock()
        lot = StockLot(
            organization_id=org.id,
            product_template_id=sausage.shoulder.id,
            name='S-1',
        )
        sausage.db.add(lot)
        sausage.db.commit()
        lot_id = lot.id

        async def _put(session: AsyncSession) -> None:
            await put_on_shelf(
                session, user, sausage.shoulder, sausage.cellar.id, 5, lot_id=lot_id
            )

        run_in_async_session(async_engine_fixture, _put)
        order = sausage.run(self.trimmed(sausage))
        preview = sausage.call(
            'post',
            f'{ORDERS}/preview',
            {
                'output_template_id': str(sausage.sausage.id),
                'output_location_id': str(sausage.cellar.id),
                'from_ingredients': {
                    'method': 'WEIGHT',
                    'ingredients': self.trimmed(sausage),
                },
            },
        )
        batches = self.of_shoulder(sausage, preview['ingredient_batches'])
        assert [_dec(row['needed']) for row in batches] == [Decimal('3')]

        sausage.call(
            'post',
            f'{ORDERS}/{order["id"]}/complete',
            {
                'actual_qty': '3.8',
                'used': [{'template_id': str(sausage.shoulder.id), 'qty': '3.1'}],
                'confirm_difference': True,
                'ingredient_lots': [
                    {
                        'template_id': str(sausage.shoulder.id),
                        'lot_id': str(lot_id),
                        'quantity': '3.1',
                    }
                ],
            },
        )

        closed = sausage.call('get', f'{ORDERS}/{order["id"]}')
        assert sorted(
            _dec(line['consumed_qty'])
            for line in self.of_shoulder(sausage, closed['lines'], 'child_template_id')
        ) == [Decimal('1.033'), Decimal('2.067')]
        assert sausage.on_hand(sausage.shoulder) == Decimal('11.9')
        assert sausage.went_in(order['id']) == [
            ('Class I', 'Pork shoulder', Decimal('2.067')),
            ('Class II', 'Pork shoulder', Decimal('1.033')),
        ]
        # 3.1 + 1 kg of meat and 72 g of salt, against 1.018 kg a batch.
        assert _dec(closed['from_ingredients']['put_in_qty']) == Decimal('4.172')

    def test_closing_as_planned_takes_both_classes_off_the_shelf(
        self, sausage: Sausage
    ) -> None:
        sausage.stock()
        order = sausage.run(self.trimmed(sausage))

        sausage.complete(order['id'], '3.8')

        assert sausage.on_hand(sausage.shoulder) == Decimal('7')
        assert sausage.went_in(order['id']) == [
            ('Class I', 'Pork shoulder', Decimal('2')),
            ('Class II', 'Pork shoulder', Decimal('1')),
        ]

    def test_a_finish_that_used_less_lowers_each_class_by_its_part(
        self, sausage: Sausage
    ) -> None:
        sausage.stock()
        order = sausage.run(self.trimmed(sausage))
        sausage.call('post', f'{ORDERS}/{order["id"]}/start', {})

        sausage.call(
            'post',
            f'{ORDERS}/{order["id"]}/finish',
            {
                'actual_qty': '2',
                'used': [{'template_id': str(sausage.shoulder.id), 'qty': '1.5'}],
                'confirm_difference': True,
            },
        )

        assert sausage.on_hand(sausage.shoulder) == Decimal('8.5')
        assert sausage.went_in(order['id']) == [
            ('Class I', 'Pork shoulder', Decimal('1')),
            ('Class II', 'Pork shoulder', Decimal('0.5')),
        ]
        # The stored consumption keeps both class lines, each at its share.
        closed = sausage.call('get', f'{ORDERS}/{order["id"]}')
        assert sorted(
            _dec(line['consumed_qty'])
            for line in self.of_shoulder(sausage, closed['lines'], 'child_template_id')
        ) == [Decimal('0.5'), Decimal('1')]

    def test_an_amount_used_of_a_cut_put_in_as_none_follows_the_recipe(
        self, sausage: Sausage
    ) -> None:
        """Nothing says which class took it: they share it as the recipe does."""
        sausage.stock()
        order = sausage.run(self.trimmed(sausage, '0', '0'))

        sausage.call(
            'post',
            f'{ORDERS}/{order["id"]}/complete',
            {
                'actual_qty': '1.5',
                'used': [{'template_id': str(sausage.shoulder.id), 'qty': '0.9'}],
                'confirm_difference': True,
            },
        )

        assert sausage.went_in(order['id']) == [
            ('Class I', 'Pork shoulder', Decimal('0.6')),
            ('Class II', 'Pork shoulder', Decimal('0.3')),
        ]
        # The two class lines the recipe states share the amount the same way.
        closed = sausage.call('get', f'{ORDERS}/{order["id"]}')
        assert sorted(
            _dec(line['consumed_qty'])
            for line in self.of_shoulder(sausage, closed['lines'], 'child_template_id')
        ) == [Decimal('0.3'), Decimal('0.6')]


class TestTheExpectedLoss:
    def test_a_stated_loss_sets_the_yield_from_what_a_batch_weighs(
        self, sausage: Sausage
    ) -> None:
        """1018 g go in; at 25% lost, 0.7635 kg come out."""
        recipe = sausage.patch_recipe(expected_loss_pct='25')

        assert _dec(recipe['expected_loss_pct']) == Decimal('25')
        assert _dec(recipe['batch_yield_qty']) == Decimal('0.7635')
        detail = sausage.recipe()
        assert _dec(detail['batch_weight_g']) == Decimal('1018')
        assert _dec(detail['implied_loss_pct']) == Decimal('25')

    def test_the_estimate_per_unit_counts_the_loss(self, sausage: Sausage) -> None:
        sausage.stock()
        before = _dec(sausage.recipe()['estimated_unit_cost'])

        sausage.patch_recipe(expected_loss_pct='25')

        after = _dec(sausage.recipe()['estimated_unit_cost'])
        assert after == pytest.approx(before / Decimal('0.7635'), rel=Decimal('0.001'))

    def test_a_new_ingredient_moves_the_yield_and_keeps_the_loss(
        self, sausage: Sausage
    ) -> None:
        sausage.patch_recipe(expected_loss_pct='25')
        pepper = ProductTemplate(
            organization_id=sausage.sausage.organization_id,
            name='Pepper',
            sku=f'SKU-{uuid.uuid4().hex[:8]}',
            uom_id=sausage.kg.id,
        )
        sausage.db.add(pepper)
        sausage.db.commit()

        sausage.add_line(pepper, '2', sausage.g)

        recipe = sausage.recipe()
        assert _dec(recipe['expected_loss_pct']) == Decimal('25')
        assert _dec(recipe['batch_yield_qty']) == Decimal('0.765')

    def test_a_yield_stated_outright_moves_the_loss(self, sausage: Sausage) -> None:
        sausage.patch_recipe(expected_loss_pct='25')

        recipe = sausage.patch_recipe(batch_yield_qty='0.8')

        # 1 - 800 / 1018
        assert _dec(recipe['expected_loss_pct']) == Decimal('21.41')

    def test_taking_the_loss_back_keeps_the_yield(self, sausage: Sausage) -> None:
        sausage.patch_recipe(expected_loss_pct='25')

        recipe = sausage.patch_recipe(expected_loss_pct=None)

        assert recipe['expected_loss_pct'] is None
        assert _dec(recipe['batch_yield_qty']) == Decimal('0.7635')

    def test_a_line_nothing_weighs_is_left_out_of_the_batch(
        self, sausage: Sausage
    ) -> None:
        """A casing counted in pieces is no mass the batch loses: 1018 g go in."""
        sausage.add_line(sausage.casing, '2', sausage.pcs)

        sausage.patch_recipe(expected_loss_pct='25')

        recipe = sausage.recipe()
        assert _dec(recipe['batch_weight_g']) == Decimal('1018')
        assert recipe['loss_leaves_out'] == ['Casing']
        assert _dec(recipe['batch_yield_qty']) == Decimal('0.7635')

    def test_a_batch_nothing_weighs_states_no_loss(self, sausage: Sausage) -> None:
        casings = sausage.call(
            'post',
            RECIPES,
            {'output_template_id': str(sausage.ham.id), 'name': 'Casings'},
            expect=201,
        )
        sausage.call(
            'post',
            f'{RECIPES}/{casings["id"]}/bom-lines',
            {
                'child_template_id': str(sausage.casing.id),
                'qty_per_batch': '2',
                'unit': 'pcs',
                'uom_id': str(sausage.pcs.id),
            },
            expect=201,
        )

        refusal = sausage.call(
            'patch',
            f'{RECIPES}/{casings["id"]}',
            {'expected_loss_pct': '25'},
            expect=400,
        )

        assert 'Casing' in refusal['detail']['message']


class TestAClosedRunsLoss:
    def test_a_loss_inside_the_expected_one_reads_as_expected(
        self, sausage: Sausage
    ) -> None:
        """4.072 kg in, 3.1 kg out: 23.9% lost where 25% was expected."""
        sausage.stock()
        sausage.patch_recipe(expected_loss_pct='25')
        order = sausage.run(sausage.put_in('2.4', '1.2', '0.4', '72'))

        done = sausage.complete(order['id'], '3.1')

        loss = done['processing_loss']
        assert _dec(loss['weight_in_g']) == Decimal('4072')
        assert _dec(loss['weight_out_g']) == Decimal('3100')
        assert _dec(loss['lost_g']) == Decimal('972')
        assert _dec(loss['percent']) == Decimal('23.9')
        assert _dec(loss['expected_percent']) == Decimal('25.0')
        assert loss['expected'] is True
        # What went in reads in the output's unit too: 4.072 kg of sausage.
        assert _dec(done['from_ingredients']['put_in_qty']) == Decimal('4.072')
        # Each line says what it gave, so a closing that takes less of one
        # can measure the output against the ingredients actually used.
        assert {
            row['name']: _dec(row['put_in_qty'])
            for row in done['from_ingredients']['ingredients']
        } == {
            'Pork shoulder': Decimal('2.4'),
            'Pork belly': Decimal('1.2'),
            'Pork jowl': Decimal('0.4'),
            'Curing salt': Decimal('0.072'),
        }

    def test_a_loss_well_above_the_expected_one_says_so(self, sausage: Sausage) -> None:
        sausage.stock()
        sausage.patch_recipe(expected_loss_pct='25')
        order = sausage.run(sausage.put_in('2.4', '1.2', '0.4', '72'))

        done = sausage.complete(order['id'], '2.5')

        assert _dec(done['processing_loss']['percent']) == Decimal('38.6')
        assert done['processing_loss']['expected'] is False

    def test_a_recipe_without_a_stated_loss_expects_what_its_yield_implies(
        self, sausage: Sausage
    ) -> None:
        """1018 g giving 1 kg is a loss of 1.8%; a planned run reads it too."""
        sausage.stock()
        order = sausage.call(
            'post',
            ORDERS,
            {
                'output_template_id': str(sausage.sausage.id),
                'output_location_id': str(sausage.cellar.id),
                'planned_qty': '2',
            },
            expect=201,
        )

        done = sausage.complete(order['id'], '1.5')

        loss = done['processing_loss']
        assert _dec(loss['weight_in_g']) == Decimal('2036')
        assert _dec(loss['expected_percent']) == Decimal('1.8')
        assert loss['expected'] is False

    def test_a_yield_of_what_goes_in_expects_no_loss(self, sausage: Sausage) -> None:
        """A yield equal to the batch's weight states no loss to be measured against."""
        sausage.stock()
        sausage.patch_recipe(batch_yield_qty='1.018')
        order = sausage.call(
            'post',
            ORDERS,
            {
                'output_template_id': str(sausage.sausage.id),
                'output_location_id': str(sausage.cellar.id),
                'planned_qty': '2',
            },
            expect=201,
        )

        done = sausage.complete(order['id'], '1.5')

        assert done['processing_loss']['expected_percent'] is None
        assert done['processing_loss']['expected'] is True

    def test_a_run_weighs_what_can_be_weighed(self, sausage: Sausage) -> None:
        """Two batches take 2036 g of meat and salt, and four casings by the piece."""
        sausage.add_line(sausage.casing, '2', sausage.pcs)
        sausage.stock()
        post_on_shelf(
            sausage.client, sausage.headers, sausage.casing, sausage.cellar.id, '10'
        )
        order = sausage.call(
            'post',
            ORDERS,
            {
                'output_template_id': str(sausage.sausage.id),
                'output_location_id': str(sausage.cellar.id),
                'planned_qty': '2',
            },
            expect=201,
        )

        done = sausage.complete(order['id'], '1.5')

        assert _dec(done['processing_loss']['weight_in_g']) == Decimal('2036')

    def test_it_names_what_the_weight_put_in_leaves_out(self, sausage: Sausage) -> None:
        """Four casings went in unweighed; weighed later, nothing is claimed."""
        sausage.add_line(sausage.casing, '2', sausage.pcs)
        sausage.stock()
        post_on_shelf(
            sausage.client, sausage.headers, sausage.casing, sausage.cellar.id, '10'
        )
        order = sausage.call(
            'post',
            ORDERS,
            {
                'output_template_id': str(sausage.sausage.id),
                'output_location_id': str(sausage.cellar.id),
                'planned_qty': '2',
            },
            expect=201,
        )

        done = sausage.complete(order['id'], '1.5')
        assert done['unweighed_ingredients'] == ['Casing']

        sausage.casing.weight_value = Decimal('10')
        sausage.casing.weight_uom_id = sausage.g.id
        sausage.db.commit()
        read = sausage.call('get', f'{ORDERS}/{order["id"]}')
        assert _dec(read['processing_loss']['weight_in_g']) == Decimal('2036')
        assert read['unweighed_ingredients'] == []

    def test_a_line_that_cannot_be_weighed_leaves_the_bound_unknown(
        self, sausage: Sausage
    ) -> None:
        """A casing by the piece says nothing about how much the run can give."""
        sausage.add_line(sausage.casing, '2', sausage.pcs)
        sausage.stock()
        post_on_shelf(
            sausage.client, sausage.headers, sausage.casing, sausage.cellar.id, '10'
        )
        order = sausage.call(
            'post',
            ORDERS,
            {
                'output_template_id': str(sausage.sausage.id),
                'output_location_id': str(sausage.cellar.id),
                'from_ingredients': {
                    'method': 'LIMITING',
                    'ingredients': sausage.put_in('2', '1', '1', '72')
                    + [{'template_id': str(sausage.casing.id), 'qty': '4'}],
                },
            },
            expect=201,
        )

        assert order['from_ingredients']['put_in_qty'] is None

    def test_a_draft_has_no_loss(self, sausage: Sausage) -> None:
        sausage.stock()
        order = sausage.run(sausage.put_in('2.4', '1.2', '0.4', '72'))

        assert order['processing_loss'] is None


class TestARunBeingClosedIsWeighed:
    """A run in progress carries what its closing is read against."""

    def test_its_lines_and_output_say_what_a_unit_weighs(
        self, sausage: Sausage
    ) -> None:
        sausage.add_line(sausage.casing, '2', sausage.pcs)
        sausage.stock()
        post_on_shelf(
            sausage.client, sausage.headers, sausage.casing, sausage.cellar.id, '10'
        )
        sausage.patch_recipe(expected_loss_pct='25')
        order = sausage.call(
            'post',
            ORDERS,
            {
                'output_template_id': str(sausage.sausage.id),
                'output_location_id': str(sausage.cellar.id),
                'planned_qty': '2',
            },
            expect=201,
        )

        started = sausage.call('post', f'{ORDERS}/{order["id"]}/start', {})

        assert _dec(started['expected_loss_pct']) == Decimal('25')
        assert _dec(started['output_grams_per_unit']) == Decimal('1000')
        per_unit = {
            line['child_template_id']: line['grams_per_unit']
            for line in started['lines']
        }
        assert _dec(per_unit[str(sausage.salt.id)]) == Decimal('1000')
        assert per_unit[str(sausage.casing.id)] is None

    def test_a_recipe_stating_no_loss_expects_none(self, sausage: Sausage) -> None:
        sausage.stock()
        sausage.patch_recipe(batch_yield_qty='1.018')
        order = sausage.call(
            'post',
            ORDERS,
            {
                'output_template_id': str(sausage.sausage.id),
                'output_location_id': str(sausage.cellar.id),
                'planned_qty': '1',
            },
            expect=201,
        )

        started = sausage.call('post', f'{ORDERS}/{order["id"]}/start', {})

        assert started['expected_loss_pct'] is None


class TestAGoodBatch:
    def test_a_closed_run_is_marked_as_a_good_batch(self, sausage: Sausage) -> None:
        sausage.stock()
        order = sausage.run(sausage.put_in('2.4', '1.2', '0.4', '72'))
        sausage.complete(order['id'], '3.1')

        marked = sausage.call('patch', f'{ORDERS}/{order["id"]}', {'good_batch': True})

        assert marked['good_batch'] is True
        assert sausage.call('get', f'{ORDERS}/{order["id"]}')['good_batch'] is True

    def test_a_run_not_yet_closed_is_no_good_batch_yet(self, sausage: Sausage) -> None:
        sausage.stock()
        order = sausage.run(sausage.put_in('2.4', '1.2', '0.4', '72'))

        sausage.call(
            'patch', f'{ORDERS}/{order["id"]}', {'good_batch': True}, expect=400
        )


class TestWaitingIsNotLabour:
    def test_only_the_work_of_a_step_is_costed(self, sausage: Sausage) -> None:
        """Ten minutes of rubbing at 30 an hour is 5.00; ten days of curing are free."""
        sausage.call('patch', '/api/v1/maker/settings', {'labor_hourly_rate': '30'})

        sausage.patch_recipe(
            process_steps=[
                {'text': 'Rub with the cure', 'minutes': '10', 'wait_minutes': '14400'}
            ]
        )

        recipe = sausage.recipe()
        assert _dec(recipe['labour_cost']) == Decimal('5.00')
        assert _dec(recipe['process_steps'][0]['wait_minutes']) == Decimal('14400')

    def test_a_started_run_keeps_the_waiting_of_its_steps(
        self, sausage: Sausage
    ) -> None:
        sausage.stock()
        sausage.patch_recipe(
            process_steps=[{'text': 'Cure', 'minutes': '10', 'wait_minutes': '14400'}]
        )
        order = sausage.run(sausage.put_in('0.6', '0.3', '0.1', '18'))

        started = sausage.call('post', f'{ORDERS}/{order["id"]}/start', {})

        assert _dec(started['steps'][0]['wait_minutes']) == Decimal('14400')


class TestFinishingAfterPortions:
    def test_a_finish_without_a_quantity_takes_what_the_portions_add_up_to(
        self, sausage: Sausage
    ) -> None:
        """Two portions of 1 and 0.5 kg from a plan of 2: nothing appears from air."""
        sausage.stock()
        order = sausage.call(
            'post',
            ORDERS,
            {
                'output_template_id': str(sausage.sausage.id),
                'output_location_id': str(sausage.cellar.id),
                'planned_qty': '2',
            },
            expect=201,
        )
        sausage.call('post', f'{ORDERS}/{order["id"]}/start', {})
        for qty in ('1', '0.5'):
            sausage.call(
                'post', f'{ORDERS}/{order["id"]}/portions', {'qty': qty}, expect=201
            )

        done = sausage.call('post', f'{ORDERS}/{order["id"]}/finish', {})

        assert _dec(done['actual_qty']) == Decimal('1.5')


class TestClosingNamesTheBatch:
    def test_the_batch_named_at_closing_is_the_runs(self, sausage: Sausage) -> None:
        sausage.stock()
        order = sausage.run(sausage.put_in('2.4', '1.2', '0.4', '72'))

        sausage.call(
            'post',
            f'{ORDERS}/{order["id"]}/complete',
            {'actual_qty': '3.1', 'output_lot_name': '  Smoked in the barn  '},
        )

        closed = sausage.call('get', f'{ORDERS}/{order["id"]}')
        assert closed['output_lot_name'] == 'Smoked in the barn'

    def test_a_blank_name_lets_the_run_name_its_batch_after_the_day(
        self, sausage: Sausage
    ) -> None:
        sausage.stock()
        order = sausage.run(sausage.put_in('2.4', '1.2', '0.4', '72'))

        sausage.call(
            'post',
            f'{ORDERS}/{order["id"]}/complete',
            {'actual_qty': '3.1', 'made_on': '2026-12-01', 'output_lot_name': ' '},
        )

        closed = sausage.call('get', f'{ORDERS}/{order["id"]}')
        assert closed['output_lot_name'] == '20261201-1'
