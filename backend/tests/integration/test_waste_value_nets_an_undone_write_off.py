"""A write-off an Undo reversed is not part of what was thrown away.

A record with a two-piece write-off and a one-piece write-off whose
correction put the piece back holds two pieces' worth of waste. The value
reported for it must be the two pieces the ledger still counts, not all
three outgoing layers: the correction's receipt carries the record and the
reason it gave back, so the outflow value can net it.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.item_history import DISPOSAL_ACTIONS
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.warehouse.models import Document, DocumentLine
from app.schemas.item import ItemCreate
from app.services.analytics._outflow_value import (
    outflow_cost_by_item_async,
    wasted_value_by_item_async,
)
from app.services.items import create_item
from app.services.valuation_service import ValuationService

pytestmark = pytest.mark.integration


async def _scrap_line_async(
    db: AsyncSession,
    organization_id,
    item_id,
    template_id,
    quantity: Decimal,
    line_number: int,
    created_by,
) -> DocumentLine:
    """A completed write-off line, which a cost layer names as its source."""
    document = Document(
        organization_id=organization_id,
        type='SCRAP',
        number=f'SCR-{uuid4().hex[:6]}',
        created_by=created_by,
    )
    db.add(document)
    await db.flush()
    line = DocumentLine(
        document_id=document.id,
        item_id=item_id,
        product_template_id=template_id,
        name='Jogurt QA',
        quantity=quantity,
        expected_quantity=quantity,
        done_quantity=quantity,
        line_number=line_number,
    )
    db.add(line)
    await db.flush()
    return line


@pytest.mark.asyncio
async def test_the_value_of_an_undone_write_off_is_taken_back_out(
    real_async_db_session: AsyncSession,
    async_test_user: User,
    async_test_storage_location: StorageLocation,
    frozen_clock,
) -> None:
    db = real_async_db_session
    organization_id = async_test_user.organization_id
    item = await create_item(
        db,
        ItemCreate(
            name='Jogurt QA',
            location_id=async_test_storage_location.id,
            quantity=Decimal('3'),
            purchase_price=Decimal('4.00'),
        ),
        async_test_user,
    )
    assert item.template_id is not None

    two_piece = await _scrap_line_async(
        db,
        organization_id,
        item.id,
        item.template_id,
        Decimal('2'),
        1,
        async_test_user.id,
    )
    one_piece = await _scrap_line_async(
        db,
        organization_id,
        item.id,
        item.template_id,
        Decimal('1'),
        2,
        async_test_user.id,
    )
    for line, quantity in ((two_piece, Decimal('2')), (one_piece, Decimal('1'))):
        await ValuationService.post_delivery_by_id_async(
            db,
            organization_id,
            item.template_id,
            quantity,
            document_line_id=line.id,
            reason='DISPOSED',
            item_id=item.id,
        )

    # The write-offs are stamped here; the correction that gives the piece
    # back is stamped a minute later, so a window between the two holds the
    # receipt but not the outflow it reverses.
    write_off_moment = datetime.now(UTC)
    frozen_clock.shift(timedelta(minutes=1))

    # The Undo writes a correction that gives the piece back, at what the
    # write-off took off the books.
    await ValuationService.record_receipt_by_id_async(
        db,
        organization_id,
        item.template_id,
        Decimal('1'),
        None,
        reverses_line_id=one_piece.id,
        internal=True,
    )

    date_from = write_off_moment - timedelta(minutes=5)
    costs = await outflow_cost_by_item_async(
        db, organization_id, date_from, DISPOSAL_ACTIONS
    )
    assert costs[item.id] == (Decimal('8.00'), True)
    # The Analytics card reads this one through the forecast.
    waste = await wasted_value_by_item_async(db, organization_id, date_from)
    assert waste[item.id] == Decimal('8.00')

    # A window holding the correction but not the write-off it reverses has
    # no negative waste to report.
    put_back = await outflow_cost_by_item_async(
        db,
        organization_id,
        write_off_moment + timedelta(seconds=30),
        DISPOSAL_ACTIONS,
    )
    assert put_back == {}
