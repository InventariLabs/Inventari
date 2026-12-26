"""Export-enricher registry, so Core's XLSX export never imports a module.

Modules register callables for their own columns at import time. A missing or
failing enricher is skipped, so a module cannot break the export.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING

from app.core.logging import get_logger

if TYPE_CHECKING:
    from uuid import UUID

    from sqlalchemy.ext.asyncio import AsyncSession

logger = get_logger(__name__)

#: Returns ``{item_id: {column_name: value}}`` for one organization's rows.
ExportEnricherFn = Callable[
    ['AsyncSession', 'UUID'], Awaitable[dict['UUID', dict[str, object]]]
]

_enrichers: dict[str, ExportEnricherFn] = {}


def register_export_enricher(module_name: str, fn: ExportEnricherFn) -> None:
    """Register an enricher (called by the owning module at import time)."""
    _enrichers[module_name] = fn


async def enrich_export_rows(
    db: AsyncSession, organization_id: UUID, enabled_modules: list[str]
) -> dict[UUID, dict[str, object]]:
    """Run every registered enricher whose module is enabled for the org.

    Returns the merged map; later enrichers win a key collision. A failing one
    is logged and skipped.
    """
    merged: dict[UUID, dict[str, object]] = {}
    for module_name, fn in _enrichers.items():
        if module_name not in enabled_modules:
            continue
        try:
            result = await fn(db, organization_id)
        except Exception:  # a module enricher must not break the export
            logger.exception(
                'Export enricher %s failed for org %s', module_name, organization_id
            )
            continue
        if not result:
            continue
        for item_id, columns in result.items():
            merged.setdefault(item_id, {}).update(columns)
    return merged
