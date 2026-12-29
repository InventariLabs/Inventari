"""Prices, terms, and what is recorded about a booking's money and papers.

Included into the module's router, so every route here stands behind the module
switch and the read and write permissions.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import PartnerCreateDTO, UserContextDTO
from app.core.module_sdk import (
    get_async_db,
    get_current_lang,
    get_current_user_context,
    require_org,
)
from app.core.public_api import core_api

from . import _agreement, _client_link, _money, _price_rules
from ._agreement_documents import (
    DOCUMENT_AGREEMENT,
    DOCUMENT_QUOTE,
    render_paper_pdf,
)
from ._responses import pdf_response
from .schemas import BookingSchema
from .schemas_charges import (
    ClientIn,
    ClientSchema,
    DepositReturnIn,
    LateFeeCancelIn,
    PriceIn,
    PriceListSchema,
    PriceRuleIn,
    PriceRuleSchema,
    RentalTermsIn,
    RentalTermsSchema,
)

router_charges = APIRouter()


@router_charges.get('/price-rules', response_model=PriceListSchema)
async def list_price_rules_endpoint(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PriceListSchema:
    return await _price_rules.list_price_rules(db, org_id)


@router_charges.put('/price-rules', response_model=PriceRuleSchema)
async def set_price_rule_endpoint(
    data: PriceRuleIn,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PriceRuleSchema:
    return await _price_rules.set_price_rule(db, org_id, data, current_user.id)


@router_charges.delete('/price-rules/{rule_id}', status_code=status.HTTP_204_NO_CONTENT)
async def delete_price_rule_endpoint(
    rule_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    await _price_rules.delete_price_rule(db, org_id, rule_id, current_user.id)


@router_charges.get('/terms', response_model=RentalTermsSchema)
async def get_terms_endpoint(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RentalTermsSchema:
    return await _agreement.get_terms(db, org_id, get_current_lang())


@router_charges.put('/terms', response_model=RentalTermsSchema)
async def set_terms_endpoint(
    data: RentalTermsIn,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RentalTermsSchema:
    return await _agreement.set_terms(db, org_id, data.body, current_user.id)


@router_charges.post(
    '/clients', response_model=ClientSchema, status_code=status.HTTP_201_CREATED
)
async def create_client_endpoint(
    data: ClientIn,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> ClientSchema:
    """Whoever may make a booking may add the client it is for, and nothing else."""
    address = data.model_dump(
        include={'street', 'postal_code', 'city'}, exclude_none=True
    )
    partner = await core_api.partners.create_async(
        db,
        org_id,
        PartnerCreateDTO(
            name=data.name,
            type='CUSTOMER',
            tax_id=data.tax_id,
            is_consumer=data.is_consumer,
            phone=data.phone,
            email=data.email,
            address=address or None,
        ),
        current_user,
    )
    return ClientSchema(id=partner.id, name=partner.name, email=partner.email)


@router_charges.put('/bookings/{booking_id}/price', response_model=BookingSchema)
async def set_price_endpoint(
    booking_id: UUID,
    data: PriceIn,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BookingSchema:
    return await _money.set_price(db, org_id, booking_id, data, current_user.id)


@router_charges.post('/bookings/{booking_id}/paid', response_model=BookingSchema)
async def mark_paid_endpoint(
    booking_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BookingSchema:
    return await _money.mark_paid(db, org_id, booking_id, current_user.id)


@router_charges.delete('/bookings/{booking_id}/paid', response_model=BookingSchema)
async def unmark_paid_endpoint(
    booking_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BookingSchema:
    return await _money.unmark_paid(db, org_id, booking_id, current_user.id)


@router_charges.post('/bookings/{booking_id}/deposit', response_model=BookingSchema)
async def take_deposit_endpoint(
    booking_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BookingSchema:
    return await _money.take_deposit(db, org_id, booking_id, current_user.id)


@router_charges.post(
    '/bookings/{booking_id}/deposit/return', response_model=BookingSchema
)
async def return_deposit_endpoint(
    booking_id: UUID,
    data: DepositReturnIn,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BookingSchema:
    return await _money.return_deposit(db, org_id, booking_id, data, current_user.id)


@router_charges.post(
    '/bookings/{booking_id}/late-fee/cancel', response_model=BookingSchema
)
async def cancel_late_fee_endpoint(
    booking_id: UUID,
    data: LateFeeCancelIn,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BookingSchema:
    return await _money.cancel_late_fee(
        db, org_id, booking_id, data.reason, current_user
    )


@router_charges.put(
    '/bookings/{booking_id}/additional-terms', response_model=BookingSchema
)
async def set_additional_terms_endpoint(
    booking_id: UUID,
    data: RentalTermsIn,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BookingSchema:
    return await _money.set_terms_of_booking(
        db, org_id, booking_id, data.body, current_user.id
    )


@router_charges.post(
    '/bookings/{booking_id}/agreement/link', response_model=BookingSchema
)
async def send_agreement_link_endpoint(
    booking_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BookingSchema:
    return await _client_link.send_link(db, org_id, booking_id, current_user.id)


async def _paper(
    db: AsyncSession, org_id: UUID, booking_id: UUID, document_type: str, lang: str
) -> Response:
    priced = await _money.load_priced(db, org_id, booking_id, for_update=False)
    pdf = await render_paper_pdf(
        db,
        org_id,
        priced.booking,
        priced.charge,
        priced.assets,
        document_type,
        lang,
    )
    number = (
        priced.charge.agreement_number
        if document_type == DOCUMENT_AGREEMENT
        else priced.charge.quote_number
    )
    return pdf_response(pdf, number.replace('/', '-'))


@router_charges.get('/bookings/{booking_id}/quote')
async def quote_endpoint(
    booking_id: UUID,
    lang: str = Query('en', max_length=8),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> Response:
    return await _paper(db, org_id, booking_id, DOCUMENT_QUOTE, lang)


@router_charges.get('/bookings/{booking_id}/agreement')
async def agreement_endpoint(
    booking_id: UUID,
    lang: str = Query('en', max_length=8),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> Response:
    return await _paper(db, org_id, booking_id, DOCUMENT_AGREEMENT, lang)
