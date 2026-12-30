# architecture: core_service_direct_db
"""Requests sent to one record of a module from its public page.

A request says who, how much of which thing, and counts until it expires. As
goods arrive what is left of it goes down, to nothing; its sender still reads
what they asked until it expires::

    REQUESTS = PublicRequests('warranty_tracker')

The sender's browser makes a secret and sends it along. Only its hash is kept; it
alone withdraws the request, and sending the same secret again adds nothing. The
name in a request is written nowhere else, no journal included, and the row is
deleted after the day the module names.

Core does not know the module's records: the module checks that the record is the
organization's and takes requests at all. Nothing here commits.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from hashlib import sha256
from uuid import UUID

from sqlalchemy import ColumnElement, CursorResult, delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import acquire_advisory_lock
from app.core.exceptions import ServiceRejectionError
from app.core.module_identity import refuse_foreign_module
from app.models.public_request import PublicRequest

#: The open requests one record holds, so a stranger cannot fill the table.
MAX_OPEN = 1000
#: A secret shorter than this could be guessed.
SECRET_MIN_LENGTH = 32
SECRET_MAX_LENGTH = 128


@dataclass(frozen=True)
class PublicRequestState:
    """One request, as the module reads it."""

    id: UUID
    item_id: UUID
    name: str
    #: What the sender said.
    asked: Decimal
    #: What is left of it.
    quantity: Decimal
    created_at: datetime
    expires_at: datetime


def _state(row: PublicRequest) -> PublicRequestState:
    return PublicRequestState(
        id=row.id,
        item_id=row.item_id,
        name=row.name,
        asked=row.asked,
        quantity=row.quantity,
        created_at=row.created_at,
        expires_at=row.expires_at,
    )


def _hash(secret: str) -> str:
    return sha256(secret.encode()).hexdigest()


class PublicRequests:
    """The requests to one module's records."""

    def __init__(self, module: str) -> None:
        self.module = module

    async def add_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        record_id: UUID,
        *,
        item_id: UUID,
        name: str,
        quantity: Decimal,
        secret: str,
        expires_at: datetime,
        delete_after: date,
    ) -> PublicRequestState | None:
        """Keep a request; None where the record holds as many as it takes."""
        self._speak_for_itself('add_async')
        if not SECRET_MIN_LENGTH <= len(secret) <= SECRET_MAX_LENGTH:
            raise ServiceRejectionError('invalid_input')
        # The count and the row are one step, and a repeated send finds the first.
        await acquire_advisory_lock(
            db, f'public-request:{organization_id}:{self.module}:{record_id}'
        )
        sent = await db.scalar(
            select(PublicRequest).where(PublicRequest.secret_sha256 == _hash(secret))
        )
        if sent is not None:
            same = (sent.organization_id, sent.module, sent.record_id) == (
                organization_id,
                self.module,
                record_id,
            )
            if not same:
                return None
            if sent.expires_at > datetime.now(UTC):
                return _state(sent)
            # One that expired is over: the same secret now sends a new one.
            await db.delete(sent)
            await db.flush()
        held = await db.scalar(
            select(func.count())
            .select_from(PublicRequest)
            .where(*self._open(organization_id, [record_id]))
        )
        if (held or 0) >= MAX_OPEN:
            return None
        row = PublicRequest(
            organization_id=organization_id,
            module=self.module,
            record_id=record_id,
            item_id=item_id,
            name=name,
            asked=quantity,
            quantity=quantity,
            secret_sha256=_hash(secret),
            expires_at=expires_at,
            delete_after=delete_after,
        )
        db.add(row)
        await db.flush()
        return _state(row)

    async def open_async(
        self, db: AsyncSession, organization_id: UUID, record_id: UUID
    ) -> list[PublicRequestState]:
        """The requests that still count, oldest first."""
        self._speak_for_itself('open_async')
        rows = await db.scalars(
            select(PublicRequest)
            .where(*self._counting(organization_id, [record_id]))
            .order_by(PublicRequest.created_at, PublicRequest.id)
        )
        return [_state(row) for row in rows]

    async def totals_async(
        self, db: AsyncSession, organization_id: UUID, record_ids: Sequence[UUID]
    ) -> dict[UUID, dict[UUID, Decimal]]:
        """What the open requests of each record ask, by thing."""
        self._speak_for_itself('totals_async')
        rows = await db.execute(
            select(
                PublicRequest.record_id,
                PublicRequest.item_id,
                func.sum(PublicRequest.quantity),
            )
            .where(*self._counting(organization_id, record_ids))
            .group_by(PublicRequest.record_id, PublicRequest.item_id)
        )
        totals: dict[UUID, dict[UUID, Decimal]] = defaultdict(dict)
        for record_id, item_id, quantity in rows.all():
            totals[record_id][item_id] = quantity
        return dict(totals)

    async def find_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        record_id: UUID,
        secrets: Sequence[str],
    ) -> dict[str, PublicRequestState]:
        """The unexpired request each of these secrets sent, oldest first, one
        with nothing left included; a secret that sent none is absent."""
        self._speak_for_itself('find_async')
        sent = {_hash(secret): secret for secret in secrets}
        rows = await db.scalars(
            select(PublicRequest)
            .where(
                *self._open(organization_id, [record_id]),
                PublicRequest.secret_sha256.in_(list(sent)),
            )
            .order_by(PublicRequest.created_at, PublicRequest.id)
        )
        return {sent[row.secret_sha256]: _state(row) for row in rows}

    async def withdraw_async(
        self, db: AsyncSession, organization_id: UUID, record_id: UUID, secret: str
    ) -> bool:
        """Delete the request this secret sent; whether there was one."""
        self._speak_for_itself('withdraw_async')
        return await self._delete(
            db,
            organization_id,
            record_id,
            PublicRequest.secret_sha256 == _hash(secret),
        )

    async def remove_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        record_id: UUID,
        request_id: UUID,
    ) -> bool:
        """Delete a request a person of the organization judged false."""
        self._speak_for_itself('remove_async')
        return await self._delete(
            db, organization_id, record_id, PublicRequest.id == request_id
        )

    async def lower_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        record_id: UUID,
        item_id: UUID,
        by: Decimal,
    ) -> None:
        """Take *by* of a thing off its open requests, the oldest first."""
        self._speak_for_itself('lower_async')
        rows = await db.scalars(
            select(PublicRequest)
            .where(
                *self._counting(organization_id, [record_id]),
                PublicRequest.item_id == item_id,
            )
            .order_by(PublicRequest.created_at, PublicRequest.id)
            .with_for_update()
        )
        for row in rows.all():
            if by <= 0:
                break
            taken = min(row.quantity, by)
            by -= taken
            row.quantity -= taken
        await db.flush()

    async def move_item_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        record_id: UUID,
        item_id: UUID,
        *,
        into: UUID | None,
    ) -> None:
        """Follow a thing that became another one; with *into* None it is gone, and
        its requests are deleted."""
        self._speak_for_itself('move_item_async')
        which = [
            *self._of(organization_id, [record_id]),
            PublicRequest.item_id == item_id,
        ]
        if into is None:
            await db.execute(delete(PublicRequest).where(*which))
        else:
            await db.execute(update(PublicRequest).where(*which).values(item_id=into))

    async def keep_until_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        record_id: UUID,
        delete_after: date,
    ) -> None:
        """Move the day after which the record's requests are deleted."""
        self._speak_for_itself('keep_until_async')
        await db.execute(
            update(PublicRequest)
            .where(*self._of(organization_id, [record_id]))
            .values(delete_after=delete_after)
        )

    def _of(
        self, organization_id: UUID, record_ids: Sequence[UUID]
    ) -> list[ColumnElement[bool]]:
        return [
            PublicRequest.organization_id == organization_id,
            PublicRequest.module == self.module,
            PublicRequest.record_id.in_(record_ids),
        ]

    def _open(
        self, organization_id: UUID, record_ids: Sequence[UUID]
    ) -> list[ColumnElement[bool]]:
        return [
            *self._of(organization_id, record_ids),
            PublicRequest.expires_at > datetime.now(UTC),
        ]

    def _counting(
        self, organization_id: UUID, record_ids: Sequence[UUID]
    ) -> list[ColumnElement[bool]]:
        """Open ones of which something is still on its way."""
        return [*self._open(organization_id, record_ids), PublicRequest.quantity > 0]

    async def _delete(
        self,
        db: AsyncSession,
        organization_id: UUID,
        record_id: UUID,
        which: ColumnElement[bool],
    ) -> bool:
        result = await db.execute(
            delete(PublicRequest).where(*self._of(organization_id, [record_id]), which)
        )
        return isinstance(result, CursorResult) and result.rowcount > 0

    def _speak_for_itself(self, api: str) -> None:
        refuse_foreign_module(self.module, api=f'PublicRequests.{api}')


__all__ = ['PublicRequestState', 'PublicRequests']
