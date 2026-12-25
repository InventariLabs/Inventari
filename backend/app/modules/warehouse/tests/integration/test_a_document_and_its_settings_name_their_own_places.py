"""A document line and the document settings name only this organization's rows.

Another organization's shelf or print template is refused exactly as an
unknown id is, and the refused save leaves nothing behind.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.template_models import DocumentTemplate
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.storage_location import StorageLocation
from app.modules.warehouse.models import Document, DocumentTypeConfig

from ._documents import DOCUMENTS, create_document

pytestmark = pytest.mark.integration

PROFILE = '/api/v1/warehouse/profile'
TYPE_CONFIG = '/api/v1/warehouse/settings/type-configs/IN'


@pytest.fixture
def stranger(h: ModuleTestHelper) -> Organization:
    return h.create_org('Another Warehouse', ['core', 'items', 'warehouse'])


@pytest.fixture
def foreign_place(h: ModuleTestHelper, stranger: Organization) -> str:
    storage_type = h.create_storage_type(
        'Warehouse', 'WAREHOUSE', organization_id=stranger.id
    )
    user = h.create_user(stranger, email='stranger@example.com')
    return str(
        h.create_storage_location(stranger, storage_type, user, name='Their shelf').id
    )


def _refused(response: Any, status_code: int, code: str) -> None:
    assert response.status_code == status_code, response.text
    assert response.json()['detail']['code'] == code


def _count(db: Session, model: Any) -> int | None:
    db.expire_all()
    return db.scalar(select(func.count()).select_from(model))


def test_a_document_line_refuses_a_foreign_shelf(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    db_session: Session,
    doc_partner: Partner,
    doc_target_location: StorageLocation,
    doc_item: Item,
    foreign_place: str,
) -> None:
    def lines(shelf_id: str) -> list[dict[str, Any]]:
        return [
            {
                'item_id': str(doc_item.id),
                'expected_quantity': 3,
                'target_location_id': shelf_id,
            }
        ]

    header = {
        'type': 'IN',
        'partner_id': str(doc_partner.id),
        'target_location_id': str(doc_target_location.id),
    }
    for refused in (foreign_place, str(uuid.uuid4())):
        response = client.post(
            DOCUMENTS,
            headers=doc_auth_headers,
            json={**header, 'lines': lines(refused)},
        )
        _refused(response, 400, 'STORAGE_NOT_FOUND')
    assert _count(db_session, Document) == 0

    own = str(doc_target_location.id)
    draft = create_document(client, doc_auth_headers, {**header, 'lines': lines(own)})
    for refused in (foreign_place, str(uuid.uuid4())):
        response = client.put(
            f'{DOCUMENTS}/{draft["id"]}',
            headers=doc_auth_headers,
            json={'lines': lines(refused)},
        )
        _refused(response, 400, 'STORAGE_NOT_FOUND')
        kept = client.get(f'{DOCUMENTS}/{draft["id"]}', headers=doc_auth_headers)
        assert [line['target_location_id'] for line in kept.json()['lines']] == [own]


@pytest.mark.parametrize(
    'field', ['default_source_location_id', 'default_target_location_id']
)
def test_a_document_types_default_place_is_not_a_foreign_one(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    db_session: Session,
    doc_target_location: StorageLocation,
    foreign_place: str,
    field: str,
) -> None:
    def save(place_id: str | None) -> Any:
        return client.put(
            TYPE_CONFIG,
            headers=doc_auth_headers,
            json={'document_type': 'IN', field: place_id},
        )

    for refused in (foreign_place, str(uuid.uuid4())):
        _refused(save(refused), 400, 'STORAGE_NOT_FOUND')
    assert _count(db_session, DocumentTypeConfig) == 0

    own = str(doc_target_location.id)
    assert save(own).json()[field] == own
    _refused(save(foreign_place), 400, 'STORAGE_NOT_FOUND')
    cleared = save(None)
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()[field] is None


def test_the_profiles_print_template_is_not_a_foreign_one(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    db_session: Session,
    doc_org: Organization,
    stranger: Organization,
) -> None:
    def template_of(org: Organization) -> str:
        template = DocumentTemplate(
            organization_id=org.id,
            module='warehouse',
            document_type='IN',
            name='Receipt',
            body_html='<p>Receipt</p>',
        )
        db_session.add(template)
        db_session.commit()
        return str(template.id)

    def save(template_id: str | None) -> Any:
        return client.put(
            PROFILE,
            headers=doc_auth_headers,
            json={'default_template_id': template_id},
        )

    for refused in (template_of(stranger), str(uuid.uuid4())):
        _refused(save(refused), 404, 'TEMPLATE_NOT_FOUND')
        profile = client.get(PROFILE, headers=doc_auth_headers)
        assert profile.json()['default_template_id'] is None

    own = template_of(doc_org)
    assert save(own).json()['default_template_id'] == own
    assert save(None).json()['default_template_id'] is None
