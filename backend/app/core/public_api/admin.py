"""``CoreAdminAPI`` — public Core API namespace for superadmin analytics read-models.

Cross-tenant aggregates for the cloud admin dashboard. All methods are READ-ONLY (no
flush, no commit).
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.contracts import (
    AdminOrgMetricsDTO,
    GlobalAdminStatsDTO,
    UserContextDTO,
)
from app.core.public_api._access import reads
from app.i18n.service import get_current_lang, get_error_message

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession


def _require_superuser(user: UserContextDTO) -> None:
    """Gate: raise PermissionError if the caller is not a superuser."""
    if not user.is_superuser:
        raise PermissionError(
            get_error_message('superuser_required', get_current_lang())
        )


class CoreAdminAPI:
    """Public Core API namespace for superadmin analytics.

    All methods require a *user* with ``is_superuser=True``.
    """

    @reads
    async def list_org_metrics_async(
        self, db: AsyncSession, *, user: UserContextDTO
    ) -> list[AdminOrgMetricsDTO]:
        """List all organizations with SaaS metrics (members/items/storage/value/activity)."""
        _require_superuser(user)
        from app.services.admin_metrics_service import list_org_metrics_async

        return await list_org_metrics_async(db)

    @reads
    async def get_global_stats_async(
        self, db: AsyncSession, *, user: UserContextDTO
    ) -> GlobalAdminStatsDTO:
        """Global system stats: totals, DAU/WAU, LLM cost, scans."""
        _require_superuser(user)
        from app.services.admin_metrics_service import get_global_admin_stats_async

        return await get_global_admin_stats_async(db)
