"""Cooking a culinary recipe into a new product: all of it is saved, or none.

``POST /maker/recipes/from-recipe`` with ``new_output`` and ``run`` creates the
product, the production recipe and the draft run in one request. A recipe that
names missing ingredients is read before a run is planned from it; leaving then
takes the product along with the recipe (``discard_output``).
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom, UomCategory
from app.models.user import User
from app.modules.maker.models import MakerRecipe, ProductionOrder
from app.modules.recipes.models.recipe import Recipe, RecipeIngredient

pytestmark = pytest.mark.integration

_BRIDGE = '/api/v1/maker/recipes/from-recipe'


@pytest.fixture
def pieces(db_session: Session) -> Uom:
    category = UomCategory(name='Count')
    db_session.add(category)
    db_session.flush()
    uom = Uom(
        category_id=category.id,
        name='piece',
        symbol='pcs',
        factor=1.0,
        is_reference=True,
        is_system=False,
    )
    db_session.add(uom)
    db_session.commit()
    return uom


def _culinary(
    db: Session, org: Organization, user: User, *, loose: str | None = None
) -> Recipe:
    """A recipe needing an egg nobody has, plus ``loose`` as free text."""
    egg = ProductTemplate(organization_id=org.id, name='Egg')
    recipe = Recipe(
        organization_id=org.id, name='Sponge Cake', servings=8, created_by=user.id
    )
    db.add_all([egg, recipe])
    db.flush()
    db.add(
        RecipeIngredient(
            recipe_id=recipe.id, name='egg', template_id=egg.id, quantity=Decimal('3')
        )
    )
    if loose:
        db.add(RecipeIngredient(recipe_id=recipe.id, name=loose, quantity=Decimal('1')))
    db.commit()
    return recipe


def _request(
    culinary: Recipe, location: StorageLocation, uom: Uom, **run: Any
) -> dict[str, Any]:
    return {
        'source_recipe_id': str(culinary.id),
        'new_output': {'name': 'Cake jar', 'uom_id': str(uom.id)},
        'batch_yield_qty': '8',
        'run': {'planned_qty': '8', 'output_location_id': str(location.id), **run},
    }


def _saved(db: Session, org: Organization) -> tuple[int, int, int]:
    """How many products of the typed name, production recipes and runs exist."""
    db.expire_all()
    products = db.scalars(
        select(ProductTemplate.id).where(
            ProductTemplate.organization_id == org.id,
            ProductTemplate.name == 'Cake jar',
        )
    ).all()
    recipes = db.scalars(
        select(MakerRecipe.id).where(MakerRecipe.organization_id == org.id)
    ).all()
    runs = db.scalars(
        select(ProductionOrder.id).where(ProductionOrder.organization_id == org.id)
    ).all()
    return len(products), len(recipes), len(runs)


def test_a_refused_run_leaves_neither_product_nor_recipe(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_user: User,
    mk_output_loc: StorageLocation,
    pieces: Uom,
    db_session: Session,
) -> None:
    body = _request(_culinary(db_session, mk_org, mk_user), mk_output_loc, pieces)

    refused = client.post(_BRIDGE, headers=mk_auth_headers, json=body)

    assert refused.status_code == 422, refused.text
    assert refused.json()['detail']['error'] == 'shortage_warning'
    assert _saved(db_session, mk_org) == (0, 0, 0)

    body['run']['confirm_shortage'] = True
    accepted = client.post(_BRIDGE, headers=mk_auth_headers, json=body)

    assert accepted.status_code == 201, accepted.text
    assert accepted.json()['order_id']
    assert accepted.json()['output_template_name'] == 'Cake jar'
    assert _saved(db_session, mk_org) == (1, 1, 1)


def test_a_recipe_with_missing_ingredients_waits_for_its_reader(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_user: User,
    mk_output_loc: StorageLocation,
    pieces: Uom,
    db_session: Session,
) -> None:
    body = _request(
        _culinary(db_session, mk_org, mk_user, loose='love'),
        mk_output_loc,
        pieces,
    )

    made = client.post(_BRIDGE, headers=mk_auth_headers, json=body)

    assert made.status_code == 201, made.text
    assert made.json()['order_id'] is None
    assert _saved(db_session, mk_org) == (1, 1, 0)

    left = client.delete(
        f'/api/v1/maker/recipes/{made.json()["id"]}',
        headers=mk_auth_headers,
        params={'discard_output': True},
    )

    assert left.status_code == 204, left.text
    assert _saved(db_session, mk_org) == (0, 0, 0)


@pytest.mark.parametrize('another_formula', [False, True])
def test_deleting_a_recipe_keeps_a_product_something_else_names(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_user: User,
    mk_output_loc: StorageLocation,
    pieces: Uom,
    db_session: Session,
    another_formula: bool,
) -> None:
    """Without the flag the product always stays; with it, a second recipe for
    the product keeps it."""
    body = _request(
        _culinary(db_session, mk_org, mk_user, loose='love'),
        mk_output_loc,
        pieces,
    )
    made = client.post(_BRIDGE, headers=mk_auth_headers, json=body).json()
    if another_formula:
        second = client.post(
            '/api/v1/maker/recipes',
            headers=mk_auth_headers,
            json={
                'output_template_id': made['output_template_id'],
                'name': 'Second formula',
                'batch_yield_qty': '1',
            },
        )
        assert second.status_code == 201, second.text

    left = client.delete(
        f'/api/v1/maker/recipes/{made["id"]}',
        headers=mk_auth_headers,
        params={'discard_output': another_formula},
    )

    assert left.status_code == 204, left.text
    assert _saved(db_session, mk_org) == (1, int(another_formula), 0)


def test_a_new_product_needs_the_right_to_write_products(
    client: TestClient,
    h: ModuleTestHelper,
    mk_org: Organization,
    mk_user: User,
    mk_output_loc: StorageLocation,
    pieces: Uom,
    db_session: Session,
) -> None:
    planner = h.create_user(mk_org, email='planner@example.com', role='viewer')
    h.grant_permissions(planner, ['maker:read', 'maker:write', 'maker:manage'])
    body = _request(
        _culinary(db_session, mk_org, mk_user, loose='love'),
        mk_output_loc,
        pieces,
    )

    refused = client.post(_BRIDGE, headers=h.get_auth_headers(planner), json=body)

    assert refused.status_code == 403, refused.text
    assert _saved(db_session, mk_org) == (0, 0, 0)


@pytest.mark.parametrize('both', [False, True])
def test_the_output_is_named_once(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_user: User,
    mk_output_loc: StorageLocation,
    pieces: Uom,
    db_session: Session,
    both: bool,
) -> None:
    body = _request(_culinary(db_session, mk_org, mk_user), mk_output_loc, pieces)
    if both:
        body['output_template_id'] = str(mk_user.id)
    else:
        del body['new_output']

    refused = client.post(_BRIDGE, headers=mk_auth_headers, json=body)

    assert refused.status_code == 422, refused.text
    assert _saved(db_session, mk_org) == (0, 0, 0)
