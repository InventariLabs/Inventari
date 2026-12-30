from typing import Any, cast
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from app.core.async_utils import await_if_awaitable
from app.models.organization import Organization

#: Deferred Organization columns to load before validating an ORM row into a
#: DTO, listed once for every path that builds one. A new deferred column joins
#: this list in the same change, or reading it crashes with a lazy load inside
#: pydantic. It lives here because the Public API may import services, not
#: models.
DEFERRED_DTO_COLUMNS: tuple[str, ...] = (
    'active_profile_id',
    'onboarding_completed',
    'print_page_size',
)


# Eager-load the model's ``deferred`` columns, or list paths run one lazy SELECT
# per organization. Built at call time: at module level the Load options would
# configure all mappers before module models are registered, crashing startup.
def _deferred_org_options() -> tuple[Any, ...]:
    return (
        undefer(Organization.active_profile_id),
        undefer(Organization.onboarding_completed),
        undefer(Organization.print_page_size),
    )


async def get_by_id_async(
    db: AsyncSession, organization_id: UUID
) -> Organization | None:
    """Get organization by id (async).

    Awaited only when awaitable: the event bus hands a sync ``Session`` to
    subscribers written against this signature, and module settings reads on
    that path (the circuit-breaker threshold) come through here.
    """
    result = await await_if_awaitable(
        db.scalar(select(Organization).where(Organization.id == organization_id))
    )
    return cast(Organization | None, result)


async def get_for_settings_write_async(
    db: AsyncSession, organization_id: UUID
) -> Organization | None:
    """The organization, locked until the transaction ends, its JSON columns re-read.

    ``settings`` and ``address`` are each written whole, so whoever writes one reads
    through here: a second writer waits, then builds on what the first one stored.
    """
    organization = await get_by_id_async(db, organization_id)
    if organization is not None:
        # NO KEY UPDATE: rows that only reference the organization do not wait.
        await await_if_awaitable(
            db.refresh(
                organization,
                ['settings', 'address'],
                with_for_update={'key_share': True},
            )
        )
    return organization


async def is_module_enabled_async(
    db: AsyncSession, organization_id: UUID, module_name: str
) -> bool:
    """Column-level module-enablement check (no full row load).

    False for a missing organization. Awaited only when awaitable, as in
    ``get_by_id_async``: the event bus hands a sync ``Session`` to subscribers,
    and this answer decides whether an event leaves the installation.
    """
    enabled_modules = await await_if_awaitable(
        db.scalar(
            select(Organization.enabled_modules).where(
                Organization.id == organization_id
            )
        )
    )
    if enabled_modules is None:
        return False
    return Organization.is_module_enabled_value(enabled_modules, module_name)


async def list_missing_short_id(db: AsyncSession) -> list[Organization]:
    result = await db.scalars(
        select(Organization)
        .options(*_deferred_org_options())
        .where(Organization.short_id.is_(None))
    )
    return list(result.all())


async def list_all_async(db: AsyncSession) -> list[Organization]:
    """Async: list all organizations (superadmin only)."""
    result = await db.scalars(select(Organization).options(*_deferred_org_options()))
    return list(result.all())


async def count(db: AsyncSession) -> int:
    result = await db.scalar(select(func.count(Organization.id)))
    return result or 0
