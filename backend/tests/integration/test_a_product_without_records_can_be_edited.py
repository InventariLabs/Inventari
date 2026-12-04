"""A product that has no records yet is edited on the product itself.

A product made from a recipe line is a definition with nothing on any shelf, so
there is no record to open and edit. Its name, its unit and what one unit of it
weighs are changed here. A product that has records is edited on them, and its
unit stays: the quantities recorded in it would only be relabelled.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.uom import Uom
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration

URL = '/api/v1/items/product-templates'


def _uom(db: Session, symbol: str) -> str:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None
    return str(uom.id)


def _made_from_a_line(
    client: TestClient, headers: dict[str, str], name: str, uom_id: str
) -> str:
    created = client.post(URL, headers=headers, json={'name': name, 'uom_id': uom_id})
    assert created.status_code == 201, created.text
    return str(created.json()['id'])


def _stock(client: TestClient, headers: dict[str, str], template_id: str) -> dict:
    answer = client.get(f'{URL}/{template_id}/stock', headers=headers)
    assert answer.status_code == 200, answer.text
    return answer.json()


def test_its_name_unit_and_weight_are_changed(
    client: TestClient, auth_headers: dict[str, str], db_session: Session
) -> None:
    template_id = _made_from_a_line(
        client, auth_headers, 'Jute strin', _uom(db_session, 'g')
    )
    assert _stock(client, auth_headers, template_id)['has_records'] is False

    answer = client.patch(
        f'{URL}/{template_id}',
        headers=auth_headers,
        json={
            'name': 'Jute string',
            'uom_id': _uom(db_session, 'pcs'),
            'weight_value': 12.5,
            'weight_uom_id': _uom(db_session, 'g'),
        },
    )

    assert answer.status_code == 200, answer.text
    body = answer.json()
    assert body['name'] == 'Jute string'
    assert body['uom_id'] == _uom(db_session, 'pcs')
    assert Decimal(str(body['weight_value'])) == Decimal('12.5')
    assert body['weight_uom_id'] == _uom(db_session, 'g')


def test_what_is_not_sent_stays_and_an_emptied_weight_is_cleared(
    client: TestClient, auth_headers: dict[str, str], db_session: Session
) -> None:
    litre = _uom(db_session, 'l')
    template_id = _made_from_a_line(client, auth_headers, 'Water', litre)
    weighed = client.patch(
        f'{URL}/{template_id}',
        headers=auth_headers,
        json={'weight_value': 1, 'weight_uom_id': _uom(db_session, 'kg')},
    )
    assert weighed.status_code == 200, weighed.text
    assert weighed.json()['name'] == 'Water'
    assert weighed.json()['uom_id'] == litre

    cleared = client.patch(
        f'{URL}/{template_id}',
        headers=auth_headers,
        json={'weight_value': None, 'weight_uom_id': None},
    )

    assert cleared.status_code == 200, cleared.text
    assert cleared.json()['weight_value'] is None
    assert cleared.json()['weight_uom_id'] is None


def test_a_product_with_records_is_refused(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_storage_location,
) -> None:
    gram = _uom(db_session, 'g')
    template_id = _made_from_a_line(client, auth_headers, 'Salt', gram)
    template = db_session.get(ProductTemplate, template_id)
    assert template is not None
    post_on_shelf(client, auth_headers, template, test_storage_location.id, '5')
    assert _stock(client, auth_headers, template_id)['has_records'] is True

    answer = client.patch(
        f'{URL}/{template_id}',
        headers=auth_headers,
        json={'uom_id': _uom(db_session, 'pcs')},
    )

    assert answer.status_code == 400, answer.text
    assert answer.json()['detail']['code'] == 'PRODUCT_WITH_RECORDS'
    db_session.expire_all()
    kept = db_session.get(ProductTemplate, template_id)
    assert kept is not None
    assert str(kept.uom_id) == gram


def test_a_shared_product_is_refused(
    client: TestClient, auth_headers: dict[str, str], db_session: Session
) -> None:
    shared = ProductTemplate(organization_id=None, name='Shared flour')
    db_session.add(shared)
    db_session.commit()

    answer = client.patch(
        f'{URL}/{shared.id}', headers=auth_headers, json={'name': 'Mine'}
    )

    assert answer.status_code == 400, answer.text
    assert answer.json()['detail']['code'] == 'SHARED_PRODUCT_EDIT'
    db_session.expire_all()
    kept = db_session.get(ProductTemplate, shared.id)
    assert kept is not None
    assert kept.name == 'Shared flour'


def test_another_organizations_product_is_not_found(
    client: TestClient, auth_headers: dict[str, str], db_session: Session
) -> None:
    other = Organization(name=f'Other {uuid4().hex[:8]}')
    db_session.add(other)
    db_session.commit()
    theirs = ProductTemplate(organization_id=other.id, name='Theirs')
    db_session.add(theirs)
    db_session.commit()

    answer = client.patch(
        f'{URL}/{theirs.id}', headers=auth_headers, json={'name': 'Mine'}
    )

    assert answer.status_code == 404, answer.text


def test_a_name_cannot_be_emptied(
    client: TestClient, auth_headers: dict[str, str], db_session: Session
) -> None:
    template_id = _made_from_a_line(
        client, auth_headers, 'Yeast', _uom(db_session, 'g')
    )

    for sent in ({'name': ''}, {'name': '   '}, {'name': None}, {'uom_id': None}):
        answer = client.patch(f'{URL}/{template_id}', headers=auth_headers, json=sent)
        assert answer.status_code == 422, (sent, answer.text)
