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
