"""Cooking a culinary recipe into a new product: all of it is saved, or none.

``POST /maker/recipes/from-recipe`` with ``new_output`` and ``run`` creates the
product, the production recipe and the draft run in one request. A recipe with
missing ingredients is refused until they are confirmed, and each answer to them
is checked by the same request, so nothing exists before the run does.
"""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal
from typing import Any
from uuid import uuid4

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


@pytest.fixture
def cook(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_user: User,
    mk_output_loc: StorageLocation,
    pieces: Uom,
    db_session: Session,
) -> Callable[..., Any]:
    """Posts a recipe whose ``love`` names no product, with the given answers."""
    culinary = _culinary(db_session, mk_org, mk_user, loose='love')
    body = _request(culinary, mk_output_loc, pieces)

    def post(**extra: Any) -> Any:
        return client.post(_BRIDGE, headers=mk_auth_headers, json={**body, **extra})

    return post


def _missing(refused: Any) -> list[dict[str, Any]]:
    assert refused.status_code == 422, refused.text
    assert refused.json()['detail']['error'] == 'missing_ingredients'
    missing: list[dict[str, Any]] = refused.json()['detail']['missing_ingredients']
    return missing


def _linked(missing_id: str, **product: Any) -> dict[str, Any]:
    line = {'qty_per_batch': '1', 'unit': 'pcs', **product}
    return {'missing_id': missing_id, 'line': line}


def test_nothing_is_saved_while_missing_ingredients_are_read_and_answered(
    cook: Callable[..., Any], mk_org: Organization, db_session: Session
) -> None:
    (love,) = _missing(cook())
    assert love['name'] == 'love'
    assert _saved(db_session, mk_org) == (0, 0, 0)

    # The same ingredient keeps its id, so the next request can name it.
    without = [{'missing_id': love['id'], 'line': None}]
    assert _missing(cook(missing_answers=without)) == []
    assert _saved(db_session, mk_org) == (0, 0, 0)


@pytest.mark.parametrize('answered', [False, True])
def test_a_confirmed_run_is_saved_with_what_was_answered(
    cook: Callable[..., Any],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    db_session: Session,
    answered: bool,
) -> None:
    (love,) = _missing(cook())
    answers = [{'missing_id': love['id'], 'line': None}] if answered else []

    planned = cook(
        missing_answers=answers,
        confirm_missing=True,
        run={
            'planned_qty': '8',
            'output_location_id': str(mk_output_loc.id),
            'confirm_shortage': True,
        },
    )

    assert planned.status_code == 201, planned.text
    assert planned.json()['order_id']
    left = [each['name'] for each in planned.json()['missing_ingredients']]
    assert left == ([] if answered else ['love'])
    assert _saved(db_session, mk_org) == (1, 1, 1)


def test_an_ingredient_linked_to_a_new_product_counts_in_the_run(
    cook: Callable[..., Any],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    pieces: Uom,
    db_session: Session,
) -> None:
    (love,) = _missing(cook())
    new = {'name': 'Love jar', 'uom_id': str(pieces.id)}
    answers = [_linked(love['id'], new_product=new, uom_id=str(pieces.id))]
    assert _missing(cook(missing_answers=answers)) == []

    short = cook(missing_answers=answers, confirm_missing=True)

    assert short.status_code == 422, short.text
    assert short.json()['detail']['error'] == 'shortage_warning'
    names = {
        each['child_template_name'] for each in short.json()['detail']['shortages']
    }
    assert names == {'Egg', 'Love jar'}
    made = select(ProductTemplate.id).where(ProductTemplate.name == 'Love jar')
    db_session.expire_all()
    assert db_session.scalars(made).all() == []

    planned = cook(
        missing_answers=answers,
        confirm_missing=True,
        run={
            'planned_qty': '8',
            'output_location_id': str(mk_output_loc.id),
            'confirm_shortage': True,
        },
    )

    assert planned.status_code == 201, planned.text
    assert len(planned.json()['lines']) == 2
    assert len(db_session.scalars(made).all()) == 1
    assert _saved(db_session, mk_org) == (1, 1, 1)


def test_an_answer_the_recipe_refuses_is_refused_as_it_is_given(
    cook: Callable[..., Any], mk_org: Organization, db_session: Session
) -> None:
    (love,) = _missing(cook())
    egg = db_session.scalar(
        select(ProductTemplate.id).where(ProductTemplate.name == 'Egg')
    )

    twice = cook(
        missing_answers=[_linked(love['id'], child_template_id=str(egg))],
    )

    assert twice.status_code == 409, twice.text
    assert twice.json()['detail']['code'] == 'DUPLICATE_BOM_LINE'
    assert _saved(db_session, mk_org) == (0, 0, 0)


def test_an_answer_to_an_ingredient_that_is_gone_names_itself(
    cook: Callable[..., Any], mk_org: Organization, db_session: Session
) -> None:
    """The sheet reads this code to ask about the missing ingredients anew."""
    stale = cook(missing_answers=[{'missing_id': str(uuid4()), 'line': None}])

    assert stale.status_code == 404, stale.text
    detail = stale.json()['detail']
    assert detail['code'] == 'MAKER_MISSING_INGREDIENT_NOT_FOUND'
    assert detail['message'].startswith('This ingredient is no longer missing')
    assert _saved(db_session, mk_org) == (0, 0, 0)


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
