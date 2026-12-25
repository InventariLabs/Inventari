# architecture: allow_direct_db_access
# reason: approver cross-tenant validation requires a sync-friendly IN
# query against the Core User table that CoreUsersAPI does not provide.
from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.models.user import User

from .exceptions import ApprovalError

logger = get_logger(__name__)


async def validate_approvers_in_org(
    db: AsyncSession,
    org_id: UUID,
    approver_ids: Iterable[UUID | str],
) -> set[UUID]:
    """Return the ``approver_ids`` that name no user of ``org_id``, unknown ids too.

    ``stage.approver_user_ids`` has no foreign key, so without this check a
    workflow could pin approvals to people of another organisation, or to ids
    that do not exist. Takes UUIDs, or strings the schema has already validated.
    """
    parsed: set[UUID] = {
        uid if isinstance(uid, UUID) else UUID(str(uid)) for uid in approver_ids if uid
    }
    if not parsed:
        return set()
    stmt = select(User.id).where(
        User.id.in_(parsed),
        User.organization_id == org_id,
    )
    result = await db.execute(stmt)
    valid = {row[0] for row in result.all()}
    return parsed - valid


async def ensure_approvers_in_org(
    db: AsyncSession,
    org_id: UUID,
    approver_ids: Iterable[UUID | str],
) -> None:
    """Refuse stage approvers who are not people of ``org_id``."""
    approver_ids = list(approver_ids)
    invalid = await validate_approvers_in_org(db, org_id, approver_ids)
    if invalid:
        # Logged, not shown: UUIDs tell the reader nothing they can act on.
        logger.warning(
            '[Approvals] approvers outside org %s: %s',
            org_id,
            ', '.join(sorted(str(uid) for uid in invalid)),
        )
        raise ApprovalError.translated('approval_unknown_approvers')
    await ensure_no_assistant_named(db, org_id, approver_ids)


async def assistants_among(
    db: AsyncSession, org_id: UUID, user_ids: Iterable[UUID]
) -> set[UUID]:
    """Which of these accounts are assistants, who never decide anything."""
    ids = set(user_ids)
    if not ids:
        return set()
    stmt = select(User.id).where(
        User.id.in_(ids),
        User.organization_id == org_id,
        User.is_assistant.is_(True),
    )
    return set((await db.scalars(stmt)).all())


async def ensure_no_assistant_named(
    db: AsyncSession, org_id: UUID, approver_ids: Iterable[UUID | str]
) -> None:
    """Refuse a stage that names one of ``org_id``'s assistants as an approver."""
    named = {UUID(str(uid)) for uid in approver_ids if uid}
    if not named:
        return
    found = await db.scalar(
        select(User.id)
        .where(
            User.id.in_(named),
            User.organization_id == org_id,
            User.is_assistant.is_(True),
        )
        .limit(1)
    )
    if found is not None:
        raise ApprovalError.translated('approval_assistant_approver')


async def ensure_a_person_decides(
    db: AsyncSession, org_id: UUID, approver_id: UUID
) -> None:
    """Refuse an assistant deciding, whatever a workflow or a grant says."""
    if await assistants_among(db, org_id, [approver_id]):
        raise ApprovalError.translated('approval_assistant_cannot_decide')
