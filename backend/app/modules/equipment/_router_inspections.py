from datetime import date
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import SystemPermission, UserContextDTO
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import ServiceRejectionError, map_service_errors
from app.core.module_sdk import PaginatedResponse

from . import _inspection_service as inspection_service
from ._router_attachments import check_upload
from ._schemas_inspection import (
    InspectionBucket,
    InspectionPlanInput,
    InspectionPlanRow,
    InspectionRecord,
    InspectionRecordResult,
    InspectionResult,
    InspectionTermPage,
)

router = APIRouter()


@router.get('/inspections/terms', response_model=InspectionTermPage)
@map_service_errors
async def list_inspection_terms(
    search: str | None = Query(None, max_length=200),
    category_id: UUID | None = None,
    item_id: list[UUID] | None = Query(
        None, max_length=100, description='Only these assets; repeatable'
    ),
    bucket: InspectionBucket | None = None,
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> InspectionTermPage:
    return await inspection_service.list_terms_async(
        db,
        org_id,
        search=search,
        category_id=category_id,
        item_ids=item_id,
        bucket=bucket,
        limit=limit,
        offset=offset,
    )


@router.get('/inspections/plans', response_model=PaginatedResponse[InspectionPlanRow])
@map_service_errors
async def list_inspection_plans(
    search: str | None = Query(None, max_length=200),
    category_id: UUID | None = None,
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PaginatedResponse[InspectionPlanRow]:
    rows = await inspection_service.list_plans_async(
        db, org_id, search=search, category_id=category_id
    )
    return PaginatedResponse.from_full_list(rows, offset=offset, limit=limit)


@router.post('/inspections/plans', response_model=InspectionPlanRow, status_code=201)
@map_service_errors
async def add_inspection_plan(
    data: InspectionPlanInput,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
    org_id: UUID = Depends(require_org),
) -> InspectionPlanRow:
    return await inspection_service.create_plan_async(db, org_id, data, current_user.id)


@router.put('/inspections/plans/{plan_id}', response_model=InspectionPlanRow)
@map_service_errors
async def edit_inspection_plan(
    plan_id: UUID,
    data: InspectionPlanInput,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
    org_id: UUID = Depends(require_org),
) -> InspectionPlanRow:
    return await inspection_service.update_plan_async(
        db, org_id, plan_id, data, current_user.id
    )


def _parse_entries(entries: list[str]) -> list[tuple[UUID, UUID]]:
    """Each form value is ``<plan id>:<asset id>``."""
    try:
        parsed = [entry.split(':') for entry in entries]
        return [(UUID(plan_id), UUID(item_id)) for plan_id, item_id in parsed]
    except ValueError:
        raise ServiceRejectionError('equipment_inspection_entry_invalid') from None


def _inspection_record(
    result: InspectionResult = Form(...),
    performed_at: date = Form(...),
    record_key: UUID = Form(...),
    cost: Decimal | None = Form(None, ge=0, max_digits=10, decimal_places=2),
    currency: str | None = Form(None, max_length=3),
    performed_by: str | None = Form(None, max_length=255),
    note: str | None = Form(None),
) -> InspectionRecord:
    return InspectionRecord(
        result=result,
        performed_at=performed_at,
        record_key=record_key,
        cost=cost,
        currency=currency,
        performed_by=performed_by,
        note=note,
    )


@router.post('/inspections/records', response_model=InspectionRecordResult)
@map_service_errors
async def record_inspection(
    entries: list[str] = Form(...),
    file: UploadFile | None = File(None),
    data: InspectionRecord = Depends(_inspection_record),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
    org_id: UUID = Depends(require_org),
) -> InspectionRecordResult:
    paper = None
    if file is not None:
        paper = inspection_service.UploadedPaper(
            content=await file.read(),
            name=file.filename or 'upload',
            content_type=file.content_type or 'application/octet-stream',
        )
        # Once, before anything is recorded: a file that is refused refuses the
        # whole form rather than every entry of it.
        check_upload(paper.content, paper.content_type)
    return await inspection_service.record_inspection_async(
        db, org_id, current_user.id, data, _parse_entries(entries), paper
    )
