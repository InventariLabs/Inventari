"""A recipe is written in one go: what it makes, what goes in, how, and the loss.

A newcomer types the ingredients before saving anything, so the recipe and its
lines arrive together. A line the service refuses takes the recipe with it:
nothing half-written is left in the list, and saving again after the fix does
not meet a recipe of the same name.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.uom import Uom
from app.modules.maker.models import BoMLine, MakerRecipe

pytestmark = pytest.mark.integration

RECIPES = '/api/v1/maker/recipes'


@pytest.fixture
def org(h: ModuleTestHelper) -> Organization:
    return h.create_org(
        'Home Smokehouse', ['core', 'items', 'locations', 'categories', 'maker']
    )


@pytest.fixture
def headers(h: ModuleTestHelper, org: Organization) -> dict[str, str]:
    return h.get_auth_headers(h.create_user(org, email='bacon@example.com'))


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, symbol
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


def _line(template: ProductTemplate, qty: str, uom: Uom) -> dict[str, Any]:
    return {
        'child_template_id': str(template.id),
        'qty_per_batch': qty,
        'unit': uom.symbol,
        'uom_id': str(uom.id),
    }


def _recipes_of(db: Session, template: ProductTemplate) -> int:
    db.expire_all()
    return (
        db.scalar(
            select(func.count(MakerRecipe.id)).where(
                MakerRecipe.output_template_id == template.id
            )
        )
        or 0
    )


class TestARecipeWithItsIngredients:
    def test_the_lines_steps_and_loss_arrive_with_the_recipe(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        """1 kg of belly and 18 g of salt go in; at 25% lost, 0.7635 kg come out."""
        kg, g = _uom(db_session, 'kg'), _uom(db_session, 'g')
        bacon = _template(db_session, org, 'Smoked bacon', kg)
        belly = _template(db_session, org, 'Pork belly', kg)
        salt = _template(db_session, org, 'Curing salt', kg)

        created = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(bacon.id),
                'name': 'Smoked bacon',
                'process_steps': [
                    {'text': 'Cure', 'minutes': '10', 'wait_minutes': '14400'}
                ],
                'expected_loss_pct': '25',
                'lines': [_line(belly, '1', kg), _line(salt, '18', g)],
            },
        )

        assert created.status_code == 201, created.text
        detail = client.get(f'{RECIPES}/{created.json()["id"]}', headers=headers).json()
        assert sorted(line['child_template_id'] for line in detail['lines']) == sorted(
            [str(belly.id), str(salt.id)]
        )
        assert detail['process_steps'][0]['text'] == 'Cure'
        assert Decimal(detail['batch_yield_qty']) == Decimal('0.7635')

    def test_a_refused_line_leaves_no_recipe_behind(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg = _uom(db_session, 'kg')
        bacon = _template(db_session, org, 'Smoked bacon', kg)
        belly = _template(db_session, org, 'Pork belly', kg)
        payload = {
            'output_template_id': str(bacon.id),
            'name': 'Smoked bacon',
            # The recipe's own product cannot go into it.
            'lines': [_line(belly, '1', kg), _line(bacon, '1', kg)],
        }

        refused = client.post(RECIPES, headers=headers, json=payload)

        assert refused.status_code == 400, refused.text
        assert _recipes_of(db_session, bacon) == 0
        payload['lines'] = [_line(belly, '1', kg)]
        assert client.post(RECIPES, headers=headers, json=payload).status_code == 201

    def test_an_ingredient_named_twice_is_refused_before_anything_is_written(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg = _uom(db_session, 'kg')
        bacon = _template(db_session, org, 'Smoked bacon', kg)
        belly = _template(db_session, org, 'Pork belly', kg)

        refused = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(bacon.id),
                'name': 'Smoked bacon',
                'lines': [_line(belly, '1', kg), _line(belly, '2', kg)],
            },
        )

        assert refused.status_code == 422, refused.text
        assert _recipes_of(db_session, bacon) == 0


class TestARecipeThatSaysNothingOfItsYield:
    """A yield nobody stated is not a quantity anybody chose."""

    def test_a_weighed_recipe_makes_what_goes_in(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        """5 kg of meat and 90 g of salt, no loss typed: a batch makes 5.09 kg."""
        kg, g = _uom(db_session, 'kg'), _uom(db_session, 'g')
        sausage = _template(db_session, org, 'Country sausage', kg)
        meat = _template(db_session, org, 'Pork shoulder', kg)
        salt = _template(db_session, org, 'Curing salt', kg)

        created = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(sausage.id),
                'name': 'Country sausage',
                'lines': [_line(meat, '5', kg), _line(salt, '90', g)],
            },
        )

        assert created.status_code == 201, created.text
        detail = client.get(f'{RECIPES}/{created.json()["id"]}', headers=headers).json()
        assert Decimal(detail['batch_yield_qty']) == Decimal('5.09')
        assert detail['expected_loss_pct'] is None
        assert detail['implied_loss_pct'] is None

    def test_a_line_written_in_a_free_text_unit_is_weighed(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        """1 kg of meat plus 200 g written as text: a batch makes 1.2 kg.

        A line saved before units carries the symbol only, and its product may
        have no stock unit: reading just ``uom_id`` left those grams out.
        """
        kg = _uom(db_session, 'kg')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        salt = ProductTemplate(
            organization_id=org.id,
            name='Curing salt',
            sku=f'SKU-{uuid.uuid4().hex[:8]}',
        )
        db_session.add(salt)
        db_session.commit()
        db_session.refresh(salt)

        created = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(ham.id),
                'name': 'Smoked ham',
                'lines': [
                    _line(meat, '1', kg),
                    {
                        'child_template_id': str(salt.id),
                        'qty_per_batch': '200',
                        'unit': 'g',
                    },
                ],
            },
        )

        assert created.status_code == 201, created.text
        detail = client.get(f'{RECIPES}/{created.json()["id"]}', headers=headers)
        assert detail.status_code == 200, detail.text
        assert Decimal(detail.json()['batch_weight_g']) == Decimal('1200')
        assert Decimal(detail.json()['batch_yield_qty']) == Decimal('1.2')

    def test_a_batch_nothing_weighs_asks_for_its_yield(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        dough = _template(db_session, org, 'Egg dough', kg)
        eggs = _template(db_session, org, 'Eggs', pcs)

        refused = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(dough.id),
                'name': 'Egg dough',
                'lines': [_line(eggs, '6', pcs)],
            },
        )

        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'RECIPE_YIELD_UNKNOWN'
        assert 'Eggs' in refused.json()['detail']['message']
        assert _recipes_of(db_session, dough) == 0

    def test_a_loss_typed_for_a_batch_nothing_weighs_is_refused(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        dough = _template(db_session, org, 'Egg dough', kg)
        eggs = _template(db_session, org, 'Eggs', pcs)

        refused = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(dough.id),
                'name': 'Egg dough',
                'expected_loss_pct': '10',
                'lines': [_line(eggs, '6', pcs)],
            },
        )

        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'RECIPE_LOSS_UNWEIGHED'
        assert _recipes_of(db_session, dough) == 0

    def test_a_yield_stated_with_the_recipe_stays(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        dough = _template(db_session, org, 'Egg dough', kg)
        eggs = _template(db_session, org, 'Eggs', pcs)

        created = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(dough.id),
                'name': 'Egg dough',
                'batch_yield_qty': '0.6',
                'lines': [_line(eggs, '6', pcs)],
            },
        )

        assert created.status_code == 201, created.text
        assert Decimal(created.json()['batch_yield_qty']) == Decimal('0.6')


class TestAYieldNobodyStatedFollowsTheIngredients:
    """Until a yield is typed or a loss stated, a batch makes what goes in.

    The yield counted at saving is no figure anybody chose: an ingredient
    added, changed or taken out later moves it, or a forgotten spice would
    read as a loss nobody expects.
    """

    @staticmethod
    def _recipe(
        client: TestClient,
        headers: dict[str, str],
        product: ProductTemplate,
        lines: list[dict[str, Any]],
        **extra: str,
    ) -> str:
        created = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(product.id),
                'name': product.name,
                'lines': lines,
                **extra,
            },
        )
        assert created.status_code == 201, created.text
        return str(created.json()['id'])

    @staticmethod
    def _read(
        client: TestClient, headers: dict[str, str], recipe_id: str
    ) -> dict[str, Any]:
        detail = client.get(f'{RECIPES}/{recipe_id}', headers=headers)
        assert detail.status_code == 200, detail.text
        return dict(detail.json())

    @staticmethod
    def _add(
        client: TestClient,
        headers: dict[str, str],
        recipe_id: str,
        line: dict[str, Any],
    ) -> dict[str, Any]:
        added = client.post(
            f'{RECIPES}/{recipe_id}/bom-lines', headers=headers, json=line
        )
        assert added.status_code == 201, added.text
        return dict(added.json())

    def test_an_ingredient_added_after_saving_moves_the_yield(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        """1 kg of meat, then 200 g of salt: a batch makes 1.2 kg and loses nothing."""
        kg, g = _uom(db_session, 'kg'), _uom(db_session, 'g')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        salt = _template(db_session, org, 'Curing salt', kg)
        recipe_id = self._recipe(client, headers, ham, [_line(meat, '1', kg)])

        self._add(client, headers, recipe_id, _line(salt, '200', g))

        detail = self._read(client, headers, recipe_id)
        assert Decimal(detail['batch_yield_qty']) == Decimal('1.2')
        assert detail['expected_loss_pct'] is None
        assert detail['implied_loss_pct'] is None

    def test_a_recipe_saved_without_ingredients_makes_what_they_weigh(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg = _uom(db_session, 'kg')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        recipe_id = self._recipe(client, headers, ham, [])

        self._add(client, headers, recipe_id, _line(meat, '5', kg))

        detail = self._read(client, headers, recipe_id)
        assert Decimal(detail['batch_yield_qty']) == Decimal('5')
        assert detail['implied_loss_pct'] is None

    def test_a_changed_or_removed_ingredient_moves_the_yield(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg, g = _uom(db_session, 'kg'), _uom(db_session, 'g')
        sausage = _template(db_session, org, 'Country sausage', kg)
        meat = _template(db_session, org, 'Pork shoulder', kg)
        salt = _template(db_session, org, 'Curing salt', kg)
        recipe_id = self._recipe(
            client, headers, sausage, [_line(meat, '5', kg), _line(salt, '90', g)]
        )
        salt_line = next(
            line['id']
            for line in self._read(client, headers, recipe_id)['lines']
            if line['child_template_id'] == str(salt.id)
        )

        changed = client.patch(
            f'{RECIPES}/{recipe_id}/bom-lines/{salt_line}',
            headers=headers,
            json={'qty_per_batch': '100'},
        )
        assert changed.status_code == 200, changed.text
        assert Decimal(self._read(client, headers, recipe_id)['batch_yield_qty']) == (
            Decimal('5.1')
        )

        removed = client.delete(
            f'{RECIPES}/{recipe_id}/bom-lines/{salt_line}', headers=headers
        )
        assert removed.status_code == 204, removed.text
        assert Decimal(self._read(client, headers, recipe_id)['batch_yield_qty']) == (
            Decimal('5')
        )

    def test_a_typed_yield_stays_when_an_ingredient_is_added(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg, g = _uom(db_session, 'kg'), _uom(db_session, 'g')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        salt = _template(db_session, org, 'Curing salt', kg)
        recipe_id = self._recipe(client, headers, ham, [_line(meat, '1', kg)])
        typed = client.patch(
            f'{RECIPES}/{recipe_id}', headers=headers, json={'batch_yield_qty': '0.8'}
        )
        assert typed.status_code == 200, typed.text

        self._add(client, headers, recipe_id, _line(salt, '200', g))

        detail = self._read(client, headers, recipe_id)
        assert Decimal(detail['batch_yield_qty']) == Decimal('0.8')
        # 1 - 0.8 / 1.2
        assert Decimal(detail['implied_loss_pct']) == Decimal('33.33')

    def test_taking_back_a_loss_makes_what_goes_in(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        """No yield was ever typed: without the loss, a batch makes what it weighs."""
        kg = _uom(db_session, 'kg')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        recipe_id = self._recipe(
            client, headers, ham, [_line(meat, '1', kg)], expected_loss_pct='25'
        )
        assert Decimal(self._read(client, headers, recipe_id)['batch_yield_qty']) == (
            Decimal('0.75')
        )

        taken_back = client.patch(
            f'{RECIPES}/{recipe_id}', headers=headers, json={'expected_loss_pct': None}
        )

        assert taken_back.status_code == 200, taken_back.text
        assert Decimal(taken_back.json()['batch_yield_qty']) == Decimal('1')


class TestAYieldNobodyStatedNeedsEveryLineWeighed:
    """A batch's weight cannot leave an ingredient out, so the yield is asked.

    A casing by the metre is no mass, but nothing tells it from an ingredient
    that is part of the product (eggs, a handful of herbs). Counting the
    others alone would show a batch weight that a planned run then carries.
    """

    @staticmethod
    def _refusal(response: Any) -> dict[str, Any]:
        assert response.status_code == 400, response.text
        return cast(dict[str, Any], response.json()['detail'])

    def test_a_line_nothing_weighs_asks_for_the_batch_yield(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        eggs = _template(db_session, org, 'Eggs', pcs)

        refused = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(ham.id),
                'name': 'Smoked ham',
                'lines': [_line(meat, '1', kg), _line(eggs, '6', pcs)],
            },
        )

        detail = self._refusal(refused)
        assert detail['code'] == 'RECIPE_YIELD_UNKNOWN'
        assert 'Eggs' in detail['message']
        # Nothing half-written is left behind.
        assert _recipes_of(db_session, ham) == 0

    def test_an_unweighable_ingredient_added_later_is_refused(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        """1 kg of meat makes 1 kg; eggs cannot join without the yield being said."""
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        eggs = _template(db_session, org, 'Eggs', pcs)
        created = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(ham.id),
                'name': 'Smoked ham',
                'lines': [_line(meat, '1', kg)],
            },
        )
        assert created.status_code == 201, created.text
        recipe_id = created.json()['id']

        refused = client.post(
            f'{RECIPES}/{recipe_id}/bom-lines',
            headers=headers,
            json=_line(eggs, '6', pcs),
        )

        detail = self._refusal(refused)
        assert detail['code'] == 'RECIPE_YIELD_UNKNOWN'
        assert 'Eggs' in detail['message']
        read = client.get(f'{RECIPES}/{recipe_id}', headers=headers)
        assert read.status_code == 200, read.text
        assert Decimal(read.json()['batch_yield_qty']) == Decimal('1')
        assert len(read.json()['lines']) == 1

    def test_a_stated_loss_still_takes_a_line_nothing_weighs(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        """The loss is read against what the batch weighs; a casing adds none."""
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        casing = _template(db_session, org, 'Casing', pcs)

        created = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(ham.id),
                'name': 'Smoked ham',
                'expected_loss_pct': '25',
                'lines': [_line(meat, '1', kg), _line(casing, '2', pcs)],
            },
        )

        assert created.status_code == 201, created.text
        assert Decimal(created.json()['batch_yield_qty']) == Decimal('0.75')


class TestAnEditThatLeavesTheWeightAlone:
    """A group, a freshness flag or a note is not an ingredient's weight.

    A recipe saved before an unweighable line was refused may hold one, and a
    recipe whose stated loss was taken back keeps such a line too. An edit that
    moves no quantity, unit or yield loss leaves that batch as it was, so it
    must save rather than ask for a yield nothing about the edit changed.
    """

    @staticmethod
    def _legacy_recipe(
        db_session: Session,
        org: Organization,
        product: ProductTemplate,
        weighed: ProductTemplate,
        counted: ProductTemplate,
        weighed_uom: Uom,
        counted_uom: Uom,
    ) -> tuple[MakerRecipe, BoMLine, BoMLine]:
        """A recipe saved with 1 kg of meat and eggs nothing weighs."""
        recipe = MakerRecipe(
            organization_id=org.id,
            output_template_id=product.id,
            name=product.name,
            batch_yield_qty=Decimal('1'),
            yield_stated=False,
        )
        db_session.add(recipe)
        db_session.flush()
        meat = BoMLine(
            organization_id=org.id,
            recipe_id=recipe.id,
            parent_template_id=product.id,
            child_template_id=weighed.id,
            qty_per_batch=Decimal('1'),
            uom_id=weighed_uom.id,
            unit=weighed_uom.symbol,
        )
        eggs = BoMLine(
            organization_id=org.id,
            recipe_id=recipe.id,
            parent_template_id=product.id,
            child_template_id=counted.id,
            qty_per_batch=Decimal('6'),
            uom_id=counted_uom.id,
            unit=counted_uom.symbol,
        )
        db_session.add_all([meat, eggs])
        db_session.commit()
        return recipe, meat, eggs

    def test_a_group_and_a_freshness_change_save(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        eggs = _template(db_session, org, 'Eggs', pcs)
        recipe, meat_line, _ = self._legacy_recipe(
            db_session, org, ham, meat, eggs, kg, pcs
        )

        edited = client.patch(
            f'{RECIPES}/{recipe.id}/bom-lines/{meat_line.id}',
            headers=headers,
            json={'group_name': 'Meat class I', 'make_fresh': True},
        )

        assert edited.status_code == 200, edited.text
        assert edited.json()['group_name'] == 'Meat class I'
        assert edited.json()['make_fresh'] is True
        read = client.get(f'{RECIPES}/{recipe.id}', headers=headers)
        assert read.status_code == 200, read.text
        assert Decimal(read.json()['batch_yield_qty']) == Decimal('1')

    def test_a_note_on_the_unweighed_line_saves(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        eggs = _template(db_session, org, 'Eggs', pcs)
        recipe, _, eggs_line = self._legacy_recipe(
            db_session, org, ham, meat, eggs, kg, pcs
        )

        edited = client.patch(
            f'{RECIPES}/{recipe.id}/bom-lines/{eggs_line.id}',
            headers=headers,
            json={'notes': 'Bring to room temperature'},
        )

        assert edited.status_code == 200, edited.text
        assert edited.json()['notes'] == 'Bring to room temperature'

    def test_a_quantity_change_still_asks_for_the_yield(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        """Only an edit that moves no weight skips the question."""
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        eggs = _template(db_session, org, 'Eggs', pcs)
        recipe, meat_line, _ = self._legacy_recipe(
            db_session, org, ham, meat, eggs, kg, pcs
        )

        refused = client.patch(
            f'{RECIPES}/{recipe.id}/bom-lines/{meat_line.id}',
            headers=headers,
            json={'qty_per_batch': '2'},
        )

        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'RECIPE_YIELD_UNKNOWN'

    def test_an_edit_saves_after_a_stated_loss_is_taken_back(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        """A casing keeps the loss-given figure; a later group change still saves."""
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        ham = _template(db_session, org, 'Smoked ham', kg)
        meat = _template(db_session, org, 'Pork leg', kg)
        casing = _template(db_session, org, 'Casing', pcs)
        created = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(ham.id),
                'name': 'Smoked ham',
                'expected_loss_pct': '25',
                'lines': [_line(meat, '1', kg), _line(casing, '2', pcs)],
            },
        )
        assert created.status_code == 201, created.text
        recipe_id = created.json()['id']
        meat_line = next(
            line['id']
            for line in created.json()['lines']
            if line['child_template_id'] == str(meat.id)
        )

        taken_back = client.patch(
            f'{RECIPES}/{recipe_id}',
            headers=headers,
            json={'expected_loss_pct': None},
        )
        assert taken_back.status_code == 200, taken_back.text

        edited = client.patch(
            f'{RECIPES}/{recipe_id}/bom-lines/{meat_line}',
            headers=headers,
            json={'group_name': 'Meat class I'},
        )

        assert edited.status_code == 200, edited.text
        assert edited.json()['group_name'] == 'Meat class I'
        read = client.get(f'{RECIPES}/{recipe_id}', headers=headers)
        assert read.status_code == 200, read.text
        assert Decimal(read.json()['batch_yield_qty']) == Decimal('0.75')


class TestACountedOutputKeepsItsYield:
    """A batch counted in pieces is never counted from what it weighs.

    A soap recipe makes jars, so a kilogram of oil says nothing of how many
    jars a batch fills; nor does a jar's own unknown weight stand in the way.
    """

    def test_a_counted_recipe_takes_a_jar_nothing_weighs(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        soap = _template(db_session, org, 'Soap', pcs)
        oil = _template(db_session, org, 'Olive oil', kg)
        jar = _template(db_session, org, 'Jar', pcs)

        created = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(soap.id),
                'name': 'Olive soap',
                'lines': [_line(oil, '1', kg), _line(jar, '6', pcs)],
            },
        )

        assert created.status_code == 201, created.text
        assert Decimal(created.json()['batch_yield_qty']) == Decimal('1')

    def test_a_jar_added_to_a_counted_recipe_saves(
        self,
        client: TestClient,
        db_session: Session,
        org: Organization,
        headers: dict[str, str],
    ) -> None:
        kg, pcs = _uom(db_session, 'kg'), _uom(db_session, 'pcs')
        soap = _template(db_session, org, 'Soap', pcs)
        oil = _template(db_session, org, 'Olive oil', kg)
        jar = _template(db_session, org, 'Jar', pcs)
        created = client.post(
            RECIPES,
            headers=headers,
            json={
                'output_template_id': str(soap.id),
                'name': 'Olive soap',
                'lines': [_line(oil, '1', kg)],
            },
        )
        assert created.status_code == 201, created.text
        recipe_id = created.json()['id']

        added = client.post(
            f'{RECIPES}/{recipe_id}/bom-lines',
            headers=headers,
            json=_line(jar, '6', pcs),
        )

        assert added.status_code == 201, added.text
        read = client.get(f'{RECIPES}/{recipe_id}', headers=headers)
        assert read.status_code == 200, read.text
        assert Decimal(read.json()['batch_yield_qty']) == Decimal('1')
        assert len(read.json()['lines']) == 2
