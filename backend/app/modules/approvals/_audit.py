"""What the organization log is told about an approval request.

The log holds its whole life: asked, answered or withdrawn. A leaf module,
because the request and the decision services both need it and neither should
import the other.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.public_api import core_api

from .models import ApprovalRequest
from .target_summaries import get_target_summary_provider

#: The reason column holds 500 characters and a note is unbounded, so a longer
#: one is cut to 499 and an ellipsis rather than fail the decision it explains.
_REASON_LIMIT = 500


def as_reason(notes: str | None) -> str | None:
    if notes is None or len(notes) <= _REASON_LIMIT:
        return notes
    return notes[: _REASON_LIMIT - 1] + '…'


async def people_names_async(
    db: AsyncSession, org_id: UUID, user_ids: list[UUID]
) -> dict[str, str]:
    """The names the log writes for people, keyed by the id as a string.

    A log reader cannot look an id up. The entry keeps the name as it was when
    written, through a later rename or departure. An id nobody in the
    organization carries at that moment is left out.
    """
    if not user_ids:
        return {}
    users = await core_api.users.get_by_ids_async(db, org_id, user_ids)
    return {str(user.id): user.full_name or user.email for user in users}


def approves(request: ApprovalRequest) -> dict[str, str]:
    """The target the request stands in front of, for its log entry to name."""
    return {'type': request.target_type, 'id': str(request.target_id)}


async def _target_number_async(
    db: AsyncSession, request: ApprovalRequest
) -> str | None:
    """The number the target is known by, or ``None`` when its module says none."""
    provider = get_target_summary_provider(request.target_type)
    if provider is None:
        return None
    summaries = await provider(db, request.organization_id, [request.target_id])
    summary = summaries.get(request.target_id)
    number = getattr(summary, 'number', None)
    return str(number) if number else None


async def log_request_async(
    db: AsyncSession,
    request: ApprovalRequest,
    *,
    user_id: UUID,
    action: AuditAction,
    snapshot: dict[str, Any],
    reason: str | None = None,
    meta_data: dict[str, Any] | None = None,
) -> None:
    descriptor = approves(request)
    number = await _target_number_async(db, request)
    if number:
        descriptor['number'] = number
    await core_api.audit_log.log_action_async(
        db,
        organization_id=request.organization_id,
        user_id=user_id,
        action=action,
        target_type=AuditTargetType.APPROVAL_REQUEST,
        target_id=request.id,
        snapshot={**snapshot, 'approves': descriptor},
        reason=reason,
        meta_data=meta_data,
    )
