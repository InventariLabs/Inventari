"""Consumption (usage + disposal) read-model.

Quantities come from ItemHistory, which records every such event with or without
a product template (``outflows``). Values come from the valuation ledger, which
prices an outflow once, when it happens (``_outflow_value``).
"""

from __future__ import annotations

from collections.abc import Sequence
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    CategoryConsumptionDTO,
    ConsumptionItemDTO,
    ConsumptionStatsDTO,
)
from app.core.db_utils import in_ids
from app.core.logging import get_logger
from app.core.module_ownership import general_rows, hidden_module_tags_async
from app.models import Category, Item, ItemHistory
from app.models.item_history import CONSUMPTION_ACTIONS, DISPOSAL_ACTIONS
from app.services.analytics._outflow_value import (
    consumed_value_by_item_async,
    outflow_cost_by_item_async,
    window_is_valued_async,
)
from app.services.storage._queries import list_storage_ids_async

from ._common import UNCATEGORIZED, org_window_start_async, rounded
from .outflows import left_as, outflow_action, outflow_quantity
from .waste import waste_report_async

logger = get_logger(__name__)

# The query is filtered to the mapping's actions, so widening the filter cannot
# widen what the mapping claims to know.
_KIND_OF_ACTION: dict[str, str] = {
    **dict.fromkeys(CONSUMPTION_ACTIONS, 'consumed'),
    **dict.fromkeys(DISPOSAL_ACTIONS, 'wasted'),
}
_QUERIED_ACTIONS: tuple[str, ...] = tuple(_KIND_OF_ACTION)


def _top_ten(
    by_product: dict[str, dict[str, Any]], measure: str
) -> list[dict[str, Any]]:
    """The ten products largest by *measure*, ties broken by name.

    The lines come out of a ``GROUP BY`` in no order, so without a total order
    the tenth place could change between readings.
    """
    return sorted(
        by_product.values(),
        key=lambda line: (-line[measure], line['name'].casefold(), line['name']),
    )[:10]


def _by_category(by_product: dict[str, dict[str, Any]]) -> list[CategoryConsumptionDTO]:
    """The product lines rolled up per category, ranked by value, then name.

    Only value compares categories: a summed quantity adds kilograms to pieces.
    """
    lines: dict[tuple[str, str | None], dict[str, Any]] = {}
    for product in by_product.values():
        key = (product['category'], product['category_code'])
        line = lines.setdefault(
            key,
            {
                'category': key[0],
                'category_code': key[1],
                'total_quantity': 0.0,
                'total_value': Decimal('0'),
            },
        )
        line['total_quantity'] += product['quantity']
        line['total_value'] += product['value']
    ranked = sorted(
        lines.values(),
        key=lambda line: (
            -line['total_value'],
            line['category'].casefold(),
            line['category'],
        ),
    )
    return [
        CategoryConsumptionDTO(**{**line, 'total_value': rounded(line['total_value'])})
        for line in ranked
    ]


async def get_consumption_stats_async(
    db: AsyncSession, organization_id: UUID, days: int = 30
) -> ConsumptionStatsDTO:
    """Usage and disposal aggregates over the last ``days`` days."""
    storage_ids = await list_storage_ids_async(db, organization_id)
    if not storage_ids:
        return ConsumptionStatsDTO(
            most_consumed=[],
            most_wasted=[],
            waste_event_rate=0.0,
            total_consumed_value=0.0,
            total_wasted_value=0.0,
            consumption_by_category=[],
        )

    date_from = await org_window_start_async(db, organization_id, days)
    # A vertical module's records stay out unless the organization shows module data.
    hidden = await hidden_module_tags_async(db, organization_id)

    # One line per record and kind, summed in SQL. A use or disposal says its
    # quantity as ``qty``, a deletion as what the record held; a row without it
    # adds nothing but still counts as an event.
    #
    # The organization filter lets the window use
    # ``ix_item_history_org_action_created``.
    events = (
        select(
            outflow_action().label('action'),
            ItemHistory.item_id,
            outflow_quantity().label('quantity'),
        )
        .where(
            ItemHistory.organization_id == organization_id,
            left_as(_QUERIED_ACTIONS),
            ItemHistory.created_at >= date_from,
        )
        .subquery()
    )
    quantity = func.coalesce(func.sum(events.c.quantity), 0.0)
    rows = (
        await db.execute(
            select(
                events.c.action,
                events.c.item_id,
                Item.name,
                Category.name.label('category_name'),
                Category.code.label('category_code'),
                quantity.label('quantity'),
                func.count().label('events'),
            )
            .join(Item, events.c.item_id == Item.id)
            .outerjoin(Category, Item.category_id == Category.id)
            .where(
                in_ids(Item.storage_location_id, storage_ids),
                general_rows(hidden),
            )
            .group_by(
                events.c.action,
                events.c.item_id,
                Item.name,
                Category.name,
                Category.code,
            )
        )
    ).all()

    # The mapping, not the WHERE clause, decides a line's kind; one it cannot
    # name is left out and logged.
    by_kind: dict[str, list[Any]] = {'consumed': [], 'wasted': []}
    skipped: dict[str, int] = {}
    for row in rows:
        kind = _KIND_OF_ACTION.get(row.action)
        if kind is None:
            skipped[row.action] = skipped.get(row.action, 0) + row.events
            continue
        if kind == 'wasted' and Decimal(str(row.quantity or 0)) <= 0:
            # A write-off its undo reversed nets to nothing: not a disposal to
            # name or count.
            continue
        by_kind[kind].append(row)
    if skipped:
        logger.warning(
            'consumption report skipped history rows it cannot name: %s', skipped
        )

    # The ledger, once per report rather than once per row.
    consumed_value = await consumed_value_by_item_async(db, organization_id, date_from)
    wasted_cost = await outflow_cost_by_item_async(
        db, organization_id, date_from, DISPOSAL_ACTIONS
    )
    wasted_value = {item_id: value for item_id, (value, _) in wasted_cost.items()}

    def _aggregate(
        rows: Sequence[Any], value_by_item: dict[UUID, Decimal]
    ) -> tuple[dict[str, dict[str, Any]], Decimal, int]:
        """Roll the per-record lines up per product, with the ledger's value.

        A record's value is added once: the ledger already summed all its
        outflows in the window, and it may appear on several lines.
        """
        by_product: dict[str, dict[str, Any]] = {}
        counted: set[Any] = set()
        total = Decimal('0')
        events = 0
        for record in rows:
            name = record.name
            by_product.setdefault(
                name,
                {
                    'name': name,
                    'category': record.category_name or UNCATEGORIZED,
                    'category_code': record.category_code,
                    'quantity': 0.0,
                    'value': Decimal('0'),
                },
            )
            by_product[name]['quantity'] += float(record.quantity)
            events += record.events
            if record.item_id not in counted:
                counted.add(record.item_id)
                value = value_by_item.get(record.item_id, Decimal('0'))
                by_product[name]['value'] += value
                total += value
        return by_product, total, events

    consumed_by_product, total_consumed_value, consumed_events = _aggregate(
        by_kind['consumed'], consumed_value
    )
    wasted_by_product, total_wasted_value, wasted_events = _aggregate(
        by_kind['wasted'], wasted_value
    )

    most_consumed = _top_ten(consumed_by_product, 'quantity')
    most_wasted = _top_ten(wasted_by_product, 'value')

    total_events = consumed_events + wasted_events
    waste_event_rate = wasted_events / total_events if total_events > 0 else 0.0

    # Zero and unknown differ: outflows from before the ledger kept their value
    # cannot be priced.
    valued = await window_is_valued_async(db, organization_id, date_from)

    return ConsumptionStatsDTO(
        most_consumed=[
            ConsumptionItemDTO(**{**item, 'value': rounded(item['value'])})
            for item in most_consumed
        ],
        most_wasted=[
            ConsumptionItemDTO(**{**item, 'value': rounded(item['value'])})
            for item in most_wasted
        ],
        waste_event_rate=waste_event_rate,
        total_consumed_value=rounded(total_consumed_value) if valued else None,
        total_wasted_value=rounded(total_wasted_value) if valued else None,
        consumption_by_category=_by_category(consumed_by_product),
        waste=await waste_report_async(
            db, organization_id, by_kind['wasted'], wasted_cost
        ),
    )
