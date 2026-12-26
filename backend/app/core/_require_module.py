"""Module-enforcement dependency with a per-organization cache of the enabled
set and localized errors.

``app.core.modules`` imports ``require_module`` at load time, so
``app.core.deps`` is imported inside it to avoid a cycle.
"""

from __future__ import annotations

from typing import Any

from fastapi import Depends, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cache import cache_delete, cache_delete_standalone, cache_get_or_set

_CACHE_TTL = 60  # seconds — short TTL as stale-read fallback safety


def _enabled_modules_key(org_id: Any) -> str:
    return f'org:{org_id}:modules:enabled'


async def enabled_modules_for_org(db: AsyncSession, org_id: Any) -> frozenset[str]:
    """The modules *org_id* has enabled, read through the shared cache.

    The HTTP gate and the interceptor pipeline both use it. Resolve with
    :meth:`Organization.is_module_enabled_value`: the raw set lacks always-on
    modules and premium defaults.
    """

    async def _query() -> list[str]:
        from app.models.organization import Organization

        enabled = await db.scalar(
            select(Organization.enabled_modules).where(Organization.id == org_id)
        )
        return list(enabled) if enabled else []

    cached = await cache_get_or_set(
        _enabled_modules_key(org_id), ttl=_CACHE_TTL, factory=_query
    )
    return frozenset(cached or [])


async def _check_module_enabled(
    db: AsyncSession, org_id: Any, module_name: str
) -> bool:
    """Cache-aware check: is *module_name* enabled for *org_id*?"""
    from app.models.organization import Organization

    enabled = await enabled_modules_for_org(db, org_id)
    return Organization.is_module_enabled_value(list(enabled), module_name)


async def invalidate_enabled_modules(org_id: Any) -> None:
    """Forget what this organization had enabled.

    One key for the whole set, since the toggle, a profile switch and
    onboarding rewrite it wholesale.
    """
    await cache_delete(_enabled_modules_key(org_id))


async def invalidate_org_module_caches(
    org_id: Any, *, standalone: bool = False
) -> None:
    """Forget both module caches of *org_id*: the list and the enabled set.

    Call after the write has committed, or a concurrent read re-caches the old
    set for the full TTL. A CLI command passes ``standalone=True``: outside the
    app lifespan there is no cache client.
    """
    delete = cache_delete_standalone if standalone else cache_delete
    await delete(f'org:{org_id}:modules', _enabled_modules_key(org_id))


def require_module(module_name: str) -> Any:
    """FastAPI dependency that ensures *module_name* is enabled."""

    # Import here to avoid circular import at module load time.
    from app.core.deps import get_async_db, get_current_user_context
    from app.core.module_safety import is_always_on

    async def _check_module(
        current_user: Any = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
    ) -> bool:
        from app.core.exceptions import catalogue_status_refusal

        if is_always_on(module_name):
            return True

        if not current_user.organization_id:
            raise catalogue_status_refusal(
                'modules_no_organization', status.HTTP_403_FORBIDDEN
            )

        enabled = await _check_module_enabled(
            db, current_user.organization_id, module_name
        )
        if not enabled:
            raise catalogue_status_refusal(
                'modules_not_enabled',
                status.HTTP_403_FORBIDDEN,
                module_name=module_name,
            )

        return True

    return _check_module
