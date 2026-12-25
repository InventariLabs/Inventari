"""When each asset is next due under each plan.

A term is one (plan, asset) pair with a due date. Terms are worked out from the
plans and the service log on every read, so an asset added to a plan's category
has its term at once and nothing has to be kept in step.
"""

import calendar
from collections.abc import Collection
from dataclasses import dataclass
from datetime import date, timedelta, tzinfo
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

from ._assets_service import list_all_equipment_assets_async
from ._holder import Holder
from ._inspection_state import FAILED, LatestResult, latest_results_async
from .models import EquipmentInspectionPlan

if TYPE_CHECKING:
    from app.models.item import Item

#: How far ahead a term counts as coming up.
SOON_DAYS = 30


@dataclass(frozen=True)
class Term:
    plan: EquipmentInspectionPlan
    item: 'Item'
    holder: Holder | None
    due_date: date
    #: The latest inspection under this plan failed; the term stays open from
    #: that day until a passing one is recorded.
    failed: bool


def add_months(day: date, months: int) -> date:
    """*day* moved on by whole months, held to the end of a shorter month."""
    index = day.month - 1 + months
    year, month = day.year + index // 12, index % 12 + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def bucket_of(term: Term, today: date) -> str:
    """'overdue', 'soon' or 'later'. A failed term counts as overdue."""
    if term.failed or term.due_date < today:
        return 'overdue'
    if term.due_date <= today + timedelta(days=SOON_DAYS):
        return 'soon'
    return 'later'


def _due_date(
    plan: EquipmentInspectionPlan,
    item: 'Item',
    latest: LatestResult | None,
    zone: tzinfo,
) -> date:
    if latest is not None:
        if latest.result == FAILED:
            return latest.performed_at
        return add_months(latest.performed_at, plan.interval_months)
    # An asset added to the category after the plan was not overdue before it
    # existed.
    if item.created_at > plan.created_at:
        return max(plan.first_due_date, item.created_at.astimezone(zone).date())
    return plan.first_due_date


async def load_terms_async(
    db: AsyncSession, org_id: UUID, *, item_ids: Collection[UUID] | None = None
) -> list[Term]:
    """Every open term, soonest first, optionally of the named assets only.

    Retired and archived assets have none. A failure stays a term even when the
    plan has since stopped covering the asset, so it can still be cleared.
    """
    plans = (
        (
            await db.execute(
                select(EquipmentInspectionPlan).where(
                    EquipmentInspectionPlan.organization_id == org_id
                )
            )
        )
        .scalars()
        .all()
    )
    if not plans:
        return []

    items, holders = await list_all_equipment_assets_async(
        db, org_id, item_ids=item_ids
    )
    assets = {
        item.id: item
        for item in items
        if (item.meta_data or {}).get('equipment', {}).get('equipment_status')
        != 'RETIRED'
    }
    by_category: dict[UUID, set[UUID]] = {}
    for item in assets.values():
        if item.category_id is not None:
            by_category.setdefault(item.category_id, set()).add(item.id)
    results = await latest_results_async(db, org_id, item_ids=item_ids)
    zone = await core_api.organizations.timezone_async(db, org_id)

    terms: list[Term] = []
    for plan in plans:
        covered: set[UUID] = set()
        if plan.item_id is not None:
            covered.add(plan.item_id)
        if plan.category_id is not None:
            covered |= by_category.get(plan.category_id, set())
        covered |= {
            item_id
            for (plan_id, item_id), latest in results.items()
            if plan_id == plan.id and latest.result == FAILED
        }
        for item_id in covered:
            asset = assets.get(item_id)
            if asset is None:
                continue
            latest = results.get((plan.id, item_id))
            terms.append(
                Term(
                    plan=plan,
                    item=asset,
                    holder=holders.get(item_id),
                    due_date=_due_date(plan, asset, latest, zone),
                    failed=latest is not None and latest.result == FAILED,
                )
            )
    terms.sort(
        key=lambda t: (
            t.due_date,
            t.item.name.casefold(),
            t.plan.name.casefold(),
            str(t.item.id),
        )
    )
    return terms
