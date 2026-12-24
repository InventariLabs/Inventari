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
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)
from app.modules.warehouse.tests.integration._records import hold, sow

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
    expiry: date | None,
    quantity: int,
) -> None:
    line: dict[str, Any] = {
        'product_template_id': str(template.id),
        'expected_quantity': quantity,
    }
    if expiry is not None:
        line['expiry_date'] = expiry.isoformat()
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
    scanned: bool = False,
    merged: bool = False,
) -> dict[str, Any]:
    line: dict[str, Any] = {
        'item_id': str(record.id),
        'expected_quantity': quantity,
    }
    if batch is not None:
        line['batch_number'] = batch
    if scanned or merged:
        own: dict[str, Any] = {}
        if scanned:
            own['scanned_product'] = True
        if merged:
            own['merged_stock_row'] = True
        line['meta_data'] = {'warehouse': own}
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

    completed = _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        old,
        quantity=3,
    )

    db_session.expire_all()
    assert _quantity(db_session, old_id) == Decimal('2')
    assert _quantity(db_session, new_id) == Decimal('10')
    line = completed['lines'][0]
    assert line['batch_number'] == 'V-OLD'
    assert line['expiry_date'] == (_today() - timedelta(days=9)).isoformat()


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
        scanned=True,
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


def test_writing_off_a_picked_good_batch_on_purpose_takes_that_batch(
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

    completed = _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        new,
        quantity=3,
        reason='EXPIRED',
    )

    db_session.expire_all()
    assert _quantity(db_session, old_id) == Decimal('5')
    assert _quantity(db_session, new_id) == Decimal('7')
    assert completed['lines'][0]['batch_number'] == 'V-NEW'


def test_writing_off_a_picked_batchless_record_takes_batchless_stock(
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
        batch='V-OLD',
        expiry=_today() - timedelta(days=9),
        quantity=5,
    )
    _receive(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_template,
        doc_partner,
        batch=None,
        expiry=_today() + timedelta(days=102),
        quantity=6,
    )
    db_session.expire_all()
    expired = _record(db_session, doc_template, 'V-OLD')
    batchless = db_session.scalars(
        select(Item).where(
            Item.template_id == doc_template.id,
            Item.lot_id.is_(None),
        )
    ).one()
    expired_id, batchless_id = expired.id, batchless.id

    completed = _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        batchless,
        quantity=3,
        reason='EXPIRED',
    )

    db_session.expire_all()
    assert _quantity(db_session, expired_id) == Decimal('5')
    assert _quantity(db_session, batchless_id) == Decimal('3')
    assert completed['lines'][0]['item_id'] == str(batchless_id)


def test_writing_off_a_picked_batchless_record_takes_it_beside_a_good_batch(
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
        batch='V-GOOD',
        expiry=_today() + timedelta(days=30),
        quantity=10,
    )
    _receive(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_template,
        doc_partner,
        batch=None,
        expiry=_today() + timedelta(days=102),
        quantity=6,
    )
    db_session.expire_all()
    good = _record(db_session, doc_template, 'V-GOOD')
    batchless = db_session.scalars(
        select(Item).where(
            Item.template_id == doc_template.id,
            Item.lot_id.is_(None),
        )
    ).one()
    good_id, batchless_id = good.id, batchless.id

    completed = _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        batchless,
        quantity=3,
        reason='DAMAGED',
    )

    db_session.expire_all()
    assert _quantity(db_session, good_id) == Decimal('10')
    assert _quantity(db_session, batchless_id) == Decimal('3')
    assert completed['lines'][0]['item_id'] == str(batchless_id)


def test_a_scanned_write_off_stamps_the_record_and_batch_it_took(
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

    completed = _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        new,
        quantity=3,
        reason='EXPIRED',
        scanned=True,
    )

    db_session.expire_all()
    assert _quantity(db_session, old_id) == Decimal('2')
    assert _quantity(db_session, new_id) == Decimal('10')
    line = completed['lines'][0]
    assert line['item_id'] == str(old_id)
    assert line['batch_number'] == 'V-OLD'
    assert line['expiry_date'] == (_today() - timedelta(days=9)).isoformat()

    undone = client.post(
        f'/api/v1/warehouse/documents/{completed["id"]}/undo', headers=doc_auth_headers
    )
    assert undone.status_code == 200, undone.text
    db_session.expire_all()
    assert _quantity(db_session, old_id) == Decimal('5')
    assert _quantity(db_session, new_id) == Decimal('10')


def test_a_scanned_write_off_draws_across_its_records(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
) -> None:
    doc_template.removal_strategy = 'FEFO'
    db_session.commit()
    # Both records are good; only their best-before dates tell them apart,
    # and FEFO takes the earlier one first whatever order they were written.
    _receive(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_template,
        doc_partner,
        batch='V-SMALL',
        expiry=_today() + timedelta(days=30),
        quantity=2,
    )
    _receive(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_template,
        doc_partner,
        batch='V-BIG',
        expiry=_today() + timedelta(days=60),
        quantity=10,
    )
    db_session.expire_all()
    small = _record(db_session, doc_template, 'V-SMALL')
    big = _record(db_session, doc_template, 'V-BIG')
    small_id, big_id = small.id, big.id

    completed = _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        small,
        quantity=5,
        reason='DAMAGED',
        scanned=True,
    )

    db_session.expire_all()
    assert _quantity(db_session, small_id) == Decimal('0')
    assert _quantity(db_session, big_id) == Decimal('7')
    assert {
        line['batch_number']: Decimal(str(line['done_quantity']))
        for line in completed['lines']
    } == {'V-SMALL': Decimal('2'), 'V-BIG': Decimal('3')}


def test_a_scanned_expired_write_off_takes_expired_across_batches_first(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
) -> None:
    doc_template.removal_strategy = 'FEFO'
    db_session.commit()
    for batch, expiry, quantity in (
        ('V-OLD-A', _today() - timedelta(days=20), 3),
        ('V-OLD-B', _today() - timedelta(days=10), 4),
        ('V-GOOD', _today() + timedelta(days=102), 10),
    ):
        _receive(
            client,
            doc_auth_headers,
            doc_target_location,
            doc_template,
            doc_partner,
            batch=batch,
            expiry=expiry,
            quantity=quantity,
        )
    db_session.expire_all()
    old_a = _record(db_session, doc_template, 'V-OLD-A')
    old_b = _record(db_session, doc_template, 'V-OLD-B')
    good = _record(db_session, doc_template, 'V-GOOD')
    ids = (old_a.id, old_b.id, good.id)

    completed = _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        good,
        quantity=6,
        reason='EXPIRED',
        scanned=True,
    )

    db_session.expire_all()
    assert tuple(_quantity(db_session, record_id) for record_id in ids) == (
        Decimal('0'),
        Decimal('1'),
        Decimal('10'),
    )
    assert {
        line['batch_number']: Decimal(str(line['done_quantity']))
        for line in completed['lines']
    } == {'V-OLD-A': Decimal('3'), 'V-OLD-B': Decimal('3')}


def test_a_scanned_expired_write_off_takes_expired_then_the_remainder(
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

    completed = _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        new,
        quantity=6,
        reason='EXPIRED',
        scanned=True,
    )

    db_session.expire_all()
    assert _quantity(db_session, old_id) == Decimal('0')
    assert _quantity(db_session, new_id) == Decimal('9')
    assert {
        line['batch_number']: Decimal(str(line['done_quantity']))
        for line in completed['lines']
    } == {'V-OLD': Decimal('5'), 'V-NEW': Decimal('1')}


def _summed_row(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    template: ProductTemplate,
) -> dict[str, Any]:
    response = client.get(
        '/api/v1/warehouse/product-search',
        headers=headers,
        params={
            'q': template.name,
            'location_id': str(shelf.id),
            'merge': 'true',
        },
    )
    assert response.status_code == 200, response.text
    rows: list[dict[str, Any]] = [row for row in response.json() if row.get('merged')]
    assert len(rows) == 1, rows
    return rows[0]


def test_a_summed_undated_row_draws_across_the_undated_stock_it_sums(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
) -> None:
    # A FEFO product refuses a receipt with no expiry date; the undated
    # stock is received first, then the product goes back to drawing by date.
    doc_template.removal_strategy = 'FIFO'
    db_session.commit()
    _receive(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_template,
        doc_partner,
        batch='V-UNDATED',
        expiry=None,
        quantity=10,
    )
    _receive(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_template,
        doc_partner,
        batch=None,
        expiry=None,
        quantity=6,
    )
    _receive(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_template,
        doc_partner,
        batch='V-DATED',
        expiry=_today() + timedelta(days=60),
        quantity=10,
    )
    db_session.expire_all()
    undated = _record(db_session, doc_template, 'V-UNDATED')
    batchless = db_session.scalars(
        select(Item).where(
            Item.template_id == doc_template.id,
            Item.lot_id.is_(None),
        )
    ).one()
    dated = _record(db_session, doc_template, 'V-DATED')
    undated_id, batchless_id, dated_id = undated.id, batchless.id, dated.id
    doc_template.removal_strategy = 'FEFO'
    db_session.commit()

    row = _summed_row(client, doc_auth_headers, doc_target_location, doc_template)
    assert Decimal(str(row['available_quantity'])) == Decimal('16')
    seed = db_session.get(Item, UUID(row['item_id']))
    assert seed is not None

    completed = _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        seed,
        quantity=12,
        reason='DAMAGED',
        merged=True,
    )

    db_session.expire_all()
    assert _quantity(db_session, undated_id) + _quantity(
        db_session, batchless_id
    ) == Decimal('4')
    assert _quantity(db_session, undated_id) < Decimal('10')
    assert _quantity(db_session, batchless_id) < Decimal('6')
    assert _quantity(db_session, dated_id) == Decimal('10')
    assert sum(
        (Decimal(str(line['done_quantity'])) for line in completed['lines']),
        Decimal('0'),
    ) == Decimal('12')


def test_a_summed_row_states_all_the_undated_stock_a_write_off_takes(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_org: Organization,
    doc_template: ProductTemplate,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
) -> None:
    """A hold on dated stock shrinks what the row offers, not what it draws."""
    lot = StockLot(
        organization_id=doc_org.id,
        product_template_id=doc_template.id,
        name='V-DATED',
        expiry_date=_today() + timedelta(days=60),
    )
    db_session.add(lot)
    db_session.flush()
    shelf = doc_target_location.id
    dated = sow(
        db_session,
        async_engine_fixture,
        doc_org,
        doc_template,
        shelf,
        10,
        lot_id=lot.id,
        expiry_date=lot.expiry_date,
        backdate_days=1,
    )
    loose = sow(db_session, async_engine_fixture, doc_org, doc_template, shelf, 16)
    dated_id, loose_id = dated.id, loose.id
    hold(db_session, async_engine_fixture, doc_template, shelf, '8')

    row = _summed_row(client, doc_auth_headers, doc_target_location, doc_template)

    assert Decimal(str(row['available_quantity'])) == Decimal('8')
    assert Decimal(str(row['undated_quantity'])) == Decimal('16')
    seed = db_session.get(Item, loose_id)
    assert seed is not None
    _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        seed,
        quantity=12,
        reason='DAMAGED',
        merged=True,
    )
    db_session.expire_all()
    assert _quantity(db_session, loose_id) == Decimal('4')
    assert _quantity(db_session, dated_id) == Decimal('10')


def test_a_summed_undated_row_marked_expired_still_skips_dated_stock(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
) -> None:
    doc_template.removal_strategy = 'FIFO'
    db_session.commit()
    for batch, expiry, quantity in (
        ('V-UNDATED-A', None, 10),
        ('V-UNDATED-B', None, 6),
        ('V-EXPIRED', _today() - timedelta(days=10), 5),
        ('V-GOOD', _today() + timedelta(days=60), 10),
    ):
        _receive(
            client,
            doc_auth_headers,
            doc_target_location,
            doc_template,
            doc_partner,
            batch=batch,
            expiry=expiry,
            quantity=quantity,
        )
    db_session.expire_all()
    first = _record(db_session, doc_template, 'V-UNDATED-A')
    second = _record(db_session, doc_template, 'V-UNDATED-B')
    expired = _record(db_session, doc_template, 'V-EXPIRED')
    good = _record(db_session, doc_template, 'V-GOOD')
    first_id, second_id, expired_id, good_id = (
        first.id,
        second.id,
        expired.id,
        good.id,
    )
    doc_template.removal_strategy = 'FEFO'
    db_session.commit()

    row = _summed_row(client, doc_auth_headers, doc_target_location, doc_template)
    assert Decimal(str(row['available_quantity'])) == Decimal('16')
    seed = db_session.get(Item, UUID(row['item_id']))
    assert seed is not None

    _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        seed,
        quantity=12,
        reason='EXPIRED',
        merged=True,
    )

    db_session.expire_all()
    assert _quantity(db_session, first_id) < Decimal('10')
    assert _quantity(db_session, second_id) < Decimal('6')
    assert _quantity(db_session, first_id) + _quantity(
        db_session, second_id
    ) == Decimal('4')
    assert _quantity(db_session, expired_id) == Decimal('5')
    assert _quantity(db_session, good_id) == Decimal('10')


def test_a_chosen_undated_batch_still_takes_only_that_batch(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
) -> None:
    doc_template.removal_strategy = 'FIFO'
    db_session.commit()
    _receive(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_template,
        doc_partner,
        batch='V-ONE',
        expiry=None,
        quantity=10,
    )
    _receive(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_template,
        doc_partner,
        batch='V-TWO',
        expiry=None,
        quantity=6,
    )
    db_session.expire_all()
    one = _record(db_session, doc_template, 'V-ONE')
    two = _record(db_session, doc_template, 'V-TWO')
    one_id, two_id = one.id, two.id
    doc_template.removal_strategy = 'FEFO'
    db_session.commit()

    _write_off(
        client,
        doc_auth_headers,
        doc_target_location,
        two,
        quantity=3,
        reason='DAMAGED',
    )

    db_session.expire_all()
    assert _quantity(db_session, one_id) == Decimal('10')
    assert _quantity(db_session, two_id) == Decimal('3')
