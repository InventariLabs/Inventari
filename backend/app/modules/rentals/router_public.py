"""What a stranger reaches by link, with no session in front of it.

The agreement of one booking, the organization's customer page, and one request
sent through that page. Each link's token names what its routes answer for.
"""

from __future__ import annotations

from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    PublicLinkVisit,
    get_async_db,
    get_current_lang,
    limiter,
)

from . import _catalogue, _client_link, _requests
from ._agreement_documents import DOCUMENT_AGREEMENT, render_paper_pdf
from ._responses import pdf_response
from .schemas_catalogue import (
    Estimate,
    PublicCatalogue,
    PublicRequest,
    PublicThingDetail,
    RequestIn,
    RequestSent,
    Selection,
)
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


@router_public.get('/catalogue', response_model=PublicCatalogue)
@limiter.limit('30/minute')
async def get_catalogue(
    request: Request,
    visit: PublicLinkVisit = Depends(_catalogue.CATALOGUE_LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PublicCatalogue:
    return await _catalogue.catalogue_page(db, visit)


@router_public.get('/catalogue/things/{thing_id}', response_model=PublicThingDetail)
@limiter.limit('30/minute')
async def get_catalogue_thing(
    request: Request,
    thing_id: UUID,
    month: date = Query(...),
    visit: PublicLinkVisit = Depends(_catalogue.CATALOGUE_LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PublicThingDetail:
    return await _catalogue.thing_page(db, visit, thing_id, month)


@router_public.post('/catalogue/estimate', response_model=Estimate)
@limiter.limit('30/minute')
async def estimate_selection(
    data: Selection,
    request: Request,
    visit: PublicLinkVisit = Depends(_catalogue.CATALOGUE_LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Estimate:
    return await _catalogue.estimate(db, visit, data)


@router_public.post('/catalogue/requests', response_model=RequestSent)
@limiter.limit('10/minute')
async def send_request(
    data: RequestIn,
    request: Request,
    visit: PublicLinkVisit = Depends(_catalogue.CATALOGUE_LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> RequestSent:
    return await _requests.submit(db, visit, data)


@router_public.get('/request', response_model=PublicRequest)
@limiter.limit('30/minute')
async def get_own_request(
    request: Request,
    visit: PublicLinkVisit = Depends(_requests.REQUEST_LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PublicRequest:
    return await _requests.public_request(db, visit)


@router_public.post('/request/withdraw', response_model=PublicRequest)
@limiter.limit('10/minute')
async def withdraw_own_request(
    request: Request,
    visit: PublicLinkVisit = Depends(_requests.REQUEST_LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PublicRequest:
    return await _requests.withdraw(db, visit)
