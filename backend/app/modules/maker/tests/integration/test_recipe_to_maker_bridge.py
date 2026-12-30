"""Integration tests for the recipes → maker bridge (one-way snapshot).

Test contract:
  - Happy path: culinary recipe → ``POST /maker/recipes/from-recipe`` creates
    a maker recipe stamped with ``source_recipe_id`` + ``source_snapshot_at``
    and BOM lines derived from template-linked ingredients
  - Free-text ingredients (no template_id) become no line; the recipe names them
    as missing, and its label counts them as unchecked until each is linked to a
    product or removed
  - Defaults: name → culinary name, batch_yield_qty → culinary servings
  - Idempotency: same (output_template_id, source_recipe_id) reuses the snapshot
  - Missing culinary recipe / wrong org → 404 (graceful degradation)
  - recipes_api.get_recipe_snapshot_async is org-scoped and returns None
    for missing recipes (never raises)
  - No synchronisation: the snapshot is frozen (source_recipe_id is a plain
    UUID without FK — later recipe edits never propagate)
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.uom import Uom, UomCategory
from app.models.user import User
from app.modules.maker.models import MakerRecipe
from app.modules.recipes.models.recipe import Recipe, RecipeIngredient

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _make_template(db: Session, org: Organization, name: str) -> ProductTemplate:
    template = ProductTemplate(organization_id=org.id, name=name)
    db.add(template)
    db.commit()
    db.refresh(template)
    return template


def _make_uom(db: Session, symbol: str, name: str = '') -> Uom:
    category = UomCategory(name='Test Category')
    db.add(category)
    db.flush()
    uom = Uom(
        category_id=category.id,
        name=name or symbol,
        symbol=symbol,
        factor=1.0,
        is_reference=True,
        is_system=False,
    )
    db.add(uom)
    db.commit()
    db.refresh(uom)
    return uom


def _make_unit_pair(
    db: Session, category_name: str, reference: str, other: str, factor: float
) -> tuple[Uom, Uom]:
    """A category with a reference unit and a larger one (g and kg, ml and l)."""
    category = UomCategory(name=category_name)
    db.add(category)
    db.flush()
    small = Uom(
        category_id=category.id,
        name=reference,
        symbol=reference,
        factor=1.0,
        is_reference=True,
        is_system=False,
    )
    large = Uom(
        category_id=category.id,
        name=other,
        symbol=other,
        factor=factor,
        is_reference=False,
        is_system=False,
    )
    db.add_all([small, large])
    db.commit()
    return small, large


def _make_culinary_recipe(
    db: Session,
    org: Organization,
    *,
    name: str = 'Fruit Jam',
    servings: int = 6,
    ingredients: list[RecipeIngredient] | None = None,
    created_by: uuid.UUID,
) -> Recipe:
    recipe = Recipe(
        organization_id=org.id,
        name=name,
        servings=servings,
        created_by=created_by,
    )
    db.add(recipe)
    db.flush()
    for ing in ingredients or []:
        ing.recipe_id = recipe.id
        db.add(ing)
    db.commit()
    db.refresh(recipe)
    return recipe


class TestFromRecipeEndpoint:
    """POST /maker/recipes/from-recipe."""

    def test_from_recipe_creates_snapshot_with_lines(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        fruit = _make_template(db_session, mk_org, 'Fruit')
        output = _make_template(db_session, mk_org, 'Jam Jar')
        uom_kg = _make_uom(db_session, 'kg')

        culinary = _make_culinary_recipe(
            db_session,
            mk_org,
            ingredients=[
                RecipeIngredient(
                    name='fruit',
                    template_id=fruit.id,
                    quantity=Decimal('2.000'),
                    uom_id=uom_kg.id,
                ),
                # Free-text ingredient — no template, must be skipped.
                RecipeIngredient(name='a pinch of love', quantity=Decimal('1')),
            ],
            created_by=mk_user.id,
        )

        resp = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={
                'source_recipe_id': str(culinary.id),
                'output_template_id': str(output.id),
            },
        )
        assert resp.status_code == 201, resp.text
        body = resp.json()
        assert body['name'] == 'Fruit Jam'  # default = culinary name
        assert body['batch_yield_qty'] == '6.0000'  # default = servings
        assert body['is_default'] is True
        assert body['source_recipe_id'] == str(culinary.id)
        assert body['source_snapshot_at'] is not None
        assert body['output_template_name'] == 'Jam Jar'

        # BOM lines: only template-linked ingredients, correct mapping.
        lines = body['lines']
        assert len(lines) == 1
        line = lines[0]
        assert line['child_template_id'] == str(fruit.id)
        assert line['qty_per_batch'] == '2.0000'
        assert line['uom_id'] == str(uom_kg.id)
        assert line['unit'] == 'kg'
        assert line['parent_template_id'] == str(output.id)

        # Asked where the fruit is used, the books name the snapshot, with the
        # line as it was copied.
        used = client.get(
            '/api/v1/maker/bom/where-used',
            headers=mk_auth_headers,
            params={'template_id': str(fruit.id)},
        )
        assert used.status_code == 200, used.text
        assert [
            (row['recipe_id'], row['qty_per_batch'], row['unit'])
            for row in used.json()['items']
        ] == [(body['id'], '2.0000', 'kg')]

    def test_from_recipe_defaults_to_pieces_without_uom(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        egg = _make_template(db_session, mk_org, 'Egg')
        output = _make_template(db_session, mk_org, 'Cake')

        culinary = _make_culinary_recipe(
            db_session,
            mk_org,
            name='Sponge Cake',
            servings=8,
            ingredients=[
                RecipeIngredient(
                    name='egg',
                    template_id=egg.id,
                    quantity=Decimal('3'),
                    uom_id=None,
                ),
            ],
            created_by=mk_user.id,
        )

        resp = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={
                'source_recipe_id': str(culinary.id),
                'output_template_id': str(output.id),
            },
        )
        assert resp.status_code == 201, resp.text
        body = resp.json()
        assert body['batch_yield_qty'] == '8.0000'
        assert body['lines'][0]['unit'] == 'szt'
        assert body['lines'][0]['uom_id'] is None

    def test_from_recipe_honours_explicit_overrides(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        output = _make_template(db_session, mk_org, 'Jam Jar XL')
        culinary = _make_culinary_recipe(
            db_session,
            mk_org,
            name='Fruit Jam',
            servings=6,
            created_by=mk_user.id,
        )

        resp = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={
                'source_recipe_id': str(culinary.id),
                'output_template_id': str(output.id),
                'name': 'Commercial Jam',
                'batch_yield_qty': '24',
            },
        )
        assert resp.status_code == 201, resp.text
        body = resp.json()
        assert body['name'] == 'Commercial Jam'
        assert body['batch_yield_qty'] == '24.0000'
        assert body['source_recipe_id'] == str(culinary.id)

    def test_from_recipe_is_idempotent(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        fruit = _make_template(db_session, mk_org, 'Fruit')
        output = _make_template(db_session, mk_org, 'Jam Jar')
        culinary = _make_culinary_recipe(
            db_session,
            mk_org,
            ingredients=[
                RecipeIngredient(
                    name='fruit',
                    template_id=fruit.id,
                    quantity=Decimal('2'),
                ),
            ],
            created_by=mk_user.id,
        )
        payload = {
            'source_recipe_id': str(culinary.id),
            'output_template_id': str(output.id),
        }

        first = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json=payload,
        )
        assert first.status_code == 201, first.text
        second = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json=payload,
        )
        assert second.status_code == 201, second.text
        assert first.json()['id'] == second.json()['id']
        # Only the first call made anything. A caller that abandons the second
        # half of the bridge cleans up after itself, and must not delete a
        # snapshot that was already there.
        assert first.json()['created'] is True
        assert second.json()['created'] is False
        # Still exactly one snapshot recipe + one line for this pair.
        recipes = (
            db_session.query(MakerRecipe)
            .filter_by(
                organization_id=mk_org.id,
                output_template_id=output.id,
                source_recipe_id=culinary.id,
            )
            .all()
        )
        assert len(recipes) == 1
        assert len(recipes[0].lines) == 1

    def test_from_recipe_reuse_refuses_a_yield_that_differs_from_the_stored_one(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        """A reused snapshot keeps its yield, so an answer that differs is refused.

        The caller plans ``yield x batches`` against the snapshot's per-batch
        yield; taking the new number and dropping it would plan 1.1 kg of
        output against ingredients for 12 kg.
        """
        output = _make_template(db_session, mk_org, 'Shortbread')
        culinary = _make_culinary_recipe(
            db_session, mk_org, servings=12, created_by=mk_user.id
        )
        payload = {
            'source_recipe_id': str(culinary.id),
            'output_template_id': str(output.id),
            'batch_yield_qty': '12',
        }
        first = client.post(
            '/api/v1/maker/recipes/from-recipe', headers=mk_auth_headers, json=payload
        )
        assert first.status_code == 201, first.text

        same = client.post(
            '/api/v1/maker/recipes/from-recipe', headers=mk_auth_headers, json=payload
        )
        assert same.status_code == 201, same.text
        assert same.json()['id'] == first.json()['id']

        differs = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={**payload, 'batch_yield_qty': '1.1'},
        )
        assert differs.status_code == 400, differs.text
        assert '12' in differs.text
        recipe = db_session.get(MakerRecipe, uuid.UUID(first.json()['id']))
        assert recipe is not None
        assert recipe.batch_yield_qty == Decimal('12')

    @pytest.mark.parametrize(
        ('category', 'small', 'large'),
        [('Weight', 'g', 'kg'), ('Volume', 'ml', 'l')],
    )
    def test_from_recipe_without_a_yield_asks_for_one_when_the_output_is_measured(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
        category: str,
        small: str,
        large: str,
    ) -> None:
        """Servings are a count of portions, never an amount of kilograms or litres.

        A caller that names no yield for a product kept in a weight or volume
        unit is asked for one; nothing is stored. Naming the yield is accepted.
        """
        _, large_uom = _make_unit_pair(db_session, category, small, large, 1000.0)
        output = _make_template(db_session, mk_org, 'Shortbread')
        output.uom_id = large_uom.id
        db_session.commit()
        culinary = _make_culinary_recipe(
            db_session, mk_org, servings=12, created_by=mk_user.id
        )
        payload = {
            'source_recipe_id': str(culinary.id),
            'output_template_id': str(output.id),
        }

        refused = client.post(
            '/api/v1/maker/recipes/from-recipe', headers=mk_auth_headers, json=payload
        )
        assert refused.status_code == 400, refused.text
        assert 'yield' in refused.text.lower()
        assert large in refused.text
        assert (
            db_session.query(MakerRecipe)
            .filter(MakerRecipe.output_template_id == output.id)
            .count()
            == 0
        )

        named = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={**payload, 'batch_yield_qty': '1.5'},
        )
        assert named.status_code == 201, named.text
        assert named.json()['batch_yield_qty'] == '1.5000'

    def test_from_recipe_without_a_yield_takes_servings_for_a_counted_output(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        """A piece or a pack is counted like servings, so the number stands."""
        category = UomCategory(name='Unit')
        db_session.add(category)
        db_session.flush()
        piece = Uom(
            category_id=category.id,
            name='Piece',
            symbol='pcs',
            factor=1.0,
            is_reference=True,
            is_system=False,
        )
        db_session.add(piece)
        db_session.commit()
        output = _make_template(db_session, mk_org, 'Cookie')
        output.uom_id = piece.id
        db_session.commit()
        culinary = _make_culinary_recipe(
            db_session, mk_org, servings=12, created_by=mk_user.id
        )

        resp = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={
                'source_recipe_id': str(culinary.id),
                'output_template_id': str(output.id),
            },
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()['batch_yield_qty'] == '12.0000'

    def test_from_recipe_names_the_unit_of_the_stored_yield_it_refuses_to_change(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        """The refusal says "12 kg", not a bare "12"."""
        _, kg = _make_unit_pair(db_session, 'Weight', 'g', 'kg', 1000.0)
        output = _make_template(db_session, mk_org, 'Granola')
        output.uom_id = kg.id
        db_session.commit()
        culinary = _make_culinary_recipe(
            db_session, mk_org, servings=12, created_by=mk_user.id
        )
        payload = {
            'source_recipe_id': str(culinary.id),
            'output_template_id': str(output.id),
            'batch_yield_qty': '12',
        }
        first = client.post(
            '/api/v1/maker/recipes/from-recipe', headers=mk_auth_headers, json=payload
        )
        assert first.status_code == 201, first.text

        differs = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={**payload, 'batch_yield_qty': '1.1'},
        )
        assert differs.status_code == 400, differs.text
        assert '12 kg' in differs.text

        # The catalogue names the culinary recipe a formula came from, so a
        # caller holding the pair can read the stored yield and its unit.
        catalogue = client.get(
            f'/api/v1/maker/recipes?output_template_id={output.id}',
            headers=mk_auth_headers,
        )
        assert catalogue.status_code == 200, catalogue.text
        (item,) = catalogue.json()['items']
        assert item['source_recipe_id'] == str(culinary.id)
        assert item['batch_yield_qty'] == '12.0000'
        assert item['batch_yield_uom_symbol'] == 'kg'

    def test_from_recipe_refuses_an_ingredient_its_stock_cannot_be_read_in(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        """300 g of a product stocked in pieces is refused, as a BOM line is."""
        grams, _ = _make_unit_pair(db_session, 'Weight', 'g', 'kg', 1000.0)
        piece = _make_uom(db_session, 'pcs')
        flour = _make_template(db_session, mk_org, 'Flour')
        flour.uom_id = piece.id
        output = _make_template(db_session, mk_org, 'Bread')
        db_session.commit()
        culinary = _make_culinary_recipe(
            db_session,
            mk_org,
            ingredients=[
                RecipeIngredient(
                    name='flour',
                    template_id=flour.id,
                    quantity=Decimal('300'),
                    uom_id=grams.id,
                )
            ],
            created_by=mk_user.id,
        )

        resp = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={
                'source_recipe_id': str(culinary.id),
                'output_template_id': str(output.id),
            },
        )
        assert resp.status_code == 400, resp.text
        detail = resp.json()['detail']
        # The bridge writes every line of the recipe at once, so the refusal
        # names the ingredient the way the recipe lists it.
        assert detail['code'] == 'BRIDGE_LINE_UNIT_NOT_CONVERTIBLE'
        assert detail['message'].startswith('The ingredient “flour” is kept in pcs')
        assert (
            db_session.query(MakerRecipe)
            .filter(MakerRecipe.output_template_id == output.id)
            .count()
            == 0
        )

    def test_from_recipe_answer_carries_the_real_unit_mismatch_of_each_line(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        """The bridge answer flags a line the same way the recipe read does."""
        grams, _ = _make_unit_pair(db_session, 'Weight', 'g', 'kg', 1000.0)
        flour = _make_template(db_session, mk_org, 'Flour')
        flour.uom_id = grams.id
        output = _make_template(db_session, mk_org, 'Bread')
        db_session.commit()
        culinary = _make_culinary_recipe(
            db_session,
            mk_org,
            ingredients=[
                RecipeIngredient(
                    name='flour',
                    template_id=flour.id,
                    quantity=Decimal('300'),
                    uom_id=grams.id,
                )
            ],
            created_by=mk_user.id,
        )
        payload = {
            'source_recipe_id': str(culinary.id),
            'output_template_id': str(output.id),
        }
        first = client.post(
            '/api/v1/maker/recipes/from-recipe', headers=mk_auth_headers, json=payload
        )
        assert first.status_code == 201, first.text
        assert first.json()['lines'][0]['unit_mismatch'] is False

        # The ingredient's stock unit changes afterwards; the snapshot stays.
        flour.uom_id = _make_uom(db_session, 'pcs').id
        db_session.commit()

        again = client.post(
            '/api/v1/maker/recipes/from-recipe', headers=mk_auth_headers, json=payload
        )
        assert again.status_code == 201, again.text
        detail = client.get(
            f'/api/v1/maker/recipes/{first.json()["id"]}', headers=mk_auth_headers
        )
        assert detail.json()['lines'][0]['unit_mismatch'] is True
        assert again.json()['lines'][0]['unit_mismatch'] is True

    def test_from_recipe_missing_culinary_recipe_returns_404(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        output = _make_template(db_session, mk_org, 'Jam Jar')
        resp = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={
                'source_recipe_id': str(uuid.uuid4()),
                'output_template_id': str(output.id),
            },
        )
        assert resp.status_code == 404, resp.text

    def test_from_recipe_is_org_scoped(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        h: ModuleTestHelper,
        db_session: Session,
    ) -> None:
        other_org = h.create_org('Other Org', ['core', 'maker'])
        other_user = h.create_user(other_org, email='other@example.com')
        output = _make_template(db_session, mk_org, 'Jam Jar')
        foreign_culinary = _make_culinary_recipe(
            db_session,
            other_org,
            name='Foreign Jam',
            created_by=other_user.id,
        )

        resp = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={
                'source_recipe_id': str(foreign_culinary.id),
                'output_template_id': str(output.id),
            },
        )
        # Culinary recipe of another org is invisible → 404, no data leak.
        assert resp.status_code == 404, resp.text

    def test_from_recipe_missing_output_template_returns_404(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        culinary = _make_culinary_recipe(db_session, mk_org, created_by=mk_user.id)
        resp = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={
                'source_recipe_id': str(culinary.id),
                'output_template_id': str(uuid.uuid4()),
            },
        )
        assert resp.status_code == 404, resp.text

    def test_from_recipe_second_snapshot_for_same_product_is_not_default(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        """Bridging a DIFFERENT culinary recipe to a product that already has
        a default maker recipe must not hit the partial unique index (500/409)
        — the new snapshot is created as non-default instead."""
        output = _make_template(db_session, mk_org, 'Jam Jar')
        culinary_a = _make_culinary_recipe(
            db_session, mk_org, name='Jam A', created_by=mk_user.id
        )
        culinary_b = _make_culinary_recipe(
            db_session, mk_org, name='Jam B', created_by=mk_user.id
        )

        first = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={
                'source_recipe_id': str(culinary_a.id),
                'output_template_id': str(output.id),
            },
        )
        assert first.status_code == 201, first.text
        assert first.json()['is_default'] is True

        second = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=mk_auth_headers,
            json={
                'source_recipe_id': str(culinary_b.id),
                'output_template_id': str(output.id),
            },
        )
        assert second.status_code == 201, second.text
        assert second.json()['is_default'] is False

        # Invariant "exactly one default" still holds for the product.
        defaults = (
            db_session.query(MakerRecipe)
            .filter_by(
                organization_id=mk_org.id,
                output_template_id=output.id,
                is_default=True,
            )
            .all()
        )
        assert len(defaults) == 1
        assert str(defaults[0].id) == first.json()['id']


class TestIngredientsWithNoProduct:
    """An ingredient typed by name has no stock, so it cannot become a line."""

    def _bridge(
        self,
        client: TestClient,
        headers: dict[str, str],
        org: Organization,
        user: User,
        db: Session,
    ) -> dict[str, Any]:
        milk = _make_template(db, org, 'Milk')
        output = _make_template(db, org, 'Nut Cake')
        gram = _make_uom(db, 'g')
        culinary = _make_culinary_recipe(
            db,
            org,
            name='Nut Cake',
            ingredients=[
                RecipeIngredient(
                    name='milk', template_id=milk.id, quantity=Decimal('500')
                ),
                RecipeIngredient(
                    name='walnuts', quantity=Decimal('100'), uom_id=gram.id
                ),
            ],
            created_by=user.id,
        )
        resp = client.post(
            '/api/v1/maker/recipes/from-recipe',
            headers=headers,
            json={
                'source_recipe_id': str(culinary.id),
                'output_template_id': str(output.id),
            },
        )
        assert resp.status_code == 201, resp.text
        body: dict[str, Any] = resp.json()
        return body

    def _label(
        self, client: TestClient, headers: dict[str, str], recipe_id: str
    ) -> dict[str, Any]:
        resp = client.get(
            f'/api/v1/maker/labelling/recipes/{recipe_id}', headers=headers
        )
        assert resp.status_code == 200, resp.text
        body: dict[str, Any] = resp.json()
        return body

    def test_is_named_in_the_answer_on_the_recipe_and_on_the_label_check(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        body = self._bridge(client, mk_auth_headers, mk_org, mk_user, db_session)

        [missing] = body['missing_ingredients']
        assert missing['name'] == 'walnuts'
        assert Decimal(missing['quantity']) == Decimal('100')
        assert missing['unit'] == 'g'
        read = client.get(
            f'/api/v1/maker/recipes/{body["id"]}', headers=mk_auth_headers
        ).json()
        assert read['missing_ingredients'] == body['missing_ingredients']

        label = self._label(client, mk_auth_headers, body['id'])
        unchecked = {each['name']: each for each in label['unchecked']}
        assert unchecked['walnuts']['template_id'] is None
        assert unchecked['walnuts']['suggested_allergens'] == ['nuts']
        # A list without the walnuts would print as the whole truth.
        assert label['text'] is None

    def test_linked_to_a_product_it_becomes_a_line(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        body = self._bridge(client, mk_auth_headers, mk_org, mk_user, db_session)
        walnuts = _make_template(db_session, mk_org, 'Walnut Halves')
        [missing] = body['missing_ingredients']
        url = f'/api/v1/maker/recipes/{body["id"]}/missing-ingredients/{missing["id"]}'

        resp = client.post(
            f'{url}/link',
            headers=mk_auth_headers,
            json={
                'child_template_id': str(walnuts.id),
                'qty_per_batch': missing['quantity'],
                'unit': missing['unit'],
                'uom_id': missing['uom_id'],
            },
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()['child_template_id'] == str(walnuts.id)
        read = client.get(
            f'/api/v1/maker/recipes/{body["id"]}', headers=mk_auth_headers
        ).json()
        assert read['missing_ingredients'] == []
        assert len(read['lines']) == 2
        label = self._label(client, mk_auth_headers, body['id'])
        assert None not in [each['template_id'] for each in label['unchecked']]
        assert label['text'] is not None
        # Answered once, it cannot be answered again.
        again = client.delete(url, headers=mk_auth_headers)
        assert again.status_code == 404, again.text

    def test_a_refused_link_leaves_it_missing(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        body = self._bridge(client, mk_auth_headers, mk_org, mk_user, db_session)
        [missing] = body['missing_ingredients']
        milk_id = body['lines'][0]['child_template_id']

        resp = client.post(
            f'/api/v1/maker/recipes/{body["id"]}'
            f'/missing-ingredients/{missing["id"]}/link',
            headers=mk_auth_headers,
            json={'child_template_id': milk_id, 'qty_per_batch': '1', 'unit': 'szt'},
        )

        assert resp.status_code == 409, resp.text
        read = client.get(
            f'/api/v1/maker/recipes/{body["id"]}', headers=mk_auth_headers
        ).json()
        assert read['missing_ingredients'] == body['missing_ingredients']

    def test_removed_it_stops_being_missing(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        body = self._bridge(client, mk_auth_headers, mk_org, mk_user, db_session)
        [missing] = body['missing_ingredients']

        resp = client.delete(
            f'/api/v1/maker/recipes/{body["id"]}/missing-ingredients/{missing["id"]}',
            headers=mk_auth_headers,
        )

        assert resp.status_code == 204, resp.text
        read = client.get(
            f'/api/v1/maker/recipes/{body["id"]}', headers=mk_auth_headers
        ).json()
        assert read['missing_ingredients'] == []
        assert self._label(client, mk_auth_headers, body['id'])['text'] is not None

    def test_is_still_named_on_a_product_made_with_that_recipe(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        body = self._bridge(client, mk_auth_headers, mk_org, mk_user, db_session)
        box = _make_template(db_session, mk_org, 'Gift Box')
        resp = client.post(
            '/api/v1/maker/recipes',
            headers=mk_auth_headers,
            json={
                'output_template_id': str(box.id),
                'name': 'Gift Box',
                'lines': [
                    {
                        'child_template_id': body['output_template_id'],
                        'qty_per_batch': '1',
                        'unit': 'szt',
                    }
                ],
            },
        )
        assert resp.status_code == 201, resp.text

        label = self._label(client, mk_auth_headers, resp.json()['id'])

        assert 'walnuts' in [each['name'] for each in label['unchecked']]
        assert label['text'] is None


class TestRecipeSnapshotApi:
    """recipes_api.get_recipe_snapshot_async — org-scoped read model."""

    def test_snapshot_maps_ingredients(
        self,
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
        async_engine_fixture: Any,
    ) -> None:
        import asyncio

        from sqlalchemy.ext.asyncio import async_sessionmaker

        from app.modules.recipes.recipes_api import recipes_api

        fruit = _make_template(db_session, mk_org, 'Fruit')
        uom_kg = _make_uom(db_session, 'kg')
        culinary = _make_culinary_recipe(
            db_session,
            mk_org,
            servings=4,
            ingredients=[
                RecipeIngredient(
                    name='fruit',
                    template_id=fruit.id,
                    quantity=Decimal('1.5'),
                    uom_id=uom_kg.id,
                ),
                RecipeIngredient(name='salt', quantity=Decimal('1')),
            ],
            created_by=mk_user.id,
        )

        maker = async_sessionmaker(bind=async_engine_fixture, expire_on_commit=False)

        async def _fetch() -> tuple[Any, Any]:
            async with maker() as session:
                snapshot = await recipes_api.get_recipe_snapshot_async(
                    session, mk_org.id, culinary.id
                )
                return (
                    snapshot,
                    [
                        (i.template_id, i.quantity, i.uom_id, i.uom_symbol)
                        for i in snapshot.ingredients
                    ]
                    if snapshot is not None
                    else None,
                )

        snapshot, ingredients = asyncio.run(_fetch())
        assert snapshot is not None
        assert snapshot.name == 'Fruit Jam'
        assert snapshot.servings == 4
        assert len(ingredients) == 2
        linked = ingredients[0]
        assert linked == (fruit.id, Decimal('1.5'), uom_kg.id, 'kg')
        free_text = ingredients[1]
        assert free_text[0] is None  # template_id
        assert free_text[3] is None  # uom_symbol

    def test_snapshot_is_org_scoped(
        self,
        mk_org: Organization,
        h: ModuleTestHelper,
        db_session: Session,
        async_engine_fixture: Any,
    ) -> None:
        import asyncio

        from sqlalchemy.ext.asyncio import async_sessionmaker

        from app.modules.recipes.recipes_api import recipes_api

        other_org = h.create_org('Other Org', ['core', 'recipes'])
        other_user = h.create_user(other_org, email='other@example.com')
        foreign = _make_culinary_recipe(db_session, other_org, created_by=other_user.id)

        maker = async_sessionmaker(bind=async_engine_fixture, expire_on_commit=False)

        async def _fetch() -> bool:
            async with maker() as session:
                return (
                    await recipes_api.get_recipe_snapshot_async(
                        session, mk_org.id, foreign.id
                    )
                    is None
                )

        assert asyncio.run(_fetch()) is True

    def test_snapshot_missing_recipe_returns_none(
        self,
        mk_org: Organization,
        db_session: Session,
        async_engine_fixture: Any,
    ) -> None:
        import asyncio

        from sqlalchemy.ext.asyncio import async_sessionmaker

        from app.modules.recipes.recipes_api import recipes_api

        maker = async_sessionmaker(bind=async_engine_fixture, expire_on_commit=False)

        async def _fetch() -> bool:
            async with maker() as session:
                return (
                    await recipes_api.get_recipe_snapshot_async(
                        session, mk_org.id, uuid.uuid4()
                    )
                    is None
                )

        assert asyncio.run(_fetch()) is True


class TestGenericCreateStampsSnapshot:
    """POST /maker/recipes with source_recipe_id stamps source_snapshot_at."""

    def test_create_with_source_recipe_id_stamps_time(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_user: User,
        db_session: Session,
    ) -> None:
        output = _make_template(db_session, mk_org, 'Jam Jar')
        source_id = _make_culinary_recipe(db_session, mk_org, created_by=mk_user.id).id
        before = datetime.now(tz=UTC)

        resp = client.post(
            '/api/v1/maker/recipes',
            headers=mk_auth_headers,
            json={
                'output_template_id': str(output.id),
                'name': 'Snapshot Jam',
                'source_recipe_id': str(source_id),
            },
        )
        assert resp.status_code == 201, resp.text
        body = resp.json()
        assert body['source_recipe_id'] == str(source_id)
        assert body['source_snapshot_at'] is not None
        stamp = datetime.fromisoformat(
            body['source_snapshot_at'].replace('Z', '+00:00')
        )
        assert stamp >= before
