"""Module-safe access to the immutable AuditLog table (read and write).

The ``audit_log_immutable`` DB trigger blocks UPDATE and DELETE: existing rows are
append-only.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditLogDTO
from app.core.logging import get_logger
from app.core.public_api._access import reads, writes
from app.services import audit_service

logger = get_logger(__name__)


class CoreAuditLogAPI:
    """Public Core API for module-safe audit-trail reads + writes."""

    @reads
    async def list_for_org_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        target_type: str | None = None,
        target_id: UUID | None = None,
        user_id: UUID | None = None,
        actor: str | None = None,
        since: datetime | None = None,
        until: datetime | None = None,
        limit: int = 500,
        offset: int = 0,
        after: tuple[datetime, UUID] | None = None,
        known_total: int | None = None,
        count_up_to: int | None = None,
    ) -> tuple[list[AuditLogDTO], int]:
        """Return audit entries for one organization, newest first.

        Filters compose with AND. Returns ``(dtos, total)``; each DTO's ``user_email``
        labels who acted, read from the user's current record (an assistant shows its
        marked name), while ``user_id`` stays exact.

        ``actor`` keeps a key's work apart from a person's: ``'api_key'`` for entries a
        key wrote, ``'human'`` for the rest.

        For the next page pass the previous one's last entry as ``after`` (its instant
        and id) rather than a larger ``offset``, and the first page's count as
        ``known_total``. ``count_up_to`` stops the count one entry past it: a total
        above it means the journal holds more (``db_utils.LIST_COUNT_CAP``).
        """
        entries, total = await audit_service.list_for_org_async(
            db,
            organization_id,
            target_type=target_type,
            target_id=target_id,
            user_id=user_id,
            actor=actor,
            since=since,
            until=until,
            limit=limit,
            offset=offset,
            after=after,
            known_total=known_total,
            count_up_to=count_up_to,
        )
        dtos: list[AuditLogDTO] = []
        for entry, user_email in entries:
            dto = AuditLogDTO.model_validate(entry)
            dto.user_email = user_email
            dtos.append(dto)
        return dtos, total

    @reads
    async def list_target_types_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> list[str]:
        """The distinct target types this organization's log actually holds."""
        return await audit_service.list_target_types_async(db, organization_id)

    @reads
    async def list_for_target_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        target_type: str,
        target_id: UUID,
        *,
        limit: int | None = 200,
    ) -> list[AuditLogDTO]:
        """Return audit entries for one (target_type, target_id), newest first.

        ``limit=None`` returns all of them.
        """
        entries = await audit_service.list_for_target_async(
            db,
            organization_id,
            target_type,
            target_id,
            limit=limit,
        )
        return [AuditLogDTO.model_validate(e) for e in entries]

    @writes
    async def log_action_async(
        self,
        db: AsyncSession,
        *,
        organization_id: UUID,
        user_id: UUID | None,
        action: AuditAction,
        target_type: str,
        target_id: UUID,
        snapshot: dict[str, Any] | None = None,
        reason: str | None = None,
        meta_data: dict[str, Any] | None = None,
    ) -> None:
        """Module-safe write surface for audit entries.

        Flushes inside the caller's transaction and does NOT commit. Returns ``None``;
        to read entries back use ``list_for_org_async`` / ``list_for_target_async``.
        """
        await audit_service.log_action_async(
            db,
            organization_id=organization_id,
            user_id=user_id,
            action=action,
            target_type=target_type,
            target_id=target_id,
            snapshot=snapshot,
            reason=reason,
            meta_data=meta_data,
        )
