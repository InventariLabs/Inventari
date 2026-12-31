"""Reading production runs: one, a list, their lines and portions, the month."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, tzinfo
from decimal import Decimal
from uuid import UUID

from sqlalchemy import Select, case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import paginate_async
from app.core.money import quantise
from app.core.public_api import core_api

from .models import MakerRecipe, ProductionOrder, ProductionOrderLine, ProductionPortion


async def get_order(
    db: AsyncSession, organization_id: UUID, order_id: UUID
) -> ProductionOrder | None:
    """Fetch a production order by id, scoped to the organization."""
    result = await db.execute(
        select(ProductionOrder).where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrder.id == order_id,
        )
    )
    return result.scalar_one_or_none()


async def list_lines(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
) -> list[ProductionOrderLine]:
    """Return all ProductionOrderLine rows for a given order, scoped to org."""
    result = await db.execute(
        select(ProductionOrderLine)
        .join(
            ProductionOrder,
            ProductionOrderLine.production_order_id == ProductionOrder.id,
        )
        .where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrderLine.production_order_id == order_id,
        )
    )
    return list(result.scalars().all())


async def list_portions(
    db: AsyncSession, organization_id: UUID, order_id: UUID
) -> list[ProductionPortion]:
    """The portions of a run, in the order they came out."""
    return list(
        (
            await db.scalars(
                select(ProductionPortion)
                .where(
                    ProductionPortion.organization_id == organization_id,
                    ProductionPortion.production_order_id == order_id,
                )
                .order_by(ProductionPortion.made_on, ProductionPortion.created_at)
            )
        ).all()
    )


async def recipe_name(
    db: AsyncSession, organization_id: UUID, recipe_id: UUID | None
) -> str | None:
    """Name of a recipe, ``None`` when there is no recipe."""
    if recipe_id is None:
        return None
    result = await db.execute(
        select(MakerRecipe.name).where(
            MakerRecipe.id == recipe_id,
            MakerRecipe.organization_id == organization_id,
        )
    )
    return result.scalar_one_or_none()


def _in_order(
    stmt: Select[tuple[ProductionOrder]], sort: str
) -> Select[tuple[ProductionOrder]]:
    """The list in its order. ``stage`` is what is being made (longest first),
    then what is planned (soonest day first), then the rest, latest closed first.
    """
    order = ProductionOrder
    if sort == 'oldest':
        return stmt.order_by(order.created_at.asc())
    if sort == 'cost_desc':
        return stmt.order_by(order.total_cost.desc().nullslast())
    if sort != 'stage':
        return stmt.order_by(order.created_at.desc())
    return stmt.order_by(
        case(
            (order.status == 'IN_PROGRESS', 0),
            (order.status == 'DRAFT', 1),
            (order.status == 'COMPLETED', 2),
            else_=3,
        ),
        case((order.status == 'IN_PROGRESS', order.started_on)),
        case((order.status == 'DRAFT', order.production_date)).nullslast(),
        func.coalesce(order.completed_at, order.created_at).desc(),
        order.id,
    )


async def list_orders(
    db: AsyncSession,
    organization_id: UUID,
    output_template_id: UUID | None = None,
    status: str | None = None,
    *,
    sort: str = 'newest',
    date_from: date | None = None,
    date_to: date | None = None,
    planned_from: date | None = None,
    planned_to: date | None = None,
    offset: int = 0,
    limit: int = 50,
) -> tuple[list[ProductionOrder], int]:
    """List production orders with optional filters, sorting, and pagination.

    ``sort`` is one of: newest, oldest, cost_desc, stage. ``date_from`` /
    ``date_to`` apply to ``created_at``: whole days on the organization's clock,
    inclusive.
    ``planned_from`` / ``planned_to`` bound ``production_date``, so a run with no
    planned day is in no such period.
    """
    base_where = [ProductionOrder.organization_id == organization_id]
    if output_template_id is not None:
        base_where.append(ProductionOrder.output_template_id == output_template_id)
    if status is not None:
        base_where.append(ProductionOrder.status == status)
    if date_from is not None or date_to is not None:
        tz = await core_api.organizations.timezone_async(db, organization_id)
        # The calendar's own ends set no bound: an instant beyond them cannot be
        # stated.
        if date_from is not None and date_from > date.min:
            start = datetime.combine(date_from, time.min, tzinfo=tz)
            base_where.append(ProductionOrder.created_at >= start)
        if date_to is not None and date_to < date.max:
            end = datetime.combine(date_to + timedelta(days=1), time.min, tzinfo=tz)
            base_where.append(ProductionOrder.created_at < end)
    if planned_from is not None:
        base_where.append(ProductionOrder.production_date >= planned_from)
    if planned_to is not None:
        base_where.append(ProductionOrder.production_date <= planned_to)

    stmt = _in_order(select(ProductionOrder).where(*base_where), sort)

    return await paginate_async(db, stmt, limit=limit, offset=offset)


@dataclass
class _MonthBucket:
    result: Decimal = Decimal('0')
    orders: int = 0
    overproduced_orders: int = 0
    #: Runs that state no result because an ingredient they took had no cost,
    #: and the ingredients that lacked one.
    unpriced_runs: set[UUID] = field(default_factory=set)
    unpriced_templates: set[UUID] = field(default_factory=set)


async def monthly_result(
    db: AsyncSession,
    organization_id: UUID,
    months: int = 6,
) -> list[dict[str, str | Decimal | int | list[str]]]:
    """The financial result per calendar month, oldest to newest.

    A month sums ``result_per_unit × actual_qty`` (else ``planned_qty``) of the
    COMPLETED orders with a result snapshot. Months without any are included.
    """
    # Months follow the organization's calendar, not the server's.
    tz = await core_api.organizations.timezone_async(db, organization_id)
    today = await core_api.organizations.today_async(db, organization_id)
    first_day = today.replace(day=1)
    year, month = first_day.year, first_day.month
    for _ in range(months - 1):
        month -= 1
        if month == 0:
            month = 12
            year -= 1
    start = datetime.combine(date(year, month, 1), datetime.min.time(), tzinfo=tz)

    result = await db.execute(
        select(
            ProductionOrder.completed_at,
            ProductionOrder.result_per_unit,
            ProductionOrder.actual_qty,
            ProductionOrder.planned_qty,
            ProductionOrder.overproduced,
        ).where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrder.status == 'COMPLETED',
            ProductionOrder.completed_at.is_not(None),
            ProductionOrder.completed_at >= start,
            ProductionOrder.result_per_unit.is_not(None),
        )
    )
    rows = result.all()

    buckets: dict[str, _MonthBucket] = {}
    cur_year, cur_month = year, month
    for _ in range(months):
        key = f'{cur_year:04d}-{cur_month:02d}'
        buckets[key] = _MonthBucket()
        cur_month += 1
        if cur_month == 13:
            cur_month = 1
            cur_year += 1

    for row in rows:
        completed_at = row.completed_at.astimezone(tz)
        key = f'{completed_at.year:04d}-{completed_at.month:02d}'
        bucket = buckets.setdefault(key, _MonthBucket())
        effective_qty = row.actual_qty or row.planned_qty
        if effective_qty and effective_qty > 0:
            bucket.result += row.result_per_unit * effective_qty
        bucket.orders += 1
        if row.overproduced:
            bucket.overproduced_orders += 1

    names = await _bucket_unpriced_runs(db, organization_id, start, tz, buckets)

    return [
        {
            'month': key,
            'result': quantise(value.result),
            'orders': value.orders,
            'overproduced_orders': value.overproduced_orders,
            'unpriced_orders': len(value.unpriced_runs),
            'unpriced_ingredients': sorted(
                names[template_id]
                for template_id in value.unpriced_templates
                if template_id in names
            ),
        }
        for key, value in sorted(buckets.items())
    ]


async def _bucket_unpriced_runs(
    db: AsyncSession,
    organization_id: UUID,
    start: datetime,
    tz: tzinfo,
    buckets: dict[str, _MonthBucket],
) -> dict[UUID, str]:
    """File into *buckets* the runs a missing price keeps out of the result.

    A run priced for sale states no result when an ingredient it took had no
    cost. The month says how many such runs there were and what they lacked,
    or it would read as a month with nothing made. Returns the ingredients'
    names.
    """
    rows = await db.execute(
        select(
            ProductionOrder.completed_at,
            ProductionOrder.id,
            ProductionOrderLine.child_template_id,
        )
        .join(
            ProductionOrderLine,
            ProductionOrderLine.production_order_id == ProductionOrder.id,
        )
        .where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrder.status == 'COMPLETED',
            ProductionOrder.completed_at.is_not(None),
            ProductionOrder.completed_at >= start,
            ProductionOrder.result_per_unit.is_(None),
            ProductionOrder.reference_price_snapshot.is_not(None),
            ProductionOrderLine.unit_cost_snapshot.is_(None),
            ProductionOrderLine.consumed_qty > 0,
        )
    )
    templates: set[UUID] = set()
    for completed_at, order_id, template_id in rows.all():
        local = completed_at.astimezone(tz)
        bucket = buckets.setdefault(
            f'{local.year:04d}-{local.month:02d}', _MonthBucket()
        )
        bucket.unpriced_runs.add(order_id)
        if template_id is not None:
            bucket.unpriced_templates.add(template_id)
            templates.add(template_id)
    if not templates:
        return {}
    found = await core_api.product_templates.get_many_async(
        db, organization_id, list(templates)
    )
    return {template_id: template.name for template_id, template in found.items()}
