"""The door to an existing WMS session: under this document, owned by this user.

Checked once for every operation past ``start``: a session not under the URL's
document is 404; one somebody else holds is 409 ``SESSION_HELD_BY_OTHER_USER``
with the holder's name and the session id, as ``start`` answers, so the release
dialog works on it too.

Operations are owner-only on purpose. Another person's work enters by a named
act, open to anyone who may write documents: ``take_over_session_async`` moves
the session with its scans, ``release`` puts it back and discards them.
``cancel`` is the holder's own way out. Every door asks for the document, never
for the owner.
"""

from __future__ import annotations

from contextlib import suppress
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import (
    ConflictException,
    NotFoundException,
    ServiceRejectionError,
)
from app.core.public_api import core_api

from ._wms_line_utils import session_document_ids_async
from ._wms_session_close import journal_session_async
from ._wms_session_ops import SessionHeldByOtherUserError
from .models import WmsPickSession
from .work_item_service import assign_work_item_async


async def _holder_name_async(
    db: AsyncSession, org_id: UUID, assigned_to: UUID | None
) -> str:
    """The holder's display name, worded as ``start``'s refusal words it."""
    holder = (
        await core_api.users.get_async(db, org_id, assigned_to)
        if assigned_to is not None
        else None
    )
    return (
        (holder.full_name if holder else None)
        or (holder.email if holder else None)
        or 'unknown'
    )


def _session_held_conflict(exc: SessionHeldByOtherUserError) -> ConflictException:
    """The 409 envelope ``start`` and the operation door both answer with.

    The caller's own session, met by a start over several documents, is
    ``SESSION_HELD_BY_YOU``: the screen offers to continue it, not take it over.
    """
    details = {
        'held_session_id': str(exc.session_id),
        'held_by': exc.owner,
    }
    if exc.document_id is not None:
        details['held_document_id'] = str(exc.document_id)
    return ConflictException(
        'SESSION_HELD_BY_YOU' if exc.mine else 'SESSION_HELD_BY_OTHER_USER',
        str(exc),
        details=details,
    )


async def _get_session_for_document_async(
    db: AsyncSession,
    *,
    session_id: UUID,
    document_id: UUID,
    org_id: UUID,
    resource: str,
) -> WmsPickSession:
    """The document's session, or 404: the URL names both, they must agree.

    Loads in any status (``complete`` answers a finished session idempotently),
    with its lines. A session over several dispatches is reached through any of
    them.
    """
    session = await db.scalar(
        select(WmsPickSession)
        .where(
            WmsPickSession.id == session_id,
            WmsPickSession.organization_id == org_id,
        )
        .options(selectinload(WmsPickSession.lines))
    )
    if session is None:
        raise NotFoundException(resource)
    if session.document_id != document_id and document_id not in (
        await session_document_ids_async(db, session)
    ):
        raise NotFoundException(resource)
    return session


async def _get_owned_session_for_document_async(
    db: AsyncSession,
    *,
    session_id: UUID,
    document_id: UUID,
    org_id: UUID,
    user_id: UUID,
    resource: str,
) -> WmsPickSession:
    """As above, and 409 when somebody else holds the session now.

    The sentence says "held by", not "opened by": a screen still scanning after a
    handover must tell its reader who has the session and that its scans stop.
    """
    session = await _get_session_for_document_async(
        db,
        session_id=session_id,
        document_id=document_id,
        org_id=org_id,
        resource=resource,
    )
    if session.assigned_to != user_id:
        exc = SessionHeldByOtherUserError(
            session.id,
            await _holder_name_async(db, org_id, session.assigned_to),
            key='wms_session_now_held_by',
        )
        raise _session_held_conflict(exc) from exc
    return session


async def take_over_session_async(
    db: AsyncSession,
    session: WmsPickSession,
    user_id: UUID,
    *,
    finished: bool = False,
) -> None:
    """Move an open session, with every scan on it, to *user_id*.

    Both names are audit-logged with the session's documents. Taking over one's
    own session writes nothing. Tasks of an open session's documents that nobody
    holds become the caller's; a task somebody was given stays theirs.

    A closed session is refused unless *finished* says its summary is handed on:
    the one a document's start returns, whose Undo skip and answers go through
    the holder's door.
    """
    if not finished and session.status not in ('active', 'paused'):
        raise ServiceRejectionError('wms_session_not_found')
    if session.assigned_to == user_id:
        return
    org_id = session.organization_id
    previous = await _holder_name_async(db, org_id, session.assigned_to)
    current = await _holder_name_async(db, org_id, user_id)
    session.assigned_to = user_id
    await db.flush()
    await journal_session_async(
        db,
        session,
        user_id,
        extra={
            'wms_session_handed_over_from': previous,
            'wms_session_handed_over_to': current,
        },
    )
    if finished:
        return
    for document_id in await session_document_ids_async(db, session):
        # The conditional claim refuses a task somebody else holds: it stays theirs.
        with suppress(ConflictException):
            await assign_work_item_async(
                db,
                org_id,
                user_id,
                source_kind='document',
                source_id=document_id,
                assignee_id=user_id,
                only_if_unassigned=True,
            )
