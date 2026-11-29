"""A pick session decides under its own row lock and its documents' locks.

A cancel of the session in flight is waited for, so the cancelled session
stays cancelled, and a completion in flight is waited for by every other
door; a document being closed meanwhile keeps its lines.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.modules.warehouse._picking_session_ops import (
    cancel_pick_session_async,
    complete_pick_session_async,
    undo_pick_async,
)
from app.modules.warehouse.models import (
    Document,
    DocumentLine,
    DocumentStatus,
    WmsPickLine,
    WmsPickSession,
    WmsPickSessionDocument,
)
from tests.integration._held_row import meet_a_held_row

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def _picked_session(
    db: AsyncSession,
) -> tuple[WmsPickSession, Document, DocumentLine]:
    """A session with its one line picked, over a confirmed dispatch."""
    org = Organization(
        name=f'Pick {uuid.uuid4().hex[:6]}',
        enabled_modules=['core', 'items', 'locations', 'warehouse'],
    )
    db.add(org)
    await db.flush()
    user = await ModuleTestHelper.create_user_async(
        db, org, email=f'pick_{uuid.uuid4().hex[:8]}@test.com', role='admin'
    )
    document = Document(
        organization_id=org.id,
        type='OUT',
        number=f'OUT/T/{uuid.uuid4().hex[:6]}',
        status=DocumentStatus.CONFIRMED.value,
        created_by=user.id,
    )
    db.add(document)
    await db.flush()
    line = DocumentLine(
        document_id=document.id,
        line_number=1,
        name='Rice',
        quantity=Decimal('1'),
        expected_quantity=Decimal('1'),
        done_quantity=Decimal('0'),
    )
    session = WmsPickSession(organization_id=org.id, document_id=document.id)
    db.add_all([line, session])
    await db.flush()
    db.add_all(
        [
            WmsPickSessionDocument(session_id=session.id, document_id=document.id),
            WmsPickLine(
                session_id=session.id,
                document_line_id=line.id,
                status='picked',
                picked_quantity=Decimal('1'),
                expected_quantity=Decimal('1'),
            ),
        ]
    )
    await db.commit()
    return session, document, line


async def test_a_completion_decides_on_the_cancel_in_flight(
    real_async_db_session: AsyncSession,
) -> None:
    db = real_async_db_session
    session, _, _ = await _picked_session(db)

    async def go(own: AsyncSession) -> Any:
        return await complete_pick_session_async(
            own, session.id, session.organization_id
        )

    outcome = await meet_a_held_row(
        update(WmsPickSession)
        .where(WmsPickSession.id == session.id)
        .values(status='cancelled'),
        go,
    )

    assert isinstance(outcome, ServiceRejectionError), outcome
    assert outcome.key == 'wms_session_not_found'
    assert (
        await db.scalar(
            select(WmsPickSession.status).where(WmsPickSession.id == session.id)
        )
        == 'cancelled'
    )


@pytest.mark.parametrize('door', ['cancel', 'undo'])
async def test_a_session_completed_in_flight_takes_no_further_work(
    real_async_db_session: AsyncSession, door: str
) -> None:
    """Every other door of a session waits for the completion, then refuses."""
    db = real_async_db_session
    session, _, _ = await _picked_session(db)
    line_id = await db.scalar(
        select(WmsPickLine.id).where(WmsPickLine.session_id == session.id)
    )
    assert line_id is not None

    async def go(own: AsyncSession) -> Any:
        if door == 'cancel':
            return await cancel_pick_session_async(
                own, session.id, session.organization_id
            )
        return await undo_pick_async(own, session.id, session.organization_id, line_id)

    outcome = await meet_a_held_row(
        update(WmsPickSession)
        .where(WmsPickSession.id == session.id)
        .values(status='completed'),
        go,
    )

    assert isinstance(outcome, ServiceRejectionError), outcome
    assert outcome.key == 'wms_session_not_found'
    assert (
        await db.scalar(
            select(WmsPickSession.status).where(WmsPickSession.id == session.id)
        )
        == 'completed'
    )


async def test_a_document_closed_meanwhile_keeps_its_lines(
    real_async_db_session: AsyncSession,
) -> None:
    db = real_async_db_session
    session, document, line = await _picked_session(db)

    async def go(own: AsyncSession) -> Any:
        return await complete_pick_session_async(
            own, session.id, session.organization_id
        )

    outcome = await meet_a_held_row(
        update(Document)
        .where(Document.id == document.id)
        .values(status=DocumentStatus.CANCELLED.value),
        go,
    )

    assert not isinstance(outcome, BaseException), outcome
    done = await db.scalar(
        select(DocumentLine.done_quantity).where(DocumentLine.id == line.id)
    )
    assert done == Decimal('0')
