"""Inspection plans, the due list and the recording of inspections."""

from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, CategoryDTO
from app.core.db_utils import acquire_advisory_lock, get_org_owned_or_404_async
from app.core.exceptions import NotFoundException, ServiceRejectionError
from app.core.interceptors import InterceptorError
from app.core.public_api import core_api
from app.i18n.service import get_current_lang

from . import attachment_service
from ._assets_service import get_asset_async, list_matching_asset_ids_async
from ._holder import PLACE
from ._inspection_state import sync_use_state_async
from ._inspection_terms import Term, bucket_of, load_terms_async
from ._schemas_inspection import (
    InspectionEntryError,
    InspectionPlanInput,
    InspectionPlanRow,
    InspectionRecord,
    InspectionRecordResult,
    InspectionTerm,
    InspectionTermCounts,
    InspectionTermPage,
)
from ._unit_identity import audit_identity, unit_identifiers
from .bulk_service import row_error
from .models import EquipmentInspectionPlan, EquipmentMaintenanceLog
from .services import _log_item_history

#: A selection is read off one screen of the list; a longer one is a mistake.
MAX_ENTRIES = 500


@dataclass(frozen=True)
class UploadedPaper:
    content: bytes
    name: str
    content_type: str


async def _plan_categories(
    db: AsyncSession, org_id: UUID, plans: Iterable[EquipmentInspectionPlan]
) -> dict[UUID, CategoryDTO]:
    """The categories the plans cover, by id."""
    found: dict[UUID, CategoryDTO] = {}
    for category_id in {p.category_id for p in plans if p.category_id}:
        category = await core_api.categories.get_by_id_async(db, org_id, category_id)
        if category is not None:
            found[category_id] = category
    return found


def _term_schema(
    term: Term, today: date, categories: dict[UUID, CategoryDTO]
) -> InspectionTerm:
    item, plan, holder = term.item, term.plan, term.holder
    place = holder if holder is not None and holder.kind == PLACE else None
    serial, asset_tag = unit_identifiers(item)
    home = item.storage_location
    category = categories.get(plan.category_id) if plan.category_id else None
    return InspectionTerm(
        plan_id=plan.id,
        plan_name=plan.name,
        plan_category_id=plan.category_id,
        plan_category_name=category.name if category else None,
        plan_category_code=category.code if category else None,
        interval_months=plan.interval_months,
        usual_performer=plan.usual_performer,
        item_id=item.id,
        item_name=item.name,
        serial_number=serial,
        asset_tag=asset_tag,
        status=(item.meta_data or {}).get('equipment', {}).get('equipment_status'),
        location_id=place.place_id if place else item.location_id,
        location_name=place.name if place else (home.name if home else None),
        due_date=term.due_date,
        days_left=(term.due_date - today).days,
        failed=term.failed,
    )


async def list_terms_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    search: str | None,
    category_id: UUID | None,
    item_id: UUID | None,
    bucket: str | None,
    limit: int,
    offset: int,
) -> InspectionTermPage:
    today = await core_api.organizations.today_async(db, org_id)
    terms = await load_terms_async(db, org_id, item_ids=[item_id] if item_id else None)
    if category_id is not None:
        terms = [t for t in terms if t.item.category_id == category_id]
    if search:
        # The asset is matched as the asset list matches it; the plan by name.
        matching = set(await list_matching_asset_ids_async(db, org_id, search=search))
        needle = search.casefold()
        terms = [
            t
            for t in terms
            if t.item.id in matching or needle in t.plan.name.casefold()
        ]
    buckets = Counter(bucket_of(t, today) for t in terms)
    counts = InspectionTermCounts(
        all=len(terms),
        overdue=buckets['overdue'],
        soon=buckets['soon'],
        later=buckets['later'],
    )
    if bucket is not None:
        terms = [t for t in terms if bucket_of(t, today) == bucket]
    page = terms[offset : offset + limit]
    categories = await _plan_categories(db, org_id, (t.plan for t in page))
    return InspectionTermPage(
        items=[_term_schema(t, today, categories) for t in page],
        total=len(terms),
        limit=limit,
        offset=offset,
        has_more=offset + limit < len(terms),
        counts=counts,
    )


async def _plan_rows(
    db: AsyncSession, org_id: UUID, plans: Sequence[EquipmentInspectionPlan]
) -> list[InspectionPlanRow]:
    today = await core_api.organizations.today_async(db, org_id)
    terms = await load_terms_async(db, org_id)
    by_plan: dict[UUID, list[Term]] = {}
    for term in terms:
        by_plan.setdefault(term.plan.id, []).append(term)
    categories = await _plan_categories(db, org_id, plans)
    rows: list[InspectionPlanRow] = []
    for plan in plans:
        # ``load_terms_async`` sorts soonest first.
        mine = by_plan.get(plan.id, [])
        category = categories.get(plan.category_id) if plan.category_id else None
        item = (
            await get_asset_async(db, org_id, plan.item_id, include_archived=True)
            if plan.item_id
            else None
        )
        rows.append(
            InspectionPlanRow(
                id=plan.id,
                name=plan.name,
                category_id=plan.category_id,
                category_name=category.name if category else None,
                category_code=category.code if category else None,
                item_id=plan.item_id,
                item_name=item.name if item else None,
                item_serial_number=unit_identifiers(item)[0],
                interval_months=plan.interval_months,
                first_due_date=plan.first_due_date,
                reminder_days=plan.reminder_days,
                usual_performer=plan.usual_performer,
                asset_count=sum(
                    1
                    for t in mine
                    if plan.item_id or t.item.category_id == plan.category_id
                ),
                next_due_date=mine[0].due_date if mine else None,
                next_days_left=(mine[0].due_date - today).days if mine else None,
                next_failed=mine[0].failed if mine else False,
            )
        )
    return rows


async def list_plans_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    search: str | None,
    category_id: UUID | None,
) -> list[InspectionPlanRow]:
    """Every plan, the one due soonest first."""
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
    rows = await _plan_rows(db, org_id, plans)
    if search:
        needle = search.casefold()
        rows = [r for r in rows if needle in r.name.casefold()]
    if category_id is not None:
        # A plan of one asset belongs to that asset's category.
        kept: list[InspectionPlanRow] = []
        for row in rows:
            owner = row.category_id
            if row.item_id is not None:
                item = await get_asset_async(db, org_id, row.item_id)
                owner = item.category_id if item else None
            if owner == category_id:
                kept.append(row)
        rows = kept
    rows.sort(
        key=lambda r: (
            r.next_due_date is None,
            r.next_due_date or date.max,
            r.name.casefold(),
        )
    )
    return rows


async def _check_target(
    db: AsyncSession, org_id: UUID, data: InspectionPlanInput
) -> None:
    if (data.category_id is None) == (data.item_id is None):
        raise ServiceRejectionError('equipment_inspection_plan_target')
    if data.category_id is not None:
        if (
            await core_api.categories.get_by_id_async(db, org_id, data.category_id)
            is None
        ):
            raise ServiceRejectionError('category_not_found')
    elif (
        data.item_id is None or await get_asset_async(db, org_id, data.item_id) is None
    ):
        raise NotFoundException('item', get_current_lang())


def _plan_snapshot(plan: EquipmentInspectionPlan) -> dict[str, object]:
    return {
        'name': plan.name,
        'category_id': str(plan.category_id) if plan.category_id else None,
        'item_id': str(plan.item_id) if plan.item_id else None,
        'interval_months': plan.interval_months,
        'first_due_date': plan.first_due_date.isoformat(),
        'reminder_days': plan.reminder_days,
        'usual_performer': plan.usual_performer,
    }


def _fill_plan(plan: EquipmentInspectionPlan, data: InspectionPlanInput) -> None:
    plan.name = data.name
    plan.category_id = data.category_id
    plan.item_id = data.item_id
    plan.interval_months = data.interval_months
    plan.first_due_date = data.first_due_date
    plan.reminder_days = data.reminder_days
    plan.usual_performer = data.usual_performer or None


async def create_plan_async(
    db: AsyncSession, org_id: UUID, data: InspectionPlanInput, user_id: UUID
) -> InspectionPlanRow:
    await _check_target(db, org_id, data)
    plan = EquipmentInspectionPlan(organization_id=org_id, created_by=user_id)
    _fill_plan(plan, data)
    db.add(plan)
    await db.flush()
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.EQUIPMENT_INSPECTION_PLAN,
        target_id=plan.id,
        snapshot=_plan_snapshot(plan),
    )
    await db.refresh(plan)
    return (await _plan_rows(db, org_id, [plan]))[0]


async def update_plan_async(
    db: AsyncSession,
    org_id: UUID,
    plan_id: UUID,
    data: InspectionPlanInput,
    user_id: UUID,
) -> InspectionPlanRow:
    plan = await get_org_owned_or_404_async(
        db,
        EquipmentInspectionPlan,
        plan_id,
        org_id,
        resource='inspection_plan',
    )
    await _check_target(db, org_id, data)
    before = _plan_snapshot(plan)
    _fill_plan(plan, data)
    await db.flush()
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.EQUIPMENT_INSPECTION_PLAN,
        target_id=plan.id,
        snapshot={'name': plan.name, 'before': before, 'after': _plan_snapshot(plan)},
    )
    await db.refresh(plan)
    return (await _plan_rows(db, org_id, [plan]))[0]


async def refuse_a_future_date_async(
    db: AsyncSession, org_id: UUID, performed_at: date
) -> None:
    """An inspection counts from the day it was done, which cannot be ahead."""
    if performed_at > await core_api.organizations.today_async(db, org_id):
        raise ServiceRejectionError('equipment_inspection_date_in_future')


def split_cost(total: Decimal, parts: int) -> list[Decimal]:
    """*total* in *parts* shares, equal to the cent, adding up to *total*."""
    each, left_over = divmod(int(total.scaleb(2)), parts)
    return [
        Decimal(each + (1 if index < left_over else 0)).scaleb(-2)
        for index in range(parts)
    ]


async def _already_recorded(
    db: AsyncSession, org_id: UUID, record_key: UUID, plan_id: UUID, item_id: UUID
) -> bool:
    found = await db.scalar(
        select(EquipmentMaintenanceLog.id).where(
            EquipmentMaintenanceLog.organization_id == org_id,
            EquipmentMaintenanceLog.record_key == record_key,
            EquipmentMaintenanceLog.plan_id == plan_id,
            EquipmentMaintenanceLog.item_id == item_id,
        )
    )
    return found is not None


async def _record_one(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    data: InspectionRecord,
    *,
    plan_id: UUID,
    item_id: UUID,
    cost: Decimal | None,
    paper: UploadedPaper | None,
) -> None:
    item = await get_asset_async(db, org_id, item_id)
    if item is None:
        raise NotFoundException('item', get_current_lang())
    terms = await load_terms_async(db, org_id, item_ids=[item_id])
    plan = next((t.plan for t in terms if t.plan.id == plan_id), None)
    if plan is None:
        raise ServiceRejectionError('equipment_inspection_no_term', asset=item.name)

    attachment_id: UUID | None = None
    if paper is not None:
        attachment = await attachment_service.upload_attachment(
            db,
            org_id,
            item_id,
            user_id,
            file_content=paper.content,
            original_name=paper.name,
            content_type=paper.content_type,
            file_type='OTHER',
        )
        attachment_id = attachment.id

    log = EquipmentMaintenanceLog(
        organization_id=org_id,
        item_id=item_id,
        maintenance_type='INSPECTION',
        title=plan.name,
        description=data.note or None,
        cost=cost,
        currency=data.currency if cost is not None else None,
        performed_at=data.performed_at,
        performed_by=data.performed_by or None,
        plan_id=plan.id,
        inspection_result=data.result,
        attachment_id=attachment_id,
        record_key=data.record_key,
        created_by=user_id,
    )
    db.add(log)
    await _log_item_history(
        db,
        item_id,
        org_id,
        user_id,
        'MAINTENANCE',
        {
            'type': 'INSPECTION',
            'title': plan.name,
            'result': data.result,
            'cost': float(cost) if cost is not None else None,
        },
    )
    await db.flush()
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.EQUIPMENT_MAINTENANCE,
        target_id=log.id,
        snapshot={
            **audit_identity(item),
            'item_id': str(item_id),
            'item_name': item.name,
            'maintenance_type': 'INSPECTION',
            'title': plan.name,
            'inspection_result': data.result,
            'cost': str(cost) if cost is not None else None,
            'currency': log.currency,
            'performed_at': data.performed_at.isoformat(),
        },
    )
    await db.flush()
    await sync_use_state_async(db, org_id, item_id, user_id)


async def record_inspection_async(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    data: InspectionRecord,
    entries: list[tuple[UUID, UUID]],
    paper: UploadedPaper | None = None,
) -> InspectionRecordResult:
    """Record one visit against each ``(plan_id, item_id)`` of *entries*.

    Each entry is saved or refused on its own, and one already saved under the
    same ``record_key`` counts as done, so the same form can be sent again.
    """
    await refuse_a_future_date_async(db, org_id, data.performed_at)
    entries = list(dict.fromkeys(entries))
    if not entries:
        raise ServiceRejectionError('field_required')
    if len(entries) > MAX_ENTRIES:
        raise ServiceRejectionError('equipment_inspection_too_many', limit=MAX_ENTRIES)
    shares: list[Decimal] | list[None] = (
        split_cost(data.cost, len(entries))
        if data.cost is not None
        else [None] * len(entries)
    )

    saved = 0
    errors: list[InspectionEntryError] = []
    # By asset, so two requests take the per-asset locks in one order.
    for (plan_id, item_id), cost in sorted(
        zip(entries, shares, strict=True), key=lambda row: (row[0][1], row[0][0])
    ):
        try:
            async with db.begin_nested():
                await acquire_advisory_lock(db, f'equipment:inspection:{item_id}')
                if not await _already_recorded(
                    db, org_id, data.record_key, plan_id, item_id
                ):
                    await _record_one(
                        db,
                        org_id,
                        user_id,
                        data,
                        plan_id=plan_id,
                        item_id=item_id,
                        cost=cost,
                        paper=paper,
                    )
        except (
            HTTPException,
            InterceptorError,
            OSError,
            SQLAlchemyError,
            ValueError,
        ) as exc:
            errors.append(
                InspectionEntryError(plan_id=plan_id, item_id=item_id, **row_error(exc))
            )
        else:
            saved += 1
    return InspectionRecordResult(success_count=saved, errors=errors)
