"""The customer's page: no account, the link's token in a header of its own.

Not ``Authorization``: the limiter and the API-key check read a bearer value
there as a session or a key. The token is in no address, so no access log holds
it. Every answer is a model listing its own fields, or a PDF.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    get_async_db,
    get_current_lang,
    get_error_message,
    limiter,
)

from . import _sending, _visit
from .schemas import (
    BasketRequest,
    OrderLinkPage,
    PageBasket,
    PageMessage,
    SendOrder,
    SentOrder,
)

#: Mounted under ``/public/order-link/``.
router_public = APIRouter(tags=['Order link (Public)'])

LINK_HEADER = 'X-Order-Link'


@router_public.get('/page', response_model=OrderLinkPage)
@limiter.limit('30/minute')
async def read_page(
    request: Request,
    token: str | None = Header(None, alias=LINK_HEADER),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> OrderLinkPage:
    return await _visit.page(db, token)


@router_public.post('/basket', response_model=PageBasket)
@limiter.limit('30/minute')
async def price_basket(
    data: BasketRequest,
    request: Request,
    token: str | None = Header(None, alias=LINK_HEADER),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PageBasket:
    return await _visit.basket(db, token, data.lines)


@router_public.post('/orders', response_model=SentOrder, status_code=201)
@limiter.limit('10/minute')
async def send_order(
    data: SendOrder,
    request: Request,
    token: str | None = Header(None, alias=LINK_HEADER),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> SentOrder:
    return await _sending.send_order(
        db,
        token,
        data,
        lang=get_current_lang(),
        # The address the limiter counts by, not a forwarded header.
        client_address=request.client.host if request.client else None,
    )


@router_public.post('/orders/{order_id}/withdraw', response_model=PageMessage)
@limiter.limit('10/minute')
async def withdraw_order(
    order_id: UUID,
    request: Request,
    token: str | None = Header(None, alias=LINK_HEADER),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PageMessage:
    await _sending.withdraw(db, token, order_id)
    return PageMessage(
        message=get_error_message('order_link_withdrawn', get_current_lang())
    )


@router_public.get('/orders/{order_id}/confirmation', response_class=Response)
@limiter.limit('10/minute')
async def download_confirmation(
    order_id: UUID,
    request: Request,
    token: str | None = Header(None, alias=LINK_HEADER),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Response:
    pdf = await _visit.confirmation(db, token, order_id, get_current_lang())
    return Response(pdf, media_type='application/pdf')


@router_public.get(
    '/orders/{order_id}/packing-lists/{document_id}', response_class=Response
)
@limiter.limit('10/minute')
async def download_packing_list(
    order_id: UUID,
    document_id: UUID,
    request: Request,
    token: str | None = Header(None, alias=LINK_HEADER),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Response:
    pdf = await _visit.packing_list(
        db, token, order_id, document_id, get_current_lang()
    )
    return Response(pdf, media_type='application/pdf')


@router_public.post('/resend', response_model=PageMessage)
@limiter.limit('10/minute')
async def resend_link(
    request: Request,
    token: str | None = Header(None, alias=LINK_HEADER),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PageMessage:
    await _visit.resend(db, token, get_current_lang())
    return PageMessage(
        message=get_error_message('order_link_sent_again', get_current_lang())
    )
