"""The organization log's entries for what this module changes.

A price, a list, a customer's terms, the settings and every act on an order are
things somebody may ask about months later: who gave this customer that price,
who cancelled the order, who took the payment. Each entry rides the caller's
transaction, so it exists exactly when the change does.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.public_api import core_api

from .models import SalesOrder


def _plain(value: object) -> object:
    """A snapshot value as the journal stores it, containers walked.

    The sales writers carry a pair of dicts for an edit (`before`/`after`),
    which JSONB takes as a mapping; a bare `str(dict)` wrote one JSON string
    into the column and the reader got Python syntax. The rendering follows
    the journal's own rule (`audit_value`): UUIDs and dates as text, a
    Decimal as its exact digits, a container walked.
    """
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, Decimal):
        return format(value, 'f')
    if isinstance(value, Enum):
        return _plain(value.value)
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(key): _plain(item) for key, item in value.items()}
    if isinstance(value, list | tuple | set):
        return [_plain(item) for item in value]
    if isinstance(value, int | float | str):
        return value
    if hasattr(value, 'value'):
        return _plain(value.value)
    return str(value)


async def journal(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID | None,
    action: AuditAction,
    target_type: AuditTargetType,
    target_id: UUID,
    **snapshot: object,
) -> None:
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=action,
        target_type=target_type,
        target_id=target_id,
        snapshot={key: _plain(value) for key, value in snapshot.items()},
    )


async def journal_order(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID | None,
    act: str,
    order: SalesOrder,
    **extra: object,
) -> None:
    """One entry for an act on an order: what was done and where the order stands."""

    await journal(
        db,
        org_id,
        user_id,
        AuditAction.CREATE if act == 'create' else AuditAction.UPDATE,
        AuditTargetType.SALES_ORDER,
        order.id,
        act=act,
        number=order.number,
        status=order.status,
        **extra,
    )
