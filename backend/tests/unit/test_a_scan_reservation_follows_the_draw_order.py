"""A scan sheet's hold sits where the draw leaves it.

The reservation rows name a (shelf, batch, owner) group, not a record, so
the sheet splits a group's hold across its records from the last one a draw
would take. A draw takes an opened pack first under either strategy, so the
hold belongs on the sealed record beside it, never on the opened one.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest

from app.models.item import Item
from app.services._stock_quant_query import reserved_per_record

pytestmark = pytest.mark.usefixtures('frozen_clock')

_LOCATION = uuid.uuid4()


def _record(
    *,
    quantity: str,
    expiry_date: date,
    created_at: datetime,
    opened: bool,
) -> Item:
    return Item(
        id=uuid.uuid4(),
        storage_location_id=_LOCATION,
        quantity=Decimal(quantity),
        expiry_date=expiry_date,
        created_at=created_at,
        meta_data={'opened': {'at': '2026-01-15T10:00:00+00:00'}} if opened else None,
    )


@pytest.mark.parametrize('strategy', ['FEFO', 'FIFO'])
def test_the_hold_sits_on_the_sealed_record_a_draw_takes_last(
    strategy: str,
) -> None:
    today = date.today()
    opened = _record(
        quantity='1',
        expiry_date=today + timedelta(days=120),
        created_at=datetime(2026, 2, 1, tzinfo=UTC),
        opened=True,
    )
    sealed = _record(
        quantity='2',
        expiry_date=today + timedelta(days=30),
        created_at=datetime(2026, 1, 1, tzinfo=UTC),
        opened=False,
    )
    held = {(_LOCATION, None, None, None): Decimal('2')}

    reserved = reserved_per_record([sealed, opened], held, lambda _item: strategy)

    assert reserved[opened.id] == Decimal('0')
    assert reserved[sealed.id] == Decimal('2')


def test_records_of_one_dated_batch_are_ranked_by_the_batch_like_the_draw() -> None:
    """The draw ranks a record by its batch's date, so records of one batch
    tie on it and the older receipt leaves first; their own dates, which a
    batch does not share, must not reorder them in the split."""
    lot_id = uuid.uuid4()
    batch_day = date.today() + timedelta(days=40)
    older = _record(
        quantity='3',
        expiry_date=date.today() + timedelta(days=90),
        created_at=datetime(2026, 1, 1, tzinfo=UTC),
        opened=False,
    )
    newer = _record(
        quantity='3',
        expiry_date=date.today() + timedelta(days=20),
        created_at=datetime(2026, 2, 1, tzinfo=UTC),
        opened=False,
    )
    older.lot_id = newer.lot_id = lot_id
    held = {(_LOCATION, None, lot_id, None): Decimal('3')}

    reserved = reserved_per_record(
        [older, newer],
        held,
        lambda _item: 'FEFO',
        {lot_id: batch_day},
    )

    assert reserved[older.id] == Decimal('0')
    assert reserved[newer.id] == Decimal('3')
