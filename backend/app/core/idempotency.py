"""Client-supplied ``Idempotency-Key`` for the writes a weak connection repeats.

A phone on a weak connection loses the answer to a write more often than the
write itself: the record was created, the stock was taken, and the screen
shows an error. Pressing again writes a second time. A client that sends an
``Idempotency-Key`` with the write (one key per intent of its user: a form
saved, a scan) gets the first answer back for every request sent again under
it, and the write runs once.

The key is the client's and only the client's. Nothing is derived from the
content: two identical scans of two units under two keys are two writes.
The answer is kept in the transaction of the write, so a write that is refused
keeps nothing, and its retry runs again. The same key with another request
(another body, path, query or user) is refused with 422
``IDEMPOTENCY_KEY_REUSED``. Kept answers expire after :data:`KEPT_FOR`.

An endpoint takes ``once: Idempotency = Depends(idempotency)`` with the same
``get_async_db`` its write uses and runs its whole body through
``once.run(...)``: a replay is answered before anything is checked against
the current state, which the first write already changed.

Where a module plugs in: here. A module's write endpoint takes the same
dependency from :mod:`app.core.deps`, as the warehouse scan endpoints do.
"""

import hashlib
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import Depends, Header, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import TypeAdapter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.db_utils import acquire_advisory_lock
from app.core.exceptions import UnprocessableException
from app.database import get_async_db
from app.i18n.service import get_current_lang, get_error_message
from app.models.idempotency_key import IdempotencyKey
from app.services.identity_service import get_current_user_context

#: How long an answer is kept for its key. Long enough for any retry a person
#: makes after a lost answer; the daily table retention deletes older rows.
KEPT_FOR = timedelta(hours=24)


@dataclass(frozen=True)
class Idempotency:
    """One request's key, what it is, and where its answer would be kept."""

    db: AsyncSession
    organization_id: UUID | None
    key: str | None
    fingerprint: str
    status_code: int
    response_model: Any

    async def run[T](self, write: Callable[[], Awaitable[T]]) -> T | JSONResponse:
        """Answer from the kept row under this key, or write and keep the answer.

        Without a key, or without an organization to keep it in, the write
        just runs. The advisory lock makes a second request under the key
        wait for the first to commit rather than race it; it holds until the
        transaction ends, so the row is written before anyone else looks.
        """
        if self.key is None or self.organization_id is None:
            return await write()
        await acquire_advisory_lock(
            self.db, f'idempotency:{self.organization_id}:{self.key}'
        )
        kept = (
            await self.db.execute(
                select(IdempotencyKey).where(
                    IdempotencyKey.organization_id == self.organization_id,
                    IdempotencyKey.key == self.key,
                )
            )
        ).scalar_one_or_none()
        if kept is not None:
            if kept.created_at <= datetime.now(UTC) - KEPT_FOR:
                await self.db.delete(kept)
                await self.db.flush()
            elif kept.fingerprint != self.fingerprint:
                raise UnprocessableException(
                    'IDEMPOTENCY_KEY_REUSED',
                    get_error_message('idempotency_key_reused', get_current_lang()),
                )
            else:
                return JSONResponse(kept.response_body, status_code=kept.status_code)
        result = await write()
        self.db.add(
            IdempotencyKey(
                organization_id=self.organization_id,
                key=self.key,
                fingerprint=self.fingerprint,
                status_code=self.status_code,
                response_body=self._as_json(result),
            )
        )
        await self.db.flush()
        return result

    def _as_json(self, result: object) -> object:
        """The body FastAPI writes for ``result``: validated by the response model."""
        if self.response_model is None:
            return jsonable_encoder(result)
        adapter = TypeAdapter(self.response_model)
        return adapter.dump_python(
            adapter.validate_python(result, from_attributes=True),
            mode='json',
            by_alias=True,
        )


async def idempotency(
    request: Request,
    idempotency_key: str | None = Header(None, min_length=8, max_length=64),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Idempotency:
    """The request's ``Idempotency-Key`` and what it names, for ``run``.

    The fingerprint covers the user, the method, the path with its query and
    the body as sent: a retry sends the same bytes, and anything else under
    the key is a different request.
    """
    digest = hashlib.sha256()
    for part in (
        str(current_user.id),
        request.method,
        request.url.path,
        request.url.query,
    ):
        digest.update(part.encode())
        digest.update(b'\n')
    digest.update(await request.body())
    route = request.scope.get('route')
    return Idempotency(
        db=db,
        organization_id=current_user.organization_id,
        key=idempotency_key,
        fingerprint=digest.hexdigest(),
        status_code=getattr(route, 'status_code', None) or 200,
        response_model=getattr(route, 'response_model', None),
    )
