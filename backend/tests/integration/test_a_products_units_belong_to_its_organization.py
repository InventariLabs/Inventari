"""Every unit and place a product, a record or a label names is this organization's.

A unit is the organization's own or a built-in one. Another organization's
unit or place is refused exactly as an unknown id is, and nothing is stored.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any, NamedTuple

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.item_history import ItemHistory
from app.models.label_pool import LabelPool
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User

pytestmark = pytest.mark.integration

ITEMS = '/api/v1/items'
UNIT_FIELDS = ('uom_id', 'weight_uom_id', 'volume_uom_id')


class _Scene(NamedTuple):
    org: Organization
    headers: dict[str, str]
    shelf: StorageLocation
    foreign_place: str
    #: Another organization's unit, one per kind of measure.
    foreign: dict[str, str]
    built_in: dict[str, str]


@pytest.fixture
def scene(h: ModuleTestHelper) -> _Scene:
    def shelf_of(org: Organization, user: User) -> StorageLocation:
        storage_type = h.create_storage_type('Shelf', 'SHELF', organization_id=org.id)
        return h.create_storage_location(org, storage_type, user, name='Shelf')

    modules = ['core', 'items', 'locations', 'categories']
    org, stranger = h.create_org('Mine', modules), h.create_org('Theirs', modules)
    user = h.create_user(org, email='mine@example.com')
    foreign_shelf = shelf_of(stranger, h.create_user(stranger, email='t@example.com'))
    built_in = {
        field: h.get_uom(symbol)
        for field, symbol in zip(UNIT_FIELDS, ('pcs', 'kg', 'l'), strict=True)
    }
    foreign = {
        field: Uom(
            organization_id=stranger.id,
            category_id=unit.category_id,
            name=f'Their {unit.name}',
            symbol=f'x{unit.symbol}',
            factor=unit.factor,
        )
        for field, unit in built_in.items()
    }
    h.db.add_all(foreign.values())
    h.db.commit()
    return _Scene(
        org=org,
        headers=h.get_auth_headers(user),
        shelf=shelf_of(org, user),
        foreign_place=str(foreign_shelf.id),
        foreign={field: str(unit.id) for field, unit in foreign.items()},
        built_in={field: str(unit.id) for field, unit in built_in.items()},
    )


def _refused_as_unknown(response: Any, code: str = 'UOM_NOT_FOUND') -> None:
    assert response.status_code == 404, response.text
    assert response.json()['detail']['code'] == code


def _count(db: Session, scene: _Scene, model: Any) -> int | None:
    db.expire_all()
    return db.scalar(
        select(func.count())
        .select_from(model)
        .where(model.organization_id == scene.org.id)
    )


def _record(client: TestClient, scene: _Scene, **extra: Any) -> Any:
    return client.post(
        ITEMS,
        headers=scene.headers,
        json={
            'name': 'Olive oil',
            'location_id': str(scene.shelf.id),
            'quantity': '1',
            **extra,
        },
    )


@pytest.mark.parametrize('field', UNIT_FIELDS)
def test_a_new_record_refuses_a_foreign_unit(
    client: TestClient, db_session: Session, scene: _Scene, field: str
) -> None:
    measure = {'weight_value': '1'} if field == 'weight_uom_id' else {}
    for refused in (scene.foreign[field], str(uuid.uuid4())):
        _refused_as_unknown(_record(client, scene, **measure, **{field: refused}))
    assert _count(db_session, scene, Item) == 0
    assert _count(db_session, scene, ProductTemplate) == 0

    kept = _record(client, scene, **measure, **{field: scene.built_in[field]})
    assert kept.status_code == 201, kept.text


@pytest.mark.parametrize('field', UNIT_FIELDS)
def test_a_new_product_refuses_a_foreign_unit(
    client: TestClient, db_session: Session, scene: _Scene, field: str
) -> None:
    def create(unit: str) -> Any:
        return client.post(
            f'{ITEMS}/product-templates',
            headers=scene.headers,
            json={'name': 'Olive oil', field: unit},
        )

    for refused in (scene.foreign[field], str(uuid.uuid4())):
        _refused_as_unknown(create(refused))
    assert _count(db_session, scene, ProductTemplate) == 0

    kept = create(scene.built_in[field])
    assert kept.status_code == 201, kept.text
    assert kept.json()[field] == scene.built_in[field]


@pytest.mark.parametrize('field', UNIT_FIELDS)
def test_an_edited_product_refuses_a_foreign_unit(
    client: TestClient, h: ModuleTestHelper, scene: _Scene, field: str
) -> None:
    product = h.create_template(scene.org, name='Olive oil')

    def edit(unit: str) -> Any:
        return client.patch(
            f'{ITEMS}/product-templates/{product.id}',
            headers=scene.headers,
            json={field: unit},
        )

    for refused in (scene.foreign[field], str(uuid.uuid4())):
        _refused_as_unknown(edit(refused))
        h.db.refresh(product)
        assert getattr(product, field) is None

    kept = edit(scene.built_in[field])
    assert kept.status_code == 200, kept.text


@pytest.mark.parametrize('field', ['uom_id', 'weight_uom_id'])
@pytest.mark.parametrize('door', ['single', 'bulk'])
def test_an_edited_record_refuses_a_foreign_unit(
    client: TestClient, db_session: Session, scene: _Scene, field: str, door: str
) -> None:
    created = _record(
        client,
        scene,
        uom_id=scene.built_in['uom_id'],
        weight_value='1',
        weight_uom_id=scene.built_in['weight_uom_id'],
    )
    assert created.status_code == 201, created.text
    record_id = created.json()['id']

    def edit(unit: str) -> Any:
        changes = {'name': 'Renamed', field: unit}
        if door == 'single':
            return client.put(
                f'{ITEMS}/{record_id}', headers=scene.headers, json=changes
            )
        return client.patch(
            f'{ITEMS}/bulk',
            headers=scene.headers,
            json={'item_ids': [record_id], 'update_data': changes},
        )

    for refused in (scene.foreign[field], str(uuid.uuid4())):
        _refused_as_unknown(edit(refused))
        db_session.expire_all()
        record = db_session.get(Item, uuid.UUID(record_id))
        assert record is not None and record.template is not None
        assert record.name == 'Olive oil'
        assert str(getattr(record.template, field)) == scene.built_in[field]

    kept = edit(scene.built_in[field])
    assert kept.status_code == 200, kept.text


def test_what_is_left_of_a_package_refuses_a_foreign_unit(
    client: TestClient, db_session: Session, scene: _Scene
) -> None:
    created = _record(
        client,
        scene,
        uom_id=scene.built_in['uom_id'],
        weight_value='2',
        weight_uom_id=scene.built_in['weight_uom_id'],
    )
    assert created.status_code == 201, created.text
    record_id = created.json()['id']

    def leave(unit: str) -> Any:
        return client.post(
            f'{ITEMS}/{record_id}/use-partially',
            headers=scene.headers,
            json={'left': '1', 'left_uom_id': unit},
        )

    for refused in (scene.foreign['weight_uom_id'], str(uuid.uuid4())):
        _refused_as_unknown(leave(refused))
        db_session.expire_all()
        record = db_session.get(Item, uuid.UUID(record_id))
        assert record is not None and record.quantity == Decimal('1')

    kept = leave(scene.built_in['weight_uom_id'])
    assert kept.status_code == 200, kept.text


def test_a_finished_packages_history_does_not_name_a_foreign_unit(
    client: TestClient, db_session: Session, scene: _Scene
) -> None:
    """Nothing left needs no conversion, and the unit's symbol stays unread."""
    created = _record(client, scene, uom_id=scene.built_in['uom_id'])
    assert created.status_code == 201, created.text
    record_id = created.json()['id']

    finished = client.post(
        f'{ITEMS}/{record_id}/use-partially',
        headers=scene.headers,
        json={'left': '0', 'left_uom_id': scene.foreign['weight_uom_id']},
    )
    assert finished.status_code == 200, finished.text
    opened = db_session.scalars(
        select(ItemHistory).where(
            ItemHistory.item_id == uuid.UUID(record_id),
            ItemHistory.action == 'OPENED',
        )
    ).one()
    assert opened.changes['left'] == '0'
    assert 'left_unit' not in opened.changes


def test_a_label_pool_refuses_a_foreign_place(
    client: TestClient, db_session: Session, scene: _Scene
) -> None:
    def generate(place_id: str | None) -> Any:
        return client.post(
            '/api/v1/labels/pool/generate',
            headers=scene.headers,
            json={'count': 2, 'target_location_id': place_id},
        )

    for refused in (scene.foreign_place, str(uuid.uuid4())):
        _refused_as_unknown(generate(refused), 'STORAGE_NOT_FOUND')
    assert _count(db_session, scene, LabelPool) == 0

    assert generate(str(scene.shelf.id)).status_code == 201
    assert generate(None).status_code == 201
