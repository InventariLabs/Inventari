"""A recipe and a shopping exclusion name their own organization's rows.

``template_id``, ``uom_id`` and ``price_uom_id`` are fields the client fills
in, and what is stored there is read back with the product's name, picture and
nutrition values. Another organization's id is therefore refused at save, with
the same answer an unknown id gets. Shared rows — a built-in unit, a product
that belongs to no organization — stay open to everybody.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.uom import Uom, UomCategory

pytestmark = pytest.mark.integration

RECIPES = '/api/v1/recipes'
EXCLUSIONS = '/api/v1/recipes/meal-plans/exclusions'
_ORG_MODULES = ['core', 'items', 'locations', 'categories', 'recipes']

_LINE_REFERENCES = [
    ('template_id', 'TEMPLATE_NOT_FOUND'),
    ('uom_id', 'UOM_NOT_FOUND'),
    ('price_uom_id', 'UOM_NOT_FOUND'),
]


@pytest.fixture
def own_org(h: ModuleTestHelper) -> Organization:
    return h.create_org('Own Kitchen', _ORG_MODULES)


@pytest.fixture
def own_headers(h: ModuleTestHelper, own_org: Organization) -> dict[str, str]:
    return h.get_auth_headers(h.create_user(own_org, email='own-kitchen@example.com'))


@pytest.fixture
def stranger_org(h: ModuleTestHelper) -> Organization:
    return h.create_org('Stranger Kitchen', _ORG_MODULES)


@pytest.fixture
def stranger_ids(
    h: ModuleTestHelper, db_session: Session, stranger_org: Organization
) -> dict[str, str]:
    """The id each reference field would take from the other organization."""
    product = h.create_template(stranger_org, name='Stranger Product')
    category = db_session.scalars(
        select(UomCategory).where(UomCategory.organization_id.is_(None))
    ).first()
    assert category is not None
    unit = Uom(
        organization_id=stranger_org.id,
        category_id=category.id,
        name='Stranger Unit',
        symbol='su',
    )
    db_session.add(unit)
    db_session.commit()
    return {
        'template_id': str(product.id),
        'uom_id': str(unit.id),
        'price_uom_id': str(unit.id),
    }


def _line(h: ModuleTestHelper, **fields: Any) -> dict[str, Any]:
    return {
        'name': 'Flour',
        'quantity': 1,
        'uom_id': str(h.get_uom('g').id),
        'price': 2,
        **fields,
    }


def _recipe(*lines: dict[str, Any]) -> dict[str, Any]:
    return {'name': 'Bread', 'servings': 2, 'ingredients': list(lines)}


@pytest.mark.parametrize(('field', 'code'), _LINE_REFERENCES)
def test_a_new_recipe_refuses_a_strangers_id_like_an_unknown_one(
    client: TestClient,
    own_headers: dict[str, str],
    stranger_ids: dict[str, str],
    h: ModuleTestHelper,
    field: str,
    code: str,
) -> None:
    foreign, unknown = (
        client.post(
            RECIPES,
            headers=own_headers,
            json=_recipe(_line(h, **{field: value})),
        )
        for value in (stranger_ids[field], str(uuid.uuid4()))
    )

    assert foreign.status_code == status.HTTP_404_NOT_FOUND, foreign.text
    assert foreign.json()['detail']['code'] == code
    assert unknown.status_code == foreign.status_code, unknown.text
    assert unknown.json() == foreign.json()
    assert client.get(RECIPES, headers=own_headers).json()['total'] == 0


@pytest.mark.parametrize(('field', 'code'), _LINE_REFERENCES)
@pytest.mark.parametrize('line_is', ['kept', 'added'])
def test_an_edit_refuses_a_strangers_id_and_changes_nothing(
    client: TestClient,
    own_headers: dict[str, str],
    stranger_ids: dict[str, str],
    h: ModuleTestHelper,
    field: str,
    code: str,
    line_is: str,
) -> None:
    created = client.post(RECIPES, headers=own_headers, json=_recipe(_line(h)))
    assert created.status_code == status.HTTP_201_CREATED, created.text
    url = f'{RECIPES}/{created.json()["id"]}'
    before = client.get(url, headers=own_headers).json()
    kept = _line(h, id=before['ingredients'][0]['id'])
    lines = (
        [{**kept, field: stranger_ids[field]}]
        if line_is == 'kept'
        else [kept, _line(h, **{field: stranger_ids[field]})]
    )

    response = client.put(url, headers=own_headers, json={'ingredients': lines})

    assert response.status_code == status.HTTP_404_NOT_FOUND, response.text
    assert response.json()['detail']['code'] == code
    assert client.get(url, headers=own_headers).json() == before


def test_a_recipe_names_its_own_and_the_shared_rows(
    client: TestClient,
    db_session: Session,
    own_headers: dict[str, str],
    own_org: Organization,
    h: ModuleTestHelper,
) -> None:
    own = h.create_template(own_org, name='Own Product')
    shared = ProductTemplate(name='Shared Product', organization_id=None)
    db_session.add(shared)
    db_session.commit()
    built_in = str(h.get_uom('kg').id)

    created = client.post(
        RECIPES,
        headers=own_headers,
        json=_recipe(
            _line(h, template_id=str(own.id), price_uom_id=built_in),
            _line(h, template_id=str(shared.id), uom_id=built_in),
        ),
    )

    assert created.status_code == status.HTTP_201_CREATED, created.text
    assert [line['template_id'] for line in created.json()['ingredients']] == [
        str(own.id),
        str(shared.id),
    ]


def test_an_exclusion_refuses_a_strangers_product_like_an_unknown_one(
    client: TestClient,
    own_headers: dict[str, str],
    stranger_ids: dict[str, str],
) -> None:
    foreign, unknown = (
        client.post(
            EXCLUSIONS,
            headers=own_headers,
            json={'name': 'Salt', 'template_id': value},
        )
        for value in (stranger_ids['template_id'], str(uuid.uuid4()))
    )

    assert foreign.status_code == status.HTTP_404_NOT_FOUND, foreign.text
    assert foreign.json()['detail']['code'] == 'TEMPLATE_NOT_FOUND'
    assert unknown.status_code == foreign.status_code, unknown.text
    assert unknown.json() == foreign.json()
    assert client.get(EXCLUSIONS, headers=own_headers).json()['total'] == 0


def test_an_exclusion_names_its_own_product(
    client: TestClient,
    own_headers: dict[str, str],
    own_org: Organization,
    h: ModuleTestHelper,
) -> None:
    own = h.create_template(own_org, name='Own Salt')

    created = client.post(
        EXCLUSIONS,
        headers=own_headers,
        json={'name': 'Salt', 'template_id': str(own.id)},
    )

    assert created.status_code == status.HTTP_201_CREATED, created.text
    [listed] = client.get(EXCLUSIONS, headers=own_headers).json()['items']
    assert listed['template_name'] == 'Own Salt'
