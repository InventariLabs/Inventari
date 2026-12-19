"""A write-off takes the batch of the record the line names.

An expired batch is left out of the ordinary draw, so a write-off that named
one record but drew in the removal order took a newer, good batch off the
shelf instead and reported success. The line names a record; its batch is the
one the write-off takes.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _today() -> date:
    return datetime.now(UTC).date()


def _receive(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    template: ProductTemplate,
    partner: Partner,
    *,
    batch: str | None,
    expiry: date,
    quantity: int,
) -> None:
    line: dict[str, Any] = {
        'product_template_id': str(template.id),
        'expected_quantity': quantity,
        'expiry_date': expiry.isoformat(),
    }
    if batch is not None:
        line['batch_number'] = batch
    created = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(shelf.id),
            'lines': [line],
        },
    )
    confirm_document(client, headers, created['id'])
    complete_document(client, headers, created['id'])


def _quantity(db: Session, record_id: Any) -> Decimal:
    item = db.get(Item, record_id)
    assert item is not None
    return item.quantity or Decimal('0')


def _record(db: Session, template: ProductTemplate, batch: str) -> Item:
    db.expire_all()
    return db.scalars(
        select(Item)
        .join(Item.lot)
        .where(
            Item.template_id == template.id,
            Item.lot.has(name=batch),
        )
    ).one()


def _write_off(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    record: Item,
    *,
    quantity: int,
    reason: str = 'EXPIRED',
    batch: str | None = None,
) -> dict[str, Any]:
    line: dict[str, Any] = {
        'item_id': str(record.id),
        'expected_quantity': quantity,
    }
    if batch is not None:
        line['batch_number'] = batch
    created = create_document(
        client,
        headers,
        {
            'type': 'SCRAP',
            'reason_code': reason,
            'source_location_id': str(shelf.id),
            'lines': [line],
        },
    )
    confirm_document(client, headers, created['id'])
    return complete_document(client, headers, created['id'])


def _two_batches(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    partner: Partner,
    template: ProductTemplate,
    db_session: Session,
) -> tuple[Item, Item]:
    template.removal_strategy = 'FEFO'
    db_session.commit()
    _receive(
        client,
        headers,
        shelf,
        template,
        partner,
        batch='V-OLD',
        expiry=_today() - timedelta(days=9),
        quantity=5,
    )
    _receive(
        client,
        headers,
        shelf,
        template,
        partner,
        batch='V-NEW',
        expiry=_today() + timedelta(days=102),
        quantity=10,
    )
    return (
        _record(db_session, template, 'V-OLD'),
        _record(db_session, template, 'V-NEW'),
    )


def test_writing_off_an_expired_batch_takes_that_batch(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
) -> None:
    old, new = _two_batches(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_partner,
        doc_template,
        db_session,
    )
    old_id, new_id = old.id, new.id

    _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        old,
        quantity=3,
    )

    db_session.expire_all()
    assert _quantity(db_session, old_id) == Decimal('2')
    assert _quantity(db_session, new_id) == Decimal('10')


def test_writing_off_the_good_batch_takes_that_batch_not_the_expired_one(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
) -> None:
    old, new = _two_batches(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_partner,
        doc_template,
        db_session,
    )
    old_id, new_id = old.id, new.id

    _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        new,
        quantity=3,
        reason='DAMAGED',
    )

    db_session.expire_all()
    assert _quantity(db_session, old_id) == Decimal('5')
    assert _quantity(db_session, new_id) == Decimal('7')


def test_a_write_off_when_only_the_expired_batch_is_left_is_not_refused(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
) -> None:
    doc_template.removal_strategy = 'FEFO'
    db_session.commit()
    _receive(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_template,
        doc_partner,
        batch='V-ONLY',
        expiry=_today() - timedelta(days=9),
        quantity=6,
    )
    record = _record(db_session, doc_template, 'V-ONLY')
    record_id = record.id

    _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        record,
        quantity=3,
    )

    db_session.expire_all()
    assert _quantity(db_session, record_id) == Decimal('3')


def test_a_product_barcode_scan_writing_off_expired_takes_the_expired_batch(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
) -> None:
    old, new = _two_batches(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_partner,
        doc_template,
        db_session,
    )
    old_id, new_id = old.id, new.id

    # A product barcode scan names the first good record it found rather than
    # a batch the person chose; the write-off still takes the expired batch.
    _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        new,
        quantity=3,
        reason='EXPIRED',
    )

    db_session.expire_all()
    assert _quantity(db_session, old_id) == Decimal('2')
    assert _quantity(db_session, new_id) == Decimal('10')


def test_writing_off_a_named_batch_takes_that_batch_even_when_marked_expired(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
) -> None:
    old, new = _two_batches(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_partner,
        doc_template,
        db_session,
    )
    old_id, new_id = old.id, new.id

    _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        new,
        quantity=3,
        reason='EXPIRED',
        batch='V-NEW',
    )

    db_session.expire_all()
    assert _quantity(db_session, old_id) == Decimal('5')
    assert _quantity(db_session, new_id) == Decimal('7')


def test_writing_off_expired_stock_with_no_batch_still_works(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
) -> None:
    doc_template.removal_strategy = 'FEFO'
    db_session.commit()
    _receive(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_template,
        doc_partner,
        batch=None,
        expiry=_today() - timedelta(days=9),
        quantity=6,
    )
    db_session.expire_all()
    record = db_session.scalars(
        select(Item).where(
            Item.template_id == doc_template.id,
            Item.lot_id.is_(None),
        )
    ).one()
    record_id = record.id

    _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        record,
        quantity=3,
    )

    db_session.expire_all()
    assert _quantity(db_session, record_id) == Decimal('3')
