"""An opened pack leaves a shelf in the quantity it holds.

A package opened by cooking holds 0.8 pcs, and a document carries that
remainder like any other stock: the internal issue uses it up, the transfer
carries the record to its new shelf, and the posted figure can be taken back
as it is, by Undo or by a return of all of it. A copy of the document plans
that figure again, whether or not the pack is still there.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any, cast
from uuid import UUID

import pytest
from fastapi import status
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.modules.warehouse.tests.integration._documents import (
    ask_to_confirm,
    complete_document,
    confirm_document,
    create_document,
)
from app.modules.warehouse.tests.integration._records import sow

pytestmark = pytest.mark.integration


def _opened_pack(
    client: Any,
    headers: dict[str, str],
    h: ModuleTestHelper,
    db: Session,
    engine: AsyncEngine,
    org: Organization,
    location: StorageLocation,
    pcs: Uom,
) -> dict[str, Any]:
    """One carded piece on the shelf, opened and left holding 0.8 of it."""
    template = h.create_template(org, name=f'Opened pack {pcs.id}', uom_id=pcs.id)
    record = sow(db, engine, org, template, location.id, Decimal('1'))

    opened = client.post(
        f'/api/v1/items/{record.id}/use-partially',
        headers=headers,
        json={'left': '0.8'},
    )
    assert opened.status_code == status.HTTP_200_OK, opened.text
    assert Decimal(opened.json()['quantity']) == Decimal('0.8')
    return cast(dict[str, Any], opened.json())


@pytest.mark.parametrize(
    ('doc_type', 'moves_shelf'), [('INTERNAL_OUT', False), ('INT', True)]
)
def test_an_opened_pack_is_issued_and_moved_in_the_quantity_it_holds(
    client: Any,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_source_location: StorageLocation,
    doc_target_location: StorageLocation,
    doc_uom_pcs: Uom,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    doc_type: str,
    moves_shelf: bool,
) -> None:
    record = _opened_pack(
        client,
        doc_auth_headers,
        ModuleTestHelper(db_session),
        db_session,
        async_engine_fixture,
        doc_org,
        doc_source_location,
        doc_uom_pcs,
    )

    payload: dict[str, Any] = {
        'type': doc_type,
        'source_location_id': str(doc_source_location.id),
        'lines': [{'item_id': record['id'], 'expected_quantity': 0.8}],
    }
    if moves_shelf:
        payload['target_location_id'] = str(doc_target_location.id)

    document = create_document(client, doc_auth_headers, payload)
    confirm_document(client, doc_auth_headers, document['id'])
    complete_document(client, doc_auth_headers, document['id'])

    db_session.expire_all()
    moved = db_session.get(Item, UUID(record['id']))
    assert moved is not None
    if moves_shelf:
        # The transfer carries the record itself, its remainder included.
        assert moved.storage_location_id == doc_target_location.id
        assert moved.quantity == Decimal('0.800')
    else:
        assert moved.quantity == Decimal('0.000')


@pytest.mark.parametrize(
    ('doc_type', 'way_back'),
    [('INTERNAL_OUT', 'undo'), ('INT', 'undo'), ('INT', 'return')],
)
def test_an_opened_pack_comes_back_in_the_quantity_it_left_in(
    client: Any,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_source_location: StorageLocation,
    doc_target_location: StorageLocation,
    doc_uom_pcs: Uom,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    doc_type: str,
    way_back: str,
) -> None:
    record = _opened_pack(
        client,
        doc_auth_headers,
        ModuleTestHelper(db_session),
        db_session,
        async_engine_fixture,
        doc_org,
        doc_source_location,
        doc_uom_pcs,
    )
    payload: dict[str, Any] = {
        'type': doc_type,
        'source_location_id': str(doc_source_location.id),
        'lines': [{'item_id': record['id'], 'expected_quantity': 0.8}],
    }
    if doc_type == 'INT':
        payload['target_location_id'] = str(doc_target_location.id)
    document = create_document(client, doc_auth_headers, payload)
    confirm_document(client, doc_auth_headers, document['id'])
    complete_document(client, doc_auth_headers, document['id'])

    documents = f'/api/v1/warehouse/documents/{document["id"]}'
    if way_back == 'undo':
        answer = client.post(f'{documents}/undo', headers=doc_auth_headers)
        assert answer.status_code == status.HTTP_200_OK, answer.text
    else:
        answer = client.post(
            f'{documents}/return',
            headers=doc_auth_headers,
            json={
                'reason_code': 'NOT_NEEDED',
                'lines': [{'original_line_number': 1, 'return_quantity': 0.8}],
            },
        )
        assert answer.status_code == status.HTTP_201_CREATED, answer.text
        confirm_document(client, doc_auth_headers, answer.json()['id'])
        complete_document(client, doc_auth_headers, answer.json()['id'])

    db_session.expire_all()
    back = db_session.get(Item, UUID(record['id']))
    assert back is not None
    assert back.storage_location_id == doc_source_location.id
    assert back.quantity == Decimal('0.800')


@pytest.mark.parametrize('record_left', ['used_up', 'deleted'])
def test_a_copy_plans_the_quantity_an_opened_pack_left_in(
    client: Any,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_source_location: StorageLocation,
    doc_uom_pcs: Uom,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    record_left: str,
) -> None:
    record = _opened_pack(
        client,
        doc_auth_headers,
        ModuleTestHelper(db_session),
        db_session,
        async_engine_fixture,
        doc_org,
        doc_source_location,
        doc_uom_pcs,
    )
    document = create_document(
        client,
        doc_auth_headers,
        {
            'type': 'INTERNAL_OUT',
            'source_location_id': str(doc_source_location.id),
            'lines': [{'item_id': record['id'], 'expected_quantity': 0.8}],
        },
    )
    confirm_document(client, doc_auth_headers, document['id'])
    complete_document(client, doc_auth_headers, document['id'])
    if record_left == 'deleted':
        db_session.expire_all()
        used_up = db_session.get(Item, UUID(record['id']))
        assert used_up is not None
        used_up.is_deleted = True
        db_session.commit()

    documents = '/api/v1/warehouse/documents'
    copy = client.post(
        f'{documents}/{document["id"]}/duplicate', headers=doc_auth_headers
    )

    assert copy.status_code == status.HTTP_201_CREATED, copy.text
    assert copy.json()['status'] == 'DRAFT'
    [line] = copy.json()['lines']
    assert Decimal(str(line['expected_quantity'])) == Decimal('0.8')

    # The draft is a plan: issuing it still asks for goods that are there,
    # and a quantity typed into it is held to the unit.
    refused = ask_to_confirm(client, doc_auth_headers, copy.json()['id'])
    assert refused.status_code == status.HTTP_400_BAD_REQUEST, refused.text
    assert 'UOM_QUANTITY' not in refused.text
    typed = client.put(
        f'{documents}/{copy.json()["id"]}',
        headers=doc_auth_headers,
        json={
            'lines': [
                {
                    'product_template_id': line['product_template_id'],
                    'name': line['name'],
                    'uom_id': line['uom_id'],
                    'expected_quantity': 0.8,
                }
            ]
        },
    )
    assert typed.status_code == status.HTTP_400_BAD_REQUEST, typed.text
    assert typed.json()['detail']['code'] == 'UOM_QUANTITY_REQUIRES_WHOLE_NUMBER'
