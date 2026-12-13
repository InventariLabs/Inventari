"""The organization log's entries for what this module changes.

A price, a list, a customer's terms, the settings and every act on an order are
things somebody may ask about months later: who gave this customer that price,
who cancelled the order, who took the payment. Each entry rides the caller's
transaction, so it exists exactly when the change does.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.public_api import core_api

from .models import SalesOrder


def _plain(value: object) -> bool | int | float | str | None:
    if value is None or isinstance(value, bool | int | float | str):
        return value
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
