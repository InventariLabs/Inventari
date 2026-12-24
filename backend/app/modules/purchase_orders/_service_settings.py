"""PO settings service — per-org approval configuration (POSettings).

Writes use ``db.flush()`` only (no commit) — the caller commits.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Final
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from .models import POSettings


async def get_po_settings(
    db: AsyncSession,
    org_id: UUID,
) -> POSettings | None:
    """Return the org's PO settings row, or ``None`` if never created."""
    settings = await db.scalar(
        select(POSettings).where(POSettings.organization_id == org_id)
    )
    if not isinstance(settings, POSettings):
        return None
    return settings


async def get_or_create_po_settings(
    db: AsyncSession,
    org_id: UUID,
) -> POSettings:
    """Return the org's PO settings, creating a defaults row if absent.

    Two first reads can both reach the insert; ``ON CONFLICT DO NOTHING`` waits
    for the other's row instead of failing on ``uq_po_settings_org``, and the
    read after it returns whichever row stands.
    """
    settings = await get_po_settings(db, org_id)
    if settings is None:
        await db.execute(
            pg_insert(POSettings)
            .values(organization_id=org_id)
            .on_conflict_do_nothing(constraint='uq_po_settings_org')
        )
        settings = await get_po_settings(db, org_id)
        if settings is None:
            raise RuntimeError(f'PO settings of {org_id} vanished after their insert')
    return settings


class _Unset:
    """Sentinel for "the payload did not name this field".

    ``None`` is a real value: an emptied threshold means "no threshold".
    """


UNSET: Final = _Unset()


async def upsert_po_settings(
    db: AsyncSession,
    org_id: UUID,
    *,
    approval_threshold: Decimal | None | _Unset = UNSET,
    approval_required: bool | None = None,
) -> POSettings:
    """Get-or-create the org's PO settings and apply the given fields.

    The threshold: ``UNSET`` leaves it, ``None`` clears it, a value sets it
    (0.00 is a threshold, not cleared). ``approval_required=None`` leaves it
    unchanged. Flushes, does not commit.
    """
    settings = await get_or_create_po_settings(db, org_id)
    if not isinstance(approval_threshold, _Unset):
        settings.approval_threshold = approval_threshold
    if approval_required is not None:
        settings.approval_required = approval_required
    await db.flush()
    await db.refresh(settings)
    return settings
