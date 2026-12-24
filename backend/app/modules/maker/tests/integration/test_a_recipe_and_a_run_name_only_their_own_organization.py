"""A recipe, its lines and a run name only this organization's units, products and places.

Another organization's id is refused exactly as an unknown one is, and the
refused write leaves nothing behind.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.uom import Uom
from app.models.user import User
from app.modules.maker.models import BoMLine, MakerRecipe, ProductionOrder
from app.modules.recipes.models.recipe import Recipe

from .conftest import _make_template, post_bom_line

pytestmark = pytest.mark.integration

RECIPES = '/api/v1/maker/recipes'


@pytest.fixture
def stranger(h: ModuleTestHelper) -> Organization:
    return h.create_org('Another Maker', ['core', 'items', 'locations', 'maker'])


@pytest.fixture
def foreign_unit(h: ModuleTestHelper, stranger: Organization) -> str:
    unit = Uom(
        organization_id=stranger.id,
        category_id=h.get_uom('pcs').category_id,
        name='Their tray',
        symbol='try',
    )
    h.db.add(unit)
    h.db.commit()
    return str(unit.id)


def _refused_as_unknown(response: Any, code: str) -> None:
    assert response.status_code == 404, response.text
    assert response.json()['detail']['code'] == code


def _count(db: Session, model: Any) -> int | None:
    db.expire_all()
    return db.scalar(select(func.count()).select_from(model))


def _recipe(db: Session, org: Organization, name: str) -> MakerRecipe:
    recipe = MakerRecipe(
        organization_id=org.id,
        output_template_id=_make_template(db, org, name=name).id,
        name=name,
        batch_yield_qty=Decimal('1'),
        is_default=True,
    )
    db.add(recipe)
    db.commit()
    return recipe


@pytest.mark.parametrize('source', ['by hand', 'from a kitchen recipe'])
def test_a_new_recipe_refuses_a_foreign_yield_unit(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_user: User,
    h: ModuleTestHelper,
    db_session: Session,
    foreign_unit: str,
    source: str,
) -> None:
    output = _make_template(db_session, mk_org, name='Bread')
    body: dict[str, Any] = {'output_template_id': str(output.id), 'name': 'Bread'}
    url = RECIPES
    if source != 'by hand':
        kitchen = Recipe(
            organization_id=mk_org.id, name='Bread', servings=4, created_by=mk_user.id
        )
        db_session.add(kitchen)
        db_session.commit()
        url = f'{RECIPES}/from-recipe'
        body['source_recipe_id'] = str(kitchen.id)

    def create(unit: str) -> Any:
        return client.post(
            url,
            headers=mk_auth_headers,
            json={**body, 'batch_yield_qty': '4', 'batch_yield_uom_id': unit},
        )

    for refused in (foreign_unit, str(uuid.uuid4())):
        _refused_as_unknown(create(refused), 'UOM_NOT_FOUND')
    assert _count(db_session, MakerRecipe) == 0

    kept = create(str(h.get_uom('pcs').id))
    assert kept.status_code == 201, kept.text


def test_an_edited_recipe_refuses_a_foreign_yield_unit(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    h: ModuleTestHelper,
    db_session: Session,
    foreign_unit: str,
) -> None:
    recipe = _recipe(db_session, mk_org, 'Bread')

    def edit(unit: str) -> Any:
        return client.patch(
            f'{RECIPES}/{recipe.id}',
            headers=mk_auth_headers,
            json={'name': 'Rye bread', 'batch_yield_uom_id': unit},
        )

    for refused in (foreign_unit, str(uuid.uuid4())):
        _refused_as_unknown(edit(refused), 'UOM_NOT_FOUND')
        db_session.refresh(recipe)
        assert (recipe.name, recipe.batch_yield_uom_id) == ('Bread', None)

    kept = edit(str(h.get_uom('pcs').id))
    assert kept.status_code == 200, kept.text


def test_a_line_of_a_product_without_a_unit_refuses_a_foreign_unit(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    h: ModuleTestHelper,
    db_session: Session,
    foreign_unit: str,
) -> None:
    """With no stock unit to compare with, the line's own unit is still looked up."""
    recipe = _recipe(db_session, mk_org, 'Bread')
    flour = _make_template(db_session, mk_org, name='Flour')

    def write(unit: str, line_id: str | None = None) -> Any:
        url = f'{RECIPES}/{recipe.id}/bom-lines'
        body = {'qty_per_batch': '1', 'uom_id': unit}
        if line_id is not None:
            return client.patch(f'{url}/{line_id}', headers=mk_auth_headers, json=body)
        return client.post(
            url,
            headers=mk_auth_headers,
            json={**body, 'child_template_id': str(flour.id), 'unit': 'pcs'},
        )

    for refused in (foreign_unit, str(uuid.uuid4())):
        _refused_as_unknown(write(refused), 'UOM_NOT_FOUND')
    assert _count(db_session, BoMLine) == 0

    built_in = h.get_uom('pcs').id
    added = write(str(built_in))
    assert added.status_code == 201, added.text
    for refused in (foreign_unit, str(uuid.uuid4())):
        _refused_as_unknown(write(refused, added.json()['id']), 'UOM_NOT_FOUND')
    db_session.expire_all()
    assert db_session.scalars(select(BoMLine.uom_id)).all() == [built_in]


def test_a_line_is_not_moved_under_a_foreign_product(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    db_session: Session,
    stranger: Organization,
) -> None:
    parent = _make_template(db_session, mk_org, name='Bread')
    flour = _make_template(db_session, mk_org, name='Flour')
    theirs = _make_template(db_session, stranger, name='Their cake')
    added = post_bom_line(
        client,
        mk_auth_headers,
        db_session,
        mk_org.id,
        {
            'parent_template_id': str(parent.id),
            'child_template_id': str(flour.id),
            'qty_per_batch': '1',
            'unit': 'pcs',
        },
    )
    assert added.status_code == 201, added.text

    for refused in (str(theirs.id), str(uuid.uuid4())):
        response = client.post(
            f'/api/v1/maker/bom/{added.json()["id"]}/move',
            headers=mk_auth_headers,
            json={'new_parent_template_id': refused},
        )
        _refused_as_unknown(response, 'PRODUCT_TEMPLATE_NOT_FOUND')
    assert _count(db_session, MakerRecipe) == 1
    assert db_session.scalars(select(BoMLine.parent_template_id)).all() == [parent.id]


def test_a_run_refuses_a_foreign_output_place(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_output_loc: StorageLocation,
    mk_storage_type: StorageType,
    h: ModuleTestHelper,
    db_session: Session,
    stranger: Organization,
) -> None:
    recipe = _recipe(db_session, mk_org, 'Bread')
    foreign_place = h.create_storage_location(
        stranger,
        mk_storage_type,
        h.create_user(stranger, email='stranger@example.com'),
        name='Their shelf',
    )

    def plan(place_id: str) -> Any:
        return client.post(
            '/api/v1/maker/production/orders',
            headers=mk_auth_headers,
            json={
                'output_template_id': str(recipe.output_template_id),
                'output_location_id': place_id,
                'planned_qty': '1',
            },
        )

    for refused in (str(foreign_place.id), str(uuid.uuid4())):
        _refused_as_unknown(plan(refused), 'STORAGE_NOT_FOUND')
    assert _count(db_session, ProductionOrder) == 0

    kept = plan(str(mk_output_loc.id))
    assert kept.status_code == 201, kept.text
