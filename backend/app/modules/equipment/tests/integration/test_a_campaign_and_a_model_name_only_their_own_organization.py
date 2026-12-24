"""A campaign's scope and a model's category belong to this organization.

A category is the organization's own or a built-in one. Another organization's
place or category is refused exactly as an unknown id is, and nothing is stored.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, NamedTuple

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.category import Category
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.equipment.models import AuditCampaign

pytestmark = pytest.mark.integration

CAMPAIGNS = '/api/v1/equipment/campaigns'
MODELS = '/api/v1/equipment/models'


class _Scene(NamedTuple):
    org: Organization
    headers: dict[str, str]
    #: The id a scope of each kind may name, and another organization's.
    own: dict[str, str]
    foreign: dict[str, str]
    built_in_category: str


@pytest.fixture
def scene(h: ModuleTestHelper) -> _Scene:
    modules = ['core', 'items', 'locations', 'categories', 'equipment']
    org, stranger = h.create_org('Mine', modules), h.create_org('Theirs', modules)
    user = h.create_user(org, email='mine@example.com')

    def scopes_of(owner: Organization, email: str | None) -> dict[str, str]:
        keeper = h.create_user(owner, email=email) if email else user
        storage_type = h.create_storage_type('Shelf', 'SHELF', organization_id=owner.id)
        shelf: StorageLocation = h.create_storage_location(
            owner, storage_type, keeper, name='Shelf'
        )
        category = Category(organization_id=owner.id, name='Laptops', code='LAPTOPS')
        h.db.add(category)
        h.db.commit()
        return {'STORAGE': str(shelf.id), 'CATEGORY': str(category.id)}

    built_in = Category(organization_id=None, name='Phones', code='PHONES')
    h.db.add(built_in)
    h.db.commit()
    return _Scene(
        org=org,
        headers=h.get_auth_headers(user),
        own=scopes_of(org, None),
        foreign=scopes_of(stranger, 'theirs@example.com'),
        built_in_category=str(built_in.id),
    )


def _refused_as_unknown(response: Any, code: str) -> None:
    assert response.status_code == 404, response.text
    assert response.json()['detail']['code'] == code


def _count(db: Session, scene: _Scene, model: Any) -> int | None:
    db.expire_all()
    return db.scalar(
        select(func.count())
        .select_from(model)
        .where(model.organization_id == scene.org.id)
    )


@pytest.mark.parametrize(
    ('scope_type', 'code'),
    [('STORAGE', 'STORAGE_NOT_FOUND'), ('CATEGORY', 'CATEGORY_NOT_FOUND')],
)
@pytest.mark.usefixtures('frozen_clock')
def test_a_campaign_refuses_a_foreign_scope(
    client: TestClient, db_session: Session, scene: _Scene, scope_type: str, code: str
) -> None:
    def plan(scope_id: str) -> Any:
        return client.post(
            CAMPAIGNS,
            headers=scene.headers,
            json={
                'name': 'Yearly check',
                'deadline': (datetime.now(UTC) + timedelta(days=14)).isoformat(),
                'scope_type': scope_type,
                'scope_filter_id': scope_id,
            },
        )

    for refused in (scene.foreign[scope_type], str(uuid.uuid4())):
        _refused_as_unknown(plan(refused), code)
    assert _count(db_session, scene, AuditCampaign) == 0

    kept = plan(scene.own[scope_type])
    assert kept.status_code == 201, kept.text


def test_a_new_model_refuses_a_foreign_category(
    client: TestClient, db_session: Session, scene: _Scene
) -> None:
    def create(category_id: str) -> Any:
        return client.post(
            MODELS,
            headers=scene.headers,
            json={'name': 'Latitude 5540', 'category_id': category_id},
        )

    for refused in (scene.foreign['CATEGORY'], str(uuid.uuid4())):
        _refused_as_unknown(create(refused), 'CATEGORY_NOT_FOUND')
    assert _count(db_session, scene, ProductTemplate) == 0

    for kept in (scene.own['CATEGORY'], scene.built_in_category):
        assert create(kept).status_code == 201


def test_an_edited_model_refuses_a_foreign_category(
    client: TestClient, db_session: Session, scene: _Scene
) -> None:
    created = client.post(
        MODELS,
        headers=scene.headers,
        json={'name': 'Latitude 5540', 'category_id': scene.own['CATEGORY']},
    )
    assert created.status_code == 201, created.text
    model_id = created.json()['id']

    def edit(category_id: str) -> Any:
        return client.put(
            f'{MODELS}/{model_id}',
            headers=scene.headers,
            json={'name': 'Renamed', 'category_id': category_id},
        )

    for refused in (scene.foreign['CATEGORY'], str(uuid.uuid4())):
        _refused_as_unknown(edit(refused), 'CATEGORY_NOT_FOUND')
        db_session.expire_all()
        model = db_session.get(ProductTemplate, uuid.UUID(model_id))
        assert model is not None and model.name == 'Latitude 5540'
        stored = (model.meta_data or {})['equipment']
        assert stored['category_id'] == scene.own['CATEGORY']

    assert edit(scene.built_in_category).status_code == 200


def test_a_model_whose_category_was_deleted_can_still_be_edited(
    client: TestClient, db_session: Session, scene: _Scene
) -> None:
    """The edit form sends the stored category back with every save."""
    created = client.post(
        MODELS,
        headers=scene.headers,
        json={'name': 'Latitude 5540', 'category_id': scene.own['CATEGORY']},
    )
    assert created.status_code == 201, created.text
    db_session.delete(db_session.get_one(Category, uuid.UUID(scene.own['CATEGORY'])))
    db_session.commit()

    renamed = client.put(
        f'{MODELS}/{created.json()["id"]}',
        headers=scene.headers,
        json={'name': 'Renamed', 'category_id': scene.own['CATEGORY']},
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()['name'] == 'Renamed'
