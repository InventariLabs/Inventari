"""The agreement a client opens by link, confirms, or reports a problem with.

No session in front of it: the link's token names one booking, and these routes
answer for that one only.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    PublicLinkVisit,
    get_async_db,
    get_current_lang,
    limiter,
)

from . import _client_link
from ._agreement_documents import DOCUMENT_AGREEMENT, render_paper_pdf
from ._responses import pdf_response
from .schemas_charges import AgreementPage, ProblemIn

#: Mounted under ``/public/rentals/``.
router_public = APIRouter(tags=['Rentals (Public)'])


@router_public.get('/agreement', response_model=AgreementPage)
@limiter.limit('30/minute')
async def get_agreement(
    request: Request,
    visit: PublicLinkVisit = Depends(_client_link.LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> AgreementPage:
    priced = await _client_link.visited(db, visit)
    return await _client_link.agreement_page(db, priced)


@router_public.get('/agreement/pdf')
@limiter.limit('10/minute')
async def get_agreement_pdf(
    request: Request,
    visit: PublicLinkVisit = Depends(_client_link.LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Response:
    priced = await _client_link.visited(db, visit)
    pdf = await render_paper_pdf(
        db,
        visit.organization_id,
        priced.booking,
        priced.charge,
        priced.assets,
        DOCUMENT_AGREEMENT,
        get_current_lang(),
        for_client=True,
    )
    return pdf_response(pdf, priced.charge.agreement_number.replace('/', '-'))


@router_public.post('/agreement/confirm', response_model=AgreementPage)
@limiter.limit('10/minute')
async def confirm_agreement(
    request: Request,
    visit: PublicLinkVisit = Depends(_client_link.LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> AgreementPage:
    return await _client_link.confirm(db, visit)


@router_public.post('/agreement/problem', response_model=AgreementPage)
@limiter.limit('10/minute')
async def report_agreement_problem(
    data: ProblemIn,
    request: Request,
    visit: PublicLinkVisit = Depends(_client_link.LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> AgreementPage:
    return await _client_link.report_problem(db, visit, data.message)
