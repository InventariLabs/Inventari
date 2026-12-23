"""Pieces confirmed by hand stay told apart from the pieces that were scanned.

A picker may confirm a line without scanning each piece: the fill-up button, or
a number typed into the shortfall dialog. The pick line and the document line
keep how many of the pieces were never scanned, so neither reads as if every
one had been. A short line also answers what happens to the rest of it.
"""

import uuid
from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.models import DocumentLine
from app.modules.warehouse.tests.integration._documents import (
    confirm_document,
    create_document,
)
from app.modules.warehouse.tests.integration._records import sow as _sow

pytestmark = pytest.mark.integration

_DOCS = '/api/v1/warehouse/documents'


@pytest.fixture
def started(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_source_location: StorageLocation,
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_item: Item,
    doc_template: ProductTemplate,
    doc_org: Organization,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
) -> dict[str, str]:
    """A confirmed dispatch of two lines of 5 with a picking session open.

    The second line stays pending, so the session is still open after the
    first one is confirmed.
    """
    _sow(
        db_session,
        async_engine_fixture,
        doc_org,
        doc_template,
        doc_source_location.id,
        '20',
    )
    created = create_document(
        client,
        doc_auth_headers,
        {
            'type': 'OUT',
            'partner_id': str(doc_partner.id),
            'source_location_id': str(doc_source_location.id),
            'target_location_id': str(doc_target_location.id),
            'lines': [
                {
                    'item_id': str(doc_item.id),
                    'product_template_id': str(doc_item.template_id or doc_template.id),
                    'expected_quantity': 5,
                }
            ]
            * 2,
        },
    )
    doc_id = cast(str, created['id'])
    confirm_document(client, doc_auth_headers, doc_id)
    session = client.post(f'{_DOCS}/{doc_id}/picking/start', headers=doc_auth_headers)
    assert session.status_code == status.HTTP_201_CREATED, session.text
    return {
        'doc_id': doc_id,
        'session': f'{_DOCS}/{doc_id}/picking/{session.json()["id"]}',
        'line_id': session.json()['lines'][0]['id'],
        'barcode': cast(str, doc_template.barcode),
    }


def _scan(
    client: TestClient,
    headers: dict[str, str],
    started: dict[str, str],
    quantity: int,
) -> None:
    resp = client.post(
        f'{started["session"]}/scan',
        headers=headers,
        json={'barcode': started['barcode'], 'quantity': quantity},
    )
    assert resp.status_code == status.HTTP_200_OK, resp.text


def _confirm(
    client: TestClient,
    headers: dict[str, str],
    started: dict[str, str],
    quantity: int,
    **body: Any,
) -> dict[str, Any]:
    resp = client.post(
        f'{started["session"]}/short-pick',
        headers=headers,
        json={'line_id': started['line_id'], 'picked_quantity': quantity, **body},
    )
    assert resp.status_code == status.HTTP_200_OK, resp.text
    return cast(dict[str, Any], resp.json())


def _session_line(
    client: TestClient, headers: dict[str, str], started: dict[str, str]
) -> dict[str, Any]:
    resp = client.get(started['session'], headers=headers)
    assert resp.status_code == status.HTTP_200_OK, resp.text
    [line] = [ln for ln in resp.json()['lines'] if ln['id'] == started['line_id']]
    return cast(dict[str, Any], line)


def _document_lines(
    client: TestClient, headers: dict[str, str], started: dict[str, str]
) -> list[dict[str, Any]]:
    resp = client.get(f'{_DOCS}/{started["doc_id"]}', headers=headers)
    assert resp.status_code == status.HTTP_200_OK, resp.text
    return cast(list[dict[str, Any]], resp.json()['lines'])


def _unscanned(db: Session, doc_id: str) -> Decimal:
    db.expire_all()
    return db.scalars(
        select(DocumentLine.unscanned_quantity).where(
            DocumentLine.document_id == uuid.UUID(doc_id),
            DocumentLine.line_number == 1,
        )
    ).one()


def test_filling_up_a_part_scanned_line_keeps_the_count_nobody_scanned(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    started: dict[str, str],
    db_session: Session,
) -> None:
    _scan(client, doc_auth_headers, started, 2)

    answer = _confirm(client, doc_auth_headers, started, 5)

    assert answer['unscanned_quantity'] == 3
    assert answer['remainder'] is None
    assert _session_line(client, doc_auth_headers, started)['unscanned_quantity'] == 3
    assert _unscanned(db_session, started['doc_id']) == Decimal('3')
    first, second = _document_lines(client, doc_auth_headers, started)
    assert Decimal(first['unscanned_quantity']) == 3
    assert Decimal(second['unscanned_quantity']) == 0


def test_the_mark_stays_on_the_completed_document(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    started: dict[str, str],
    db_session: Session,
) -> None:
    _scan(client, doc_auth_headers, started, 2)
    _confirm(client, doc_auth_headers, started, 5)
    _scan(client, doc_auth_headers, started, 5)

    completed = client.patch(
        f'{_DOCS}/{started["doc_id"]}/complete', headers=doc_auth_headers
    )

    assert completed.status_code == status.HTTP_200_OK, completed.text
    assert _unscanned(db_session, started['doc_id']) == Decimal('3')


def test_a_line_scanned_in_full_carries_no_mark(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    started: dict[str, str],
    db_session: Session,
) -> None:
    _scan(client, doc_auth_headers, started, 5)

    assert _session_line(client, doc_auth_headers, started)['unscanned_quantity'] == 0
    assert _unscanned(db_session, started['doc_id']) == 0


@pytest.mark.parametrize(
    ('code', 'remainder'),
    [('SHORTAGE', 'backorder'), ('DAMAGE', 'backorder'), ('OTHER', 'closed')],
)
def test_a_short_line_says_why_and_what_happens_to_the_rest(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    started: dict[str, str],
    code: str,
    remainder: str,
) -> None:
    _scan(client, doc_auth_headers, started, 1)

    answer = _confirm(
        client,
        doc_auth_headers,
        started,
        3,
        discrepancy_code=code,
        discrepancy_reason='Counted by hand',
    )

    line = _session_line(client, doc_auth_headers, started)
    for said in (answer, line):
        assert said['discrepancy_code'] == code
        assert said['discrepancy_reason'] == 'Counted by hand'
        assert said['remainder'] == remainder
        assert said['unscanned_quantity'] == 2


def test_undoing_a_line_takes_the_mark_with_it(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    started: dict[str, str],
    db_session: Session,
) -> None:
    _confirm(client, doc_auth_headers, started, 5)

    undone = client.post(
        f'{started["session"]}/undo',
        headers=doc_auth_headers,
        params={'line_id': started['line_id']},
    )

    assert undone.status_code == status.HTTP_200_OK, undone.text
    assert _session_line(client, doc_auth_headers, started)['unscanned_quantity'] == 0
    assert _unscanned(db_session, started['doc_id']) == 0


def test_cancelling_the_session_takes_the_mark_with_it(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    started: dict[str, str],
    db_session: Session,
) -> None:
    _confirm(client, doc_auth_headers, started, 3, discrepancy_code='SHORTAGE')

    cancelled = client.post(f'{started["session"]}/cancel', headers=doc_auth_headers)

    assert cancelled.status_code < status.HTTP_300_MULTIPLE_CHOICES, cancelled.text
    assert _unscanned(db_session, started['doc_id']) == 0
