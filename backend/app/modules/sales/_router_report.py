"""The sales and margin report, on screen and as CSV: for a reader with the margin permission."""

from __future__ import annotations

from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    ServiceRejectionError,
    get_async_db,
    require_org,
    require_permission,
)

from ._report import sales_report, sales_report_csv
from .schemas import SalesReportOut

margin = require_permission('sales:margin')


def _period(
    date_from: date = Query(...), date_to: date = Query(...)
) -> tuple[date, date]:
    if date_to < date_from:
        raise ServiceRejectionError('register_date_from_after_date_to')
    return date_from, date_to


def register_report_routes(router: APIRouter) -> None:
    @router.get('/report', response_model=SalesReportOut, dependencies=[margin])
    async def report(
        period: tuple[date, date] = Depends(_period),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> SalesReportOut:
        return await sales_report(db, org_id, *period)

    @router.get('/report.csv', response_class=Response, dependencies=[margin])
    async def report_csv(
        period: tuple[date, date] = Depends(_period),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> Response:
        date_from, date_to = period
        return Response(
            await sales_report_csv(db, org_id, date_from, date_to),
            media_type='text/csv; charset=utf-8',
            headers={
                'Content-Disposition': f'attachment; filename="sales-{date_from}-{date_to}.csv"'
            },
        )
