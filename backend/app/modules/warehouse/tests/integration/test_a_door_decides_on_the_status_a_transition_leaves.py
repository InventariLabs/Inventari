"""A door that decides on a document's status waits for a transition in flight.

Starting a pick, importing lines into a draft, confirming, undoing or
skipping a line of a session, taking back a skipped line and cancelling a
session each read the document's status and then write. A confirm, a completion or a cancel
holds the document's row while it decides; a door reading that row without
taking it sees the status from before, and writes on a document that is
already something else.

Each test holds the row in a transaction of its own, with the new status
written and not committed — a transition that has decided and not yet
finished — and runs the door against it. The door waits for the row, the
holder commits, and what the door did is read afterwards: a refusal, and the
document and its lines as the transition left them.
"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text, update
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.warehouse._picking_helpers import (
    start_pick_session_async,
    start_pick_session_over_documents_async,
)
from app.modules.warehouse._picking_scan_ops import scan_pick_async
from app.modules.warehouse._picking_session_ops import (
    cancel_pick_session_async,
    confirm_short_pick_async,
    skip_pick_line_async,
    undo_pick_async,
)
from app.modules.warehouse.document_import_service import import_lines_from_text
from app.modules.warehouse.models import (
    Document,
    DocumentLine,
    DocumentStatus,
    WmsPickLine,
    WmsPickSession,
)
from app.modules.warehouse.tests.integration._documents import (
    confirm_document,
    create_document,
)
from app.modules.warehouse.tests.integration._records import sow

pytestmark = pytest.mark.integration

#: Seconds the door gets to reach the held row, or to end without it.
_PARK_TIMEOUT = 15.0

#: What the dispatch asks for, and what a scan in the tests below takes.
_ORDERED = Decimal('12')
_SCANNED = Decimal('5')

Door = Callable[[AsyncSession], Coroutine[Any, Any, Any]]


@dataclass
class _Floor:
    """A shelf of one product and the people and places a document names."""

    client: TestClient
    headers: dict[str, str]
    engine: AsyncEngine
    db: Session
    org_id: uuid.UUID
    user_id: uuid.UUID
    source_id: uuid.UUID
    target_id: uuid.UUID
    partner_id: uuid.UUID
    template_id: uuid.UUID
    record_id: uuid.UUID
    barcode: str


@pytest.fixture
def floor(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_user: User,
    doc_source_location: StorageLocation,
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
) -> _Floor:
    record = sow(
        db_session,
        async_engine_fixture,
        doc_org,
        doc_template,
        doc_source_location.id,
        '20',
    )
    assert doc_template.barcode is not None
    return _Floor(
        client=client,
        headers=doc_auth_headers,
        engine=async_engine_fixture,
        db=db_session,
        org_id=doc_org.id,
        user_id=doc_user.id,
        source_id=doc_source_location.id,
        target_id=doc_target_location.id,
        partner_id=doc_partner.id,
        template_id=doc_template.id,
        record_id=record.id,
        barcode=doc_template.barcode,
    )


def _confirmed_dispatch(floor: _Floor) -> uuid.UUID:
    doc = create_document(
        floor.client,
        floor.headers,
        {
            'type': 'OUT',
            'partner_id': str(floor.partner_id),
            'source_location_id': str(floor.source_id),
            'target_location_id': str(floor.target_id),
            'lines': [
                {
                    'item_id': str(floor.record_id),
                    'product_template_id': str(floor.template_id),
                    'expected_quantity': int(_ORDERED),
                }
            ],
        },
    )
    confirm_document(floor.client, floor.headers, doc['id'])
    return uuid.UUID(doc['id'])


def _picking(floor: _Floor, doc_id: uuid.UUID) -> tuple[uuid.UUID, uuid.UUID]:
    """A pick session over *doc_id*, and its one line."""
    start = floor.client.post(
        f'/api/v1/warehouse/documents/{doc_id}/picking/start', headers=floor.headers
    )
    assert start.status_code == status.HTTP_201_CREATED, start.text
    session_id = uuid.UUID(start.json()['id'])
    floor.db.expire_all()
    line_id = floor.db.scalar(
        select(WmsPickLine.id).where(WmsPickLine.session_id == session_id)
    )
    assert line_id is not None
    return session_id, line_id


async def _committed(engine: AsyncEngine, door: Door) -> None:
    maker = async_sessionmaker(bind=engine, expire_on_commit=False)
    async with maker() as db:
        await door(db)
        await db.commit()


async def _backend_pid(session: AsyncSession) -> int:
    return int(await session.scalar(text('SELECT pg_backend_pid()')))


async def _until_parked_or_done(
    engine: AsyncEngine, door: asyncio.Task[Any], door_pid: int, holder_pid: int
) -> None:
    """Return once the door waits on the holder's lock, or has ended.

    A door that does not take the row ends without waiting: what it wrote
    is then judged after the holder commits, the way the race would end.
    """
    probe_engine = engine.execution_options(isolation_level='AUTOCOMMIT')
    async with probe_engine.connect() as probe:
        deadline = asyncio.get_running_loop().time() + _PARK_TIMEOUT
        while not door.done():
            if await probe.scalar(
                text('SELECT :holder = ANY(pg_blocking_pids(:door))'),
                {'holder': holder_pid, 'door': door_pid},
            ):
                return
            if asyncio.get_running_loop().time() > deadline:
                raise AssertionError('the door neither waited nor ended')
            await asyncio.sleep(0.02)


async def _against_a_status_in_flight(
    engine: AsyncEngine, doc_id: uuid.UUID, new_status: DocumentStatus, door: Door
) -> Any:
    """Run *door* while another transaction holds the document at *new_status*.

    Answers what the door answered: its result, or its refusal.
    """
    maker = async_sessionmaker(bind=engine, expire_on_commit=False)
    async with maker() as holder, maker() as racer:
        await holder.execute(
            update(Document)
            .where(Document.id == doc_id)
            .values(status=new_status.value)
        )
        holder_pid = await _backend_pid(holder)
        racer_pid = await _backend_pid(racer)
        task = asyncio.create_task(door(racer))
        try:
            await _until_parked_or_done(engine, task, racer_pid, holder_pid)
        except BaseException:
            await holder.rollback()
            await asyncio.gather(task, return_exceptions=True)
            raise
        await holder.commit()
        try:
            answer = await task
        except ValueError as refusal:
            await racer.rollback()
            return refusal
        await racer.commit()
        return answer


def _document(floor: _Floor, doc_id: uuid.UUID) -> Document:
    floor.db.expire_all()
    doc = floor.db.get(Document, doc_id)
    assert doc is not None
    return doc


def _done(floor: _Floor, doc_id: uuid.UUID) -> list[Decimal]:
    floor.db.expire_all()
    return list(
        floor.db.scalars(
            select(DocumentLine.done_quantity)
            .where(DocumentLine.document_id == doc_id)
            .order_by(DocumentLine.line_number)
        ).all()
    )


def _sessions_over(floor: _Floor, doc_id: uuid.UUID) -> int:
    floor.db.expire_all()
    return cast(
        int,
        floor.db.scalar(
            select(func.count())
            .select_from(WmsPickSession)
            .where(WmsPickSession.document_id == doc_id)
        ),
    )


def _pick_line(floor: _Floor, line_id: uuid.UUID) -> WmsPickLine:
    floor.db.expire_all()
    line = floor.db.get(WmsPickLine, line_id)
    assert line is not None
    return line


def test_a_pick_started_while_a_cancel_commits_opens_no_session(floor: _Floor) -> None:
    doc_id = _confirmed_dispatch(floor)

    answer = asyncio.run(
        _against_a_status_in_flight(
            floor.engine,
            doc_id,
            DocumentStatus.CANCELLED,
            lambda db: start_pick_session_async(
                db, doc_id, floor.org_id, floor.user_id
            ),
        )
    )

    assert isinstance(answer, ValueError), answer
    assert _document(floor, doc_id).status == DocumentStatus.CANCELLED.value
    assert _sessions_over(floor, doc_id) == 0


def test_a_hold_lifted_at_a_start_does_not_bring_a_cancelled_document_back(
    floor: _Floor,
) -> None:
    """A start lifts the hold of a module switched off — on the status it reads.

    The document waits for a module the organization does not have, so its
    hold has stood down and a start lifts it to CONFIRMED. A cancel in
    flight leaves it CANCELLED, and the lift may not write over that.
    """
    doc_id = _confirmed_dispatch(floor)
    floor.db.execute(
        update(Document)
        .where(Document.id == doc_id)
        .values(status=DocumentStatus.PENDING_APPROVAL.value, held_by='maker')
    )
    floor.db.commit()

    answer = asyncio.run(
        _against_a_status_in_flight(
            floor.engine,
            doc_id,
            DocumentStatus.CANCELLED,
            lambda db: start_pick_session_over_documents_async(
                db, [doc_id], floor.org_id, floor.user_id
            ),
        )
    )

    assert isinstance(answer, ValueError), answer
    assert _document(floor, doc_id).status == DocumentStatus.CANCELLED.value
    assert _sessions_over(floor, doc_id) == 0


def test_lines_pasted_while_the_draft_is_confirmed_are_refused(floor: _Floor) -> None:
    draft = create_document(
        floor.client,
        floor.headers,
        {
            'type': 'IN',
            'partner_id': str(floor.partner_id),
            'target_location_id': str(floor.target_id),
            'lines': [
                {'product_template_id': str(floor.template_id), 'expected_quantity': 2}
            ],
        },
    )
    doc_id = uuid.UUID(draft['id'])

    answer = asyncio.run(
        _against_a_status_in_flight(
            floor.engine,
            doc_id,
            DocumentStatus.CONFIRMED,
            lambda db: import_lines_from_text(
                db,
                doc_id,
                'name,quantity\nNew Product X,3',
                {'name': 'name', 'quantity': 'quantity'},
                floor.org_id,
                user_id=floor.user_id,
            ),
        )
    )

    assert isinstance(answer, ValueError), answer
    assert len(_done(floor, doc_id)) == 1, 'a confirmed document took pasted lines'


def test_a_line_confirmed_while_the_document_completes_writes_nothing(
    floor: _Floor,
) -> None:
    doc_id = _confirmed_dispatch(floor)
    session_id, line_id = _picking(floor, doc_id)

    answer = asyncio.run(
        _against_a_status_in_flight(
            floor.engine,
            doc_id,
            DocumentStatus.COMPLETED,
            lambda db: confirm_short_pick_async(
                db, session_id, floor.org_id, line_id, _ORDERED
            ),
        )
    )

    assert isinstance(answer, ValueError), answer
    assert _done(floor, doc_id) == [Decimal('0')]
    assert _pick_line(floor, line_id).status == 'pending'


def test_an_undo_while_the_document_completes_keeps_the_tally(floor: _Floor) -> None:
    doc_id = _confirmed_dispatch(floor)
    session_id, line_id = _picking(floor, doc_id)
    asyncio.run(
        _committed(
            floor.engine,
            lambda db: scan_pick_async(
                db, session_id, floor.org_id, barcode=floor.barcode, quantity=_SCANNED
            ),
        )
    )

    answer = asyncio.run(
        _against_a_status_in_flight(
            floor.engine,
            doc_id,
            DocumentStatus.COMPLETED,
            lambda db: undo_pick_async(db, session_id, floor.org_id, line_id),
        )
    )

    assert isinstance(answer, ValueError), answer
    assert _done(floor, doc_id) == [_SCANNED]
    assert _pick_line(floor, line_id).picked_quantity == _SCANNED


def test_a_skip_while_the_document_completes_keeps_the_tally(floor: _Floor) -> None:
    doc_id = _confirmed_dispatch(floor)
    session_id, line_id = _picking(floor, doc_id)
    asyncio.run(
        _committed(
            floor.engine,
            lambda db: scan_pick_async(
                db, session_id, floor.org_id, barcode=floor.barcode, quantity=_SCANNED
            ),
        )
    )

    answer = asyncio.run(
        _against_a_status_in_flight(
            floor.engine,
            doc_id,
            DocumentStatus.COMPLETED,
            lambda db: skip_pick_line_async(db, session_id, floor.org_id, line_id),
        )
    )

    assert isinstance(answer, ValueError), answer
    assert _done(floor, doc_id) == [_SCANNED]
    assert _pick_line(floor, line_id).status == 'pending'


def test_a_skip_taken_back_while_a_cancel_commits_reopens_nothing(
    floor: _Floor,
) -> None:
    """The summary offers a skip back by reopening the session — of an open document."""
    doc_id = _confirmed_dispatch(floor)
    session_id, line_id = _picking(floor, doc_id)
    asyncio.run(
        _committed(
            floor.engine,
            lambda db: skip_pick_line_async(db, session_id, floor.org_id, line_id),
        )
    )

    answer = asyncio.run(
        _against_a_status_in_flight(
            floor.engine,
            doc_id,
            DocumentStatus.CANCELLED,
            lambda db: confirm_short_pick_async(
                db, session_id, floor.org_id, line_id, _ORDERED
            ),
        )
    )

    assert isinstance(answer, ValueError), answer
    assert _done(floor, doc_id) == [Decimal('0')]
    assert _pick_line(floor, line_id).status == 'skipped'
    floor.db.expire_all()
    session = floor.db.get(WmsPickSession, session_id)
    assert session is not None
    assert session.status == 'completed'


def test_a_session_cancelled_while_its_document_completes_keeps_the_tally(
    floor: _Floor,
) -> None:
    """Cancelling a session drops the scans of the documents still open — only those."""
    doc_id = _confirmed_dispatch(floor)
    session_id, _ = _picking(floor, doc_id)
    asyncio.run(
        _committed(
            floor.engine,
            lambda db: scan_pick_async(
                db, session_id, floor.org_id, barcode=floor.barcode, quantity=_SCANNED
            ),
        )
    )

    asyncio.run(
        _against_a_status_in_flight(
            floor.engine,
            doc_id,
            DocumentStatus.COMPLETED,
            lambda db: cancel_pick_session_async(
                db, session_id, floor.org_id, floor.user_id
            ),
        )
    )

    assert _document(floor, doc_id).status == DocumentStatus.COMPLETED.value
    assert _done(floor, doc_id) == [_SCANNED], 'a completed document lost its tally'
