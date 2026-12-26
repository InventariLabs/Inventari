"""Public Core API namespace for analytics read-models.

Organization-scoped, domain-neutral aggregates over :mod:`app.services.analytics`, and a
few lookup reads a module's screens ask for by many ids at once. Read-only.

Read-models that may be stale (overview, rotation, forecast) are cached for 300 s
through :func:`cache_get_or_set`. ``reconciliation`` is not cached: drift must be fresh.

The audit journal's writer invalidates the organization's cached entries
(``cache_invalidate_org_queries``), so a journalled write to the aggregated records
drops the cached answers. Entries about things none of these models reads (access to the
organization, somebody's own recipe or shopping list) skip the invalidation:
``_ANALYTICS_NEUTRAL_TARGETS`` in ``app/services/audit_service``. A cached read-model
that reads one of those must take its target out of that set;
``tests/integration/test_stats_cache_invalidation.py`` guards it.
"""

from __future__ import annotations

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cache import cache_get_or_set, org_query_key
from app.core.contracts import (
    ActivityDTO,
    CategoryStatsDTO,
    ConsumptionStatsDTO,
    CostSummaryDTO,
    DocumentReservationHoldDTO,
    ExpenseForecastDTO,
    ExpiryBucketDTO,
    LowStockProductDTO,
    OftenUsedProductDTO,
    OverviewDTO,
    PreviousMeasurementDTO,
    ReconciliationDTO,
    RotationAnalysisDTO,
    StorageStatsDTO,
)
from app.core.public_api._access import reads
from app.services.analytics.dashboard import count_hidden_from_general_lists_async

_ANALYTICS_CACHE_TTL_SECONDS = 300


class CoreQueriesAPI:
    """Public Core API namespace for analytics read-models."""

    @reads
    async def get_overview_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> OverviewDTO:
        """High-level inventory health snapshot for an organization.

        Cached for 300 s.
        """
        from app.services.analytics.overview import get_overview_async as _get

        async def _factory() -> OverviewDTO:
            return await _get(db, organization_id)

        return await cache_get_or_set(  # type: ignore[no-any-return]
            await org_query_key(organization_id, 'overview'),
            ttl=_ANALYTICS_CACHE_TTL_SECONDS,
            factory=_factory,
            deserializer=OverviewDTO.model_validate_json,
        )

    @reads
    async def get_low_stock_products_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        limit: int = 100,
        exclude_module_contexts: bool = False,
        offset: int = 0,
    ) -> list[LowStockProductDTO]:
        """The products the overview's ``low_stock`` number counts, emptiest first.

        Same query as the number, so list and figure agree. Not cached.
        ``exclude_module_contexts`` is the item list's own filter.
        """
        from app.services.items.low_stock import low_stock_products_async

        return await low_stock_products_async(
            db, organization_id, limit, exclude_module_contexts, offset
        )

    @reads
    async def count_low_stock_products_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        exclude_module_contexts: bool = False,
    ) -> int:
        """How many products :meth:`get_low_stock_products_async` pages through."""
        from app.services.items.low_stock import (
            claimed_tags_for,
            low_stock_count_async,
        )

        return await low_stock_count_async(
            db, organization_id, claimed_tags_for(exclude_module_contexts)
        )

    @reads
    async def get_stats_by_storage_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> list[StorageStatsDTO]:
        """Item counts and expiry aggregates per storage location."""
        from app.services.analytics.dashboard import get_stats_by_storage_async as _get

        return await _get(db, organization_id)

    @reads
    async def get_stats_by_category_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> list[CategoryStatsDTO]:
        """Item counts and stock value aggregated per category."""
        from app.services.analytics.dashboard import get_stats_by_category_async as _get

        return await _get(db, organization_id)

    @reads
    async def get_expiry_forecast_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> list[ExpiryBucketDTO]:
        """Six time-bucketed expiry counts for an organization."""
        from app.services.analytics.dashboard import get_expiry_forecast_async as _get

        return await _get(db, organization_id)

    @reads
    async def count_hidden_from_general_lists_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        hidden_tags: set[str] | None,
    ) -> tuple[int, int]:
        """``(places, records)`` of stock a general list leaves out.

        *hidden_tags* is ``module_sdk.hidden_module_tags_async``.
        """
        return await count_hidden_from_general_lists_async(
            db, organization_id, hidden_tags
        )

    @reads
    async def get_recent_activity_async(
        self, db: AsyncSession, organization_id: UUID, *, limit: int = 10
    ) -> list[ActivityDTO]:
        """Recent ItemHistory entries with item and user names."""
        from app.services.analytics.dashboard import get_recent_activity_async as _get

        return await _get(db, organization_id, limit)

    @reads
    async def get_consumption_stats_async(
        self, db: AsyncSession, organization_id: UUID, *, days: int = 30
    ) -> ConsumptionStatsDTO:
        """Usage and disposal aggregates over a time window."""
        from app.services.analytics.consumption import (
            get_consumption_stats_async as _get,
        )

        return await _get(db, organization_id, days)

    @reads
    async def list_often_used_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        days: int = 30,
        min_uses: int = 3,
    ) -> list[OftenUsedProductDTO]:
        """Products used at least *min_uses* times in the last *days* days
        that no record holds any more, most used first."""
        from app.services.analytics.often_used import list_often_used_async as _get

        return await _get(db, organization_id, days, min_uses)

    @reads
    async def get_cost_summary_async(
        self, db: AsyncSession, organization_id: UUID, *, period: str = 'month'
    ) -> CostSummaryDTO:
        """Cost analysis: spent, wasted, trends, savings opportunities."""
        from app.services.analytics.cost import get_cost_summary_async as _get

        return await _get(db, organization_id, period)

    @reads
    async def get_rotation_analysis_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> RotationAnalysisDTO:
        """Inventory rotation metrics: age, slow movers, dead stock.

        Cached for 300 s.
        """
        from app.services.analytics.rotation import (
            get_rotation_analysis_async as _get,
        )

        async def _factory() -> RotationAnalysisDTO:
            return await _get(db, organization_id)

        return await cache_get_or_set(  # type: ignore[no-any-return]
            await org_query_key(organization_id, 'rotation'),
            ttl=_ANALYTICS_CACHE_TTL_SECONDS,
            factory=_factory,
            deserializer=RotationAnalysisDTO.model_validate_json,
        )

    @reads
    async def get_reconciliation_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> ReconciliationDTO:
        """The shelf against the movement ledger and against the cost layers."""
        from app.services.analytics.reconciliation import (
            get_reconciliation_async as _get,
        )

        return await _get(db, organization_id)

    @reads
    async def get_reconciliation_previous_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> PreviousMeasurementDTO | None:
        """What the previous scheduled reconciliation pass measured.

        The record the job's drift warning compares against. ``None`` before the first
        pass runs.
        """
        from app.services.reconciliation_job import read_previous_measurement_async

        return await read_previous_measurement_async(db, organization_id)

    @reads
    async def get_expense_forecast_async(
        self, db: AsyncSession, organization_id: UUID, *, period: str = 'month'
    ) -> ExpenseForecastDTO:
        """Predicted future spending derived from historical purchase trends.

        Cached per (org, period) for 300 s.
        """
        from app.services.analytics.forecast import (
            get_expense_forecast_async as _get,
        )

        async def _factory() -> ExpenseForecastDTO:
            return await _get(db, organization_id, period)

        return await cache_get_or_set(  # type: ignore[no-any-return]
            await org_query_key(organization_id, f'forecast:{period}'),
            ttl=_ANALYTICS_CACHE_TTL_SECONDS,
            factory=_factory,
            deserializer=ExpenseForecastDTO.model_validate_json,
        )

    @reads
    async def get_partner_display_names_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        partner_ids: Iterable[UUID],
    ) -> dict[UUID, str]:
        """The display name of each partner these ids name, asked in one read.

        Deactivated partners are included: the name a document was filed under still has
        to print. An id of another organization or of a deleted partner is absent, so
        the caller falls back to the name it froze with the row.
        """
        from app.services.partner_service import (
            display_names_by_ids_async as _display_names,
        )

        return await _display_names(db, organization_id, partner_ids)

    @reads
    async def get_storage_display_names_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        storage_ids: Iterable[UUID],
    ) -> dict[UUID, str]:
        """The name of each shelf these ids name, asked in one read.

        Archived shelves are included: a document filed at one still prints where it
        went. An id of another organization or of a deleted place is absent, so the
        caller keeps its fallback.
        """
        from app.services.storage._queries import (
            display_names_by_ids_async as _display_names,
        )

        return await _display_names(db, organization_id, storage_ids)

    @reads
    async def get_reservations_held_by_documents_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        document_ids: Iterable[UUID],
    ) -> list[DocumentReservationHoldDTO]:
        """Reservations held by each of these documents, per product and shelf.

        One summed row per document and group of stock it holds, with the product, its
        unit and the shelf named. The document's own number and date stay with the
        module that owns the document.
        """
        from app.services._stock_reservation import (
            reservation_holds_by_documents_async as _holds,
        )

        return await _holds(db, organization_id, document_ids)
