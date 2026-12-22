"""Two documents that ask for the last of a product are not both promised it.

Five of a product stand on the shelf; two dispatches of five each are drafted
and confirmed at the same moment, each on a connection of its own. Confirming
reserves the stock, and the reservation reads what is free before it writes
what it takes. Without the lock on the product's stock both read five free
and both write: ten promised against five on the shelf, one of them sold
twice.

Each draft already carries a number of the register, as one rejected back to a
draft does. A draft with a temporary identifier draws its number at
confirmation from a counter that one confirmation holds until it commits, so
the second would queue there and never reach the stock.

Both confirmations are held at the reservation until the other has got there
too (or for two seconds), so the two read side by side whatever the scheduler
does. The stock lock then decides: one confirmation goes through, the other
waits for it and is refused for want of stock. What is asserted is the shelf
and the documents afterwards: one confirmed, one still a draft, five
reserved, nothing above what the shelf holds, and no error but the refusal.

Two sessions are the whole condition for the collision; more of them only
queue behind the lock. ``test_many_hands_at_once_leave_the_stock_whole`` puts
fifty on it as a stress test, on request.
"""

from __future__ import annotations

import asyncio
import contextlib
import contextvars
import uuid
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.core.testing import ModuleTestHelper, ShelfRow
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_reservation import StockReservation
from app.models.storage_location import StorageLocation
from app.modules.warehouse import _document_workflow_crud as crud
from app.modules.warehouse import _document_workflow_transitions as transitions
from app.modules.warehouse.document_profile_service import get_or_create_profile
from app.modules.warehouse.models import Document, DocumentLine, DocumentStatus
from tests.integration._shelf import put_on_shelf

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

#: Which of the two confirmations the running task is.
_WHO: contextvars.ContextVar[str] = contextvars.ContextVar('who')

#: The last of the product: what stands on the shelf, and what each document asks.
_LAST = Decimal('5')


def _async_test_url() -> str:
    return settings.DATABASE_URL.replace('postgresql://', 'postgresql+asyncpg://', 1)


class _Shelf:
    """One shelf holding five of one product, a record of it."""

    org_id: uuid.UUID
    user_id: uuid.UUID
    shelf_id: uuid.UUID
    template_id: uuid.UUID
    record_id: uuid.UUID


async def _shelf_with_the_last_five(db: AsyncSession) -> _Shelf:
    shelf = _Shelf()
    org = Organization(
        name=f'Last five {uuid.uuid4().hex[:6]}',
        enabled_modules=['core', 'items', 'locations', 'warehouse'],
    )
    db.add(org)
    await db.flush()
    user = await ModuleTestHelper.create_user_async(
        db, org, email=f'last_{uuid.uuid4().hex[:8]}@test.com', role='admin'
    )
    location = StorageLocation(
        organization_id=org.id, created_by=user.id, name='Dry store'
    )
    db.add(location)
    await db.flush()
    template = ProductTemplate(
        organization_id=org.id, name='Rice', sku=f'Rice-{uuid.uuid4().hex[:8]}'
    )
    db.add(template)
    await db.flush()
    record = await put_on_shelf(
        db, user, template, location.id, _LAST, purchase_price=Decimal('2')
    )
    # The doors read the profile; made here so the concurrent tasks below
    # do not race on creating it instead.
    await get_or_create_profile(db, org.id)
    await db.commit()
    shelf.org_id = org.id
    shelf.user_id = user.id
    shelf.shelf_id = location.id
    shelf.template_id = template.id
    shelf.record_id = record.id
    return shelf


async def _draft_dispatch_of_the_last_five(
    db: AsyncSession, shelf: _Shelf, number: str
) -> uuid.UUID:
    doc = Document(
        organization_id=shelf.org_id,
        type='OUT',
        number=number,
        status=DocumentStatus.DRAFT.value,
        source_location_id=shelf.shelf_id,
        created_by=shelf.user_id,
    )
    db.add(doc)
    await db.flush()
    db.add(
        DocumentLine(
            document_id=doc.id,
            line_number=1,
            name='Rice',
            product_template_id=shelf.template_id,
            item_id=shelf.record_id,
            quantity=_LAST,
            expected_quantity=_LAST,
            done_quantity=Decimal('0'),
        )
    )
    await db.commit()
    return doc.id


async def _run_two(first: Any, second: Any) -> tuple[Any, ...]:
    """Run two doors at once, each on a connection of its own."""
    engine = create_async_engine(_async_test_url(), echo=False, poolclass=NullPool)
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def on_its_own_connection(work: Any) -> Any:
        async with factory() as session:
            outcome = await work(session)
            # What the request-scoped session does when the door returns.
            await session.commit()
            return outcome

    try:
        return tuple(
            await asyncio.gather(
                on_its_own_connection(first),
                on_its_own_connection(second),
                return_exceptions=True,
            )
        )
    finally:
        await engine.dispose()


async def _status(db: AsyncSession, doc_id: uuid.UUID) -> str:
    status = await db.scalar(
        select(Document.status)
        .where(Document.id == doc_id)
        .execution_options(populate_existing=True)
    )
    assert status is not None
    return status


async def test_two_documents_cannot_both_be_promised_the_last_five(
    real_async_db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = real_async_db_session
    shelf = await _shelf_with_the_last_five(db)
    doc_ids = [
        await _draft_dispatch_of_the_last_five(db, shelf, 'OUT/T/0001'),
        await _draft_dispatch_of_the_last_five(db, shelf, 'OUT/T/0002'),
    ]

    arrived = {'first': asyncio.Event(), 'second': asyncio.Event()}
    real_reserve = transitions._reserve_quants_for_doc

    async def meet_at_the_reservation(db: AsyncSession, doc: Document) -> None:
        me = _WHO.get(None)
        if me is not None and not arrived[me].is_set():
            arrived[me].set()
            other = 'second' if me == 'first' else 'first'
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(arrived[other].wait(), timeout=2)
        await real_reserve(db, doc)

    monkeypatch.setattr(transitions, '_reserve_quants_for_doc', meet_at_the_reservation)

    async def confirm(session: AsyncSession, name: str, doc_id: uuid.UUID) -> Any:
        _WHO.set(name)
        return await transitions.confirm_document(
            session, shelf.org_id, doc_id, shelf.user_id
        )

    async def first(session: AsyncSession) -> Any:
        return await confirm(session, 'first', doc_ids[0])

    async def second(session: AsyncSession) -> Any:
        return await confirm(session, 'second', doc_ids[1])

    outcomes = await _run_two(first, second)

    errors = [o for o in outcomes if isinstance(o, BaseException)]
    assert len(errors) == 1, (
        f'{len(errors)} of the two confirmations were refused; exactly one '
        f'must be: {outcomes}'
    )
    assert isinstance(errors[0], crud.StockShortageError), (
        f'the refusal is the want of stock, not {errors[0]!r}: a deadlock or '
        'a database abort means the doors met in the wrong order'
    )
    assert errors[0].key == 'document_insufficient_stock', errors[0].key

    statuses = sorted([await _status(db, doc_id) for doc_id in doc_ids])
    assert statuses == [DocumentStatus.CONFIRMED.value, DocumentStatus.DRAFT.value], (
        f'statuses after the two confirmations: {statuses}'
    )

    group = await db.scalar(
        select(ShelfRow).where(ShelfRow.product_template_id == shelf.template_id)
    )
    assert group is not None, 'the records of the shelf are gone'
    assert group.reserved_quantity == _LAST, (
        f'{group.reserved_quantity} reserved against {_LAST} on the shelf'
    )
    reservations = await db.scalar(
        select(func.count())
        .select_from(StockReservation)
        .where(StockReservation.document_id.in_(doc_ids))
    )
    assert reservations == 1, f'{reservations} reservations for one promise'
