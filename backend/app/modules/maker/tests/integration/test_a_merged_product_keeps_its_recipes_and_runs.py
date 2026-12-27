"""Two products made one keep every recipe, run and confirmed allergen.

Core moves the rows; the maker refuses what would name a product twice or make
it of itself, and settles what may exist once.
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
from app.modules.maker.models import (
    BoMLine,
    MakerLabelFacts,
    MakerRecipe,
    ProductionOrder,
)
from app.modules.maker.tests.integration.test_production_consume_create import (
    _template,
)

pytestmark = pytest.mark.integration


class _Kitchen:
    def __init__(
        self,
        client: TestClient,
        headers: dict[str, str],
        db: Session,
        org: Organization,
    ) -> None:
        self.client, self.headers, self.db, self.org = client, headers, db, org

    def product(self, name: str) -> ProductTemplate:
        return _template(self.db, self.org, name=name)

    def recipe(
        self, output: ProductTemplate, name: str, *children: ProductTemplate
    ) -> uuid.UUID:
        made = self.client.post(
            '/api/v1/maker/recipes',
            headers=self.headers,
            json={'output_template_id': str(output.id), 'name': name},
        )
        assert made.status_code == 201, made.text
        recipe_id = made.json()['id']
        for child in children:
            line = self.client.post(
                f'/api/v1/maker/recipes/{recipe_id}/bom-lines',
                headers=self.headers,
                json={
                    'child_template_id': str(child.id),
                    'qty_per_batch': '2',
                    'unit': 'pcs',
                },
            )
            assert line.status_code == 201, line.text
        return uuid.UUID(recipe_id)

    def merge(self, kept: ProductTemplate, merged: ProductTemplate) -> str | None:
        """The refusal's code, or None once merged."""
        response = self.client.post(
            f'/api/v1/items/product-templates/{kept.id}/merge',
            headers=self.headers,
            json={'merged_template_id': str(merged.id)},
        )
        self.db.expire_all()
        if response.status_code == 200:
            return None
        assert response.status_code == 400, response.text
        return str(response.json()['detail']['code']).lower()


@pytest.fixture
def kitchen(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    db_session: Session,
    mk_org: Organization,
) -> _Kitchen:
    return _Kitchen(client, mk_auth_headers, db_session, mk_org)


class TestRecipes:
    def test_an_ingredient_and_both_products_recipes_are_kept(
        self, kitchen: _Kitchen, db_session: Session
    ) -> None:
        kept, merged = kitchen.product('Bread'), kitchen.product('Loaf')
        flour, rye = kitchen.product('Flour'), kitchen.product('Rye flour')
        toast = kitchen.product('Toast')
        first = kitchen.recipe(kept, 'Everyday', flour)
        second = kitchen.recipe(merged, 'Everyday', rye)
        user = kitchen.recipe(toast, 'Toast', merged)

        assert kitchen.merge(kept, merged) is None

        recipes = {
            recipe.id: (recipe.name, recipe.is_default)
            for recipe in db_session.scalars(
                select(MakerRecipe).where(MakerRecipe.output_template_id == kept.id)
            )
        }
        assert recipes == {
            first: ('Everyday', True),
            second: ('Everyday (Loaf)', False),
        }
        lines = {
            (line.recipe_id, line.parent_template_id, line.child_template_id)
            for line in db_session.scalars(
                select(BoMLine).where(BoMLine.recipe_id.in_([first, second, user]))
            )
        }
        assert lines == {
            (first, kept.id, flour.id),
            (second, kept.id, rye.id),
            (user, toast.id, kept.id),
        }

    def test_a_recipe_that_uses_both_is_named_in_the_refusal(
        self, kitchen: _Kitchen
    ) -> None:
        kept, merged = kitchen.product('Sugar'), kitchen.product('White sugar')
        kitchen.recipe(kitchen.product('Cake'), 'Cake', kept, merged)

        assert kitchen.merge(kept, merged) == 'product_merge_recipe_has_both'

    @pytest.mark.parametrize('steps', [1, 2])
    def test_a_product_made_from_the_other_is_refused(
        self, kitchen: _Kitchen, steps: int
    ) -> None:
        kept, merged = kitchen.product('Dough'), kitchen.product('Starter')
        if steps == 1:
            kitchen.recipe(kept, 'Dough', merged)
        else:
            between = kitchen.product('Sponge')
            kitchen.recipe(between, 'Sponge', merged)
            kitchen.recipe(kept, 'Dough', between)

        assert kitchen.merge(kept, merged) == 'product_merge_made_from_other'
        assert kitchen.merge(merged, kept) == 'product_merge_made_from_other'


class TestRuns:
    @staticmethod
    def _run(
        kitchen: _Kitchen,
        shelf: StorageLocation,
        status: str,
        used: ProductTemplate,
        fills: ProductTemplate | None,
    ) -> uuid.UUID:
        row: dict[str, Any] = {
            'template_id': str(used.id),
            'qty': '1',
            'uom_id': None,
            'line_qty': '1',
            'line_uom_id': None,
            'unit': 'pcs',
            'batch_qty': '1',
            'make_fresh': False,
            'fills': str(fills.id) if fills else None,
            'group': 'fat',
        }
        run = ProductionOrder(
            organization_id=kitchen.org.id,
            output_template_id=kitchen.product('Pie').id,
            planned_qty=Decimal(1),
            output_storage_location_id=shelf.id,
            status=status,
            ingredient_inputs=[row],
        )
        kitchen.db.add(run)
        kitchen.db.commit()
        return run.id

    def test_a_run_names_the_kept_product_in_its_stated_ingredients(
        self, kitchen: _Kitchen, db_session: Session, mk_output_loc: StorageLocation
    ) -> None:
        kept, merged = kitchen.product('Butter'), kitchen.product('Butter 82%')
        lard = kitchen.product('Lard')
        open_run = self._run(kitchen, mk_output_loc, 'DRAFT', merged, lard)
        filled = self._run(kitchen, mk_output_loc, 'IN_PROGRESS', lard, merged)
        closed = self._run(kitchen, mk_output_loc, 'COMPLETED', kept, merged)

        assert kitchen.merge(kept, merged) is None

        stated = {
            run.id: (
                run.ingredient_inputs[0]['template_id'],  # type: ignore[index]
                run.ingredient_inputs[0]['fills'],  # type: ignore[index]
            )
            for run in db_session.scalars(
                select(ProductionOrder).where(
                    ProductionOrder.organization_id == kitchen.org.id
                )
            )
        }
        assert stated == {
            open_run: (str(kept.id), str(lard.id)),
            filled: (str(lard.id), str(kept.id)),
            closed: (str(kept.id), None),
        }

    def test_an_open_run_that_uses_both_stops_it(
        self, kitchen: _Kitchen, mk_output_loc: StorageLocation
    ) -> None:
        kept, merged = kitchen.product('Oil'), kitchen.product('Rapeseed oil')
        self._run(kitchen, mk_output_loc, 'IN_PROGRESS', kept, merged)

        assert kitchen.merge(kept, merged) == 'product_merge_run_has_both'


class TestAllergens:
    @staticmethod
    def _facts(
        kitchen: _Kitchen,
        product: ProductTemplate,
        allergens: list[str] | None,
        may_contain: list[str],
    ) -> None:
        kitchen.db.add(
            MakerLabelFacts(
                organization_id=kitchen.org.id,
                product_template_id=product.id,
                allergens=allergens,
                may_contain=may_contain,
            )
        )
        kitchen.db.commit()

    def test_a_confirmed_list_replaces_one_nobody_checked(
        self, kitchen: _Kitchen, db_session: Session
    ) -> None:
        kept, merged = kitchen.product('Muesli'), kitchen.product('Granola')
        self._facts(kitchen, kept, None, ['soy'])
        self._facts(kitchen, merged, ['nuts'], ['milk', 'soy'])

        assert kitchen.merge(kept, merged) is None

        [facts] = db_session.scalars(
            select(MakerLabelFacts).where(
                MakerLabelFacts.organization_id == kitchen.org.id
            )
        )
        assert facts.product_template_id == kept.id
        assert (facts.allergens, facts.may_contain) == (['nuts'], ['soy', 'milk'])

    def test_two_confirmed_lists_that_differ_stop_it(self, kitchen: _Kitchen) -> None:
        kept, merged = kitchen.product('Bar'), kitchen.product('Cereal bar')
        self._facts(kitchen, kept, [], [])
        self._facts(kitchen, merged, ['nuts'], [])

        assert kitchen.merge(kept, merged) == 'product_merge_allergens_differ'
