"""What an assistant account may do to a document: prepare it, not commit it.

An assistant writes drafts and submits them where a module holds them for a
person. Whether it is acting is asked of the user a step is recorded under as
well as of the request, because scheduled work runs under the user who set it
up with no request around it.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ForbiddenRejectionError
from app.core.module_sdk import assistant_is_acting
from app.core.public_api import core_api


async def is_assistant_async(
    db: AsyncSession, org_id: UUID, user_id: UUID | None
) -> bool:
    """Whether *user_id* names an assistant account of the organization."""
    if user_id is None:
        return False
    user = await core_api.users.get_by_id_in_org_async(db, user_id, org_id)
    return user is not None and user.is_assistant


async def assistant_acts_async(
    db: AsyncSession, org_id: UUID, user_id: UUID | None
) -> bool:
    """Whether the step under way is an assistant's."""
    return assistant_is_acting() or await is_assistant_async(db, org_id, user_id)


async def refuse_an_assistant_async(
    db: AsyncSession, org_id: UUID, user_id: UUID | None
) -> None:
    """Refuse a step that commits a document when an assistant takes it."""
    if await assistant_acts_async(db, org_id, user_id):
        raise ForbiddenRejectionError('document_assistant_cannot_commit')
