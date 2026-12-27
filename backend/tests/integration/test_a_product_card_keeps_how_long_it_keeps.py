"""A product card keeps how long its goods last: sealed, opened and frozen.

The three numbers are the product's, not a record's, so they travel on the
item payload and land on the card, the way the threshold and the removal
strategy do (ADR-015). Each is optional; a cleared one is no number, and a
shared catalogue card is not one organization's to change.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog
from app.models.product_template import ProductTemplate

pytestmark = pytest.mark.integration

ITEM_URL = '/api/v1/items'
DAYS = ('shelf_life_days', 'opened_shelf_life_days', 'frozen_shelf_life_days')


def _create_item(client, auth_headers, storage_id, name: str, **extra) -> dict:
    response = client.post(
        ITEM_URL,
        headers=auth_headers,
        json={'name': name, 'location_id': str(storage_id), **extra},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _card_days(db: Session, template_id: Any) -> tuple[int | None, ...]:
    db.expire_all()
    card = db.get(ProductTemplate, template_id)
    assert card is not None
    return tuple(getattr(card, field) for field in DAYS)


def test_a_new_record_writes_the_days_on_its_card_and_reads_them_back(
    client, auth_headers, db_session: Session, test_storage_location
) -> None:
    item = _create_item(
        client,
        auth_headers,
        test_storage_location.id,
        'Yoghurt',
        shelf_life_days=21,
        opened_shelf_life_days=4,
        frozen_shelf_life_days=60,
    )

    assert _card_days(db_session, item['template_id']) == (21, 4, 60)
    assert [item['template'][field] for field in DAYS] == [21, 4, 60]
    product = client.get(
        f'{ITEM_URL}/product-templates/{item["template_id"]}', headers=auth_headers
    )
    assert product.status_code == 200, product.text
    assert [product.json()[field] for field in DAYS] == [21, 4, 60]


def test_a_scan_names_the_days_a_new_pack_is_dated_by(
    client, auth_headers, test_storage_location
) -> None:
    barcode = f'76{uuid.uuid4().int % 10**11:011d}'
    _create_item(
        client,
        auth_headers,
        test_storage_location.id,
        'Butter',
        barcode=barcode,
        shelf_life_days=30,
    )

    scan = client.get(f'/api/v1/labels/scan/{barcode}', headers=auth_headers)

    assert scan.status_code == 200, scan.text
    assert scan.json()['stock_summary']['template']['shelf_life_days'] == 30


def test_the_lookup_a_form_asks_names_the_sealed_days(
    client, auth_headers, test_storage_location
) -> None:
    _create_item(
        client,
        auth_headers,
        test_storage_location.id,
        'Kefir',
        shelf_life_days=12,
        frozen_shelf_life_days=40,
    )

    found = client.get(
        f'{ITEM_URL}/product-templates/lookup',
        params={'name': 'Kefir'},
        headers=auth_headers,
    )

    assert found.status_code == 200, found.text
    assert found.json()['shelf_life_days'] == 12
    assert found.json()['frozen_shelf_life_days'] == 40


def test_an_edit_changes_and_clears_a_number_and_the_journal_says_so(
    client, auth_headers, db_session: Session, test_storage_location
) -> None:
    item = _create_item(
        client,
        auth_headers,
        test_storage_location.id,
        'Cream',
        shelf_life_days=14,
        frozen_shelf_life_days=90,
    )

    response = client.put(
        f'{ITEM_URL}/{item["id"]}',
        headers=auth_headers,
        json={'opened_shelf_life_days': 3, 'frozen_shelf_life_days': None},
    )

    assert response.status_code == 200, response.text
    assert _card_days(db_session, item['template_id']) == (14, 3, None)
    entry = db_session.scalars(
        select(AuditLog)
        .where(AuditLog.target_id == item['id'], AuditLog.action == 'UPDATE')
        .order_by(AuditLog.created_at.desc())
    ).first()
    assert entry is not None
    assert entry.snapshot['before']['opened_shelf_life_days'] is None
    assert entry.snapshot['after']['opened_shelf_life_days'] == 3
    assert entry.snapshot['before']['frozen_shelf_life_days'] == 90
    assert entry.snapshot['after']['frozen_shelf_life_days'] is None


def test_a_record_that_names_no_number_leaves_the_card_as_it_is(
    client, auth_headers, db_session: Session, test_storage_location
) -> None:
    first = _create_item(
        client, auth_headers, test_storage_location.id, 'Butter', shelf_life_days=30
    )
    second = _create_item(client, auth_headers, test_storage_location.id, 'Butter')

    assert second['template_id'] == first['template_id']
    assert _card_days(db_session, first['template_id']) == (30, None, None)


@pytest.mark.parametrize('days', [0, -1, 36501])
def test_a_number_outside_a_day_and_a_hundred_years_is_refused(
    client, auth_headers, test_storage_location, days: int
) -> None:
    response = client.post(
        ITEM_URL,
        headers=auth_headers,
        json={
            'name': 'Kefir',
            'location_id': str(test_storage_location.id),
            'shelf_life_days': days,
        },
    )

    assert response.status_code == 422, response.text


def test_the_catalogue_door_creates_a_card_with_its_days(
    client, auth_headers, db_session: Session
) -> None:
    response = client.post(
        f'{ITEM_URL}/product-templates',
        headers=auth_headers,
        json={'name': 'Broth', 'shelf_life_days': 5, 'frozen_shelf_life_days': 180},
    )

    assert response.status_code == 201, response.text
    assert _card_days(db_session, response.json()['id']) == (5, None, 180)


def test_a_shared_cards_days_are_refused_rather_than_dropped(
    client, auth_headers, db_session: Session, test_storage_location
) -> None:
    shared = ProductTemplate(organization_id=None, name='Shared broth')
    db_session.add(shared)
    db_session.commit()
    item = _create_item(
        client,
        auth_headers,
        test_storage_location.id,
        'Shared broth',
        template_id=str(shared.id),
    )

    refused = client.put(
        f'{ITEM_URL}/{item["id"]}',
        headers=auth_headers,
        json={'shelf_life_days': 7},
    )
    unchanged = client.put(
        f'{ITEM_URL}/{item["id"]}',
        headers=auth_headers,
        json={'shelf_life_days': None, 'name': 'Shared broth, top shelf'},
    )

    assert refused.status_code == 400, refused.text
    assert unchanged.status_code == 200, unchanged.text
    assert _card_days(db_session, shared.id) == (None, None, None)
