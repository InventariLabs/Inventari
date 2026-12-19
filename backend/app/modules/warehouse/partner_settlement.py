"""Settling with a partner whose place holds the organization's goods.

A place can stand at a partner — a café selling the maker's jars, a gallery
— and its goods stay the organization's stock until they sell
(``core_api.locations.places_of_partner_async``). When the partner reports,
the person enters per product either what sold or what is still on the
shelf; what is left is taken off what the records say is there, and the
difference is what sold. What sold leaves the place as an ordinary dispatch
to that partner, at the price the person gives, posted in one press through
the same door as the one-screen dispatch (``post_new_document``); what is
left stays where it is. A module that keeps orders books the sale as one
around that dispatch (``partner_settlement_bookers``).

What sold at a partner over a period is read back from the same dispatches:
completed, to the partner, each line by the shelf its goods left — one of
the partner's places, whatever zone the dispatch named above it — in the
period of the date the register files the dispatch under.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Self
from uuid import UUID

from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundException, ServiceRejectionError
from app.core.module_sdk import PRICE_MAX, PRICE_SCALE
from app.core.public_api import core_api
from app.i18n.service import stated_quantity

from . import document_types as dt
from ._document_day import zone_name
from ._document_workflow_crud import document_of_press
from ._document_workflow_transitions import post_new_document
from ._po_receipt_guard import quantity_in_unit_async
from .document_register_service import document_date_column
from .models import Document, DocumentLine, DocumentStatus
from .partner_settlement_bookers import settlement_booker, settlement_terms
from .schemas import DocumentCreate, DocumentLineCreate


class PartnerSettlementLine(BaseModel):
    """One product of the settlement: what sold, or what is left on the shelf."""

    product_template_id: UUID
    sold_quantity: Decimal | None = Field(default=None, ge=0)
    left_quantity: Decimal | None = Field(default=None, ge=0)
    unit_price: Decimal | None = Field(
        default=None, ge=0, le=PRICE_MAX, decimal_places=PRICE_SCALE
    )

    @model_validator(mode='after')
    def one_of_the_two(self) -> Self:
        if (self.sold_quantity is None) == (self.left_quantity is None):
            raise ServiceRejectionError('partner_settlement_sold_or_left')
        return self


class PartnerSettlementCreate(BaseModel):
    """A partner's report for one of their places."""

    partner_id: UUID
    location_id: UUID
    lines: list[PartnerSettlementLine] = Field(min_length=1)
    notes: str | None = Field(default=None, max_length=2000)
    #: The rate for the customer's currency, when one is typed on the settlement.
    exchange_rate: Decimal | None = Field(
        default=None, gt=0, max_digits=18, decimal_places=8
    )


class PartnerSoldLine(BaseModel):
    """One product sold at the partner's places over the period."""

    product_template_id: UUID | None = None
    product_name: str | None = None
    quantity: Decimal
    #: The product's unit, the one its stock and so ``quantity`` are kept in.
    uom_symbol: str | None = None
    #: The net value of the dispatches; None when none of them was priced.
    value: Decimal | None = None


class PartnerSettlementTerms(BaseModel):
    """The currency the next settlement is written in, and the last rate used for it."""

    #: The customer's price list's currency, else the organization's.
    currency: str | None = None
    #: The last exchange rate used for that currency; None until one is given.
    exchange_rate: Decimal | None = None


class PartnerSold(BaseModel):
    """What sold at the partner's places from ``date_from`` to ``date_to``."""

    date_from: date
    date_to: date
    lines: list[PartnerSoldLine] = []
    #: The currency the values are in, when every dispatch shares one.
    currency: str | None = None
    #: The currency and last rate the next settlement is written with, when a module keeps the books.
    terms: PartnerSettlementTerms | None = None


async def records_on_places_async(
    db: AsyncSession,
    org_id: UUID,
    places: list[UUID],
    template_id: UUID | None = None,
) -> dict[UUID, Decimal]:
    """What the records hold on these places, per product, in a batch that may leave."""
    quants = await core_api.stock.list_quants_async(
        db,
        org_id,
        product_template_id=template_id,
        storage_location_ids=places,
        drawable_only=True,
    )
    held: dict[UUID, Decimal] = {}
    for quant in quants:
        held[quant.product_template_id] = (
            held.get(quant.product_template_id, Decimal('0')) + quant.quantity
        )
    return held


async def settled_places_async(
    db: AsyncSession, org_id: UUID, partner_id: UUID, location_id: UUID
) -> list[UUID]:
    """The places a settlement of *location_id* counts; refused unless it is at the partner.

    The place and those below it at the same partner: a shelf below that
    stands at another partner holds that partner's goods, not these.
    """
    partner = await core_api.partners.get_async(db, org_id, partner_id)
    if partner is None:
        raise NotFoundException('partner')
    place = await core_api.locations.get_async(db, org_id, location_id)
    if place is None:
        raise NotFoundException('storage')
    at = await core_api.locations.partner_of_place_async(db, org_id, place.id)
    if at != partner.id:
        raise ServiceRejectionError(
            'partner_settlement_place_not_at_partner',
            place=place.name,
            partner=partner.name,
        )
    return await core_api.locations.zone_shelves_async(
        db, org_id, place.id, serving_partner_id=partner.id
    )


async def _first_record_async(
    db: AsyncSession,
    org_id: UUID,
    template_id: UUID,
    location_id: UUID,
    places: list[UUID],
    quantity: Decimal,
) -> UUID | None:
    """The record a dispatch line of the product names: the first the draw would take."""
    plan = await core_api.stock.plan_draw_async(
        db,
        org_id,
        template_id,
        location_id if places == [location_id] else None,
        quantity,
        any_owner=True,
        by_record=True,
        among_shelves=None if places == [location_id] else places,
    )
    return plan[0].record_id if plan else None


async def _sold_lines_async(
    db: AsyncSession,
    org_id: UUID,
    data: PartnerSettlementCreate,
    places: list[UUID],
) -> list[DocumentLineCreate]:
    """Each product's sold quantity as a dispatch line; the products nothing sold of drop out."""
    names = await core_api.product_templates.get_many_async(
        db, org_id, [line.product_template_id for line in data.lines]
    )
    lines: list[DocumentLineCreate] = []
    for line in data.lines:
        template = names.get(line.product_template_id)
        if template is None:
            raise NotFoundException('product_template')
        held = await records_on_places_async(db, org_id, places, template.id)
        on_hand = held.get(template.id, Decimal('0'))
        if line.left_quantity is not None and line.left_quantity > on_hand:
            raise ServiceRejectionError(
                'partner_settlement_more_left_than_there',
                product=template.name,
                left=stated_quantity(line.left_quantity),
                there=stated_quantity(on_hand),
            )
        sold = (
            line.sold_quantity
            if line.sold_quantity is not None
            else on_hand - (line.left_quantity or Decimal('0'))
        )
        if sold <= 0:
            continue
        lines.append(
            DocumentLineCreate.carrying(
                line.unit_price,
                item_id=await _first_record_async(
                    db, org_id, template.id, data.location_id, places, sold
                ),
                product_template_id=template.id,
                name=template.name,
                expected_quantity=sold,
            )
        )
    return lines


async def settle_with_partner_async(
    db: AsyncSession,
    org_id: UUID,
    data: PartnerSettlementCreate,
    user_id: UUID,
    *,
    post_key: str | None = None,
) -> Document:
    """Post what sold at the partner's place as one dispatch to that partner.

    The place must stand at the partner. Every product the settlement names
    is locked on every shelf before anything is read, so what is left is
    taken off the number the dispatch then draws from. A press sent again
    with the same ``post_key`` is answered with the dispatch the first one
    posted, before the stock that dispatch took is counted again.
    """
    if post_key and (made := await document_of_press(db, org_id, post_key)):
        return made
    places = await settled_places_async(db, org_id, data.partner_id, data.location_id)
    await core_api.stock.lock_async(
        db,
        org_id,
        keys=sorted({(line.product_template_id, None) for line in data.lines}),
    )
    lines = await _sold_lines_async(db, org_id, data, places)
    if not lines:
        raise ServiceRejectionError('partner_settlement_nothing_sold')
    dispatch = DocumentCreate(
        type=dt.OUT,
        partner_id=data.partner_id,
        source_location_id=data.location_id,
        lines=lines,
        notes=data.notes,
    )

    async def post(
        document: DocumentCreate,
        module: str | None = None,
        *,
        currency: str | None = None,
    ) -> Document:
        return await post_new_document(
            db,
            org_id,
            document,
            user_id,
            currency=currency,
            post_key=post_key,
            created_by_module=module,
        )

    booker = await settlement_booker(db, org_id)
    if booker is None:
        return await post(dispatch)
    return await booker(
        db, org_id, user_id, dispatch, post, exchange_rate=data.exchange_rate
    )


async def sold_at_partner_async(
    db: AsyncSession,
    org_id: UUID,
    partner_id: UUID,
    date_from: date,
    date_to: date,
) -> PartnerSold:
    """What the completed dispatches to the partner took off their places, per product.

    A line counts by the shelf it left (``line_source_shelf``: its own pin,
    else the dispatch's source), so a delivery from a zone above the
    partner's place counts by the place its share was drawn from.

    The period counts whole days, both ends included, by the date the
    register and the document list file each dispatch under
    (``document_date_column``), so a period asked here and of the register
    names the same dispatches.

    Each line's ``done_quantity`` is stated in the unit that line names,
    which is not always the product's; the sum is put into the product's
    stock unit before products are added up, the unit the report labels.
    """
    sold = PartnerSold(date_from=date_from, date_to=date_to)
    places = await core_api.locations.places_of_partner_async(db, org_id, partner_id)
    if not places:
        return sold
    terms = await settlement_terms(db, org_id, partner_id)
    if terms is not None:
        sold.terms = PartnerSettlementTerms(currency=terms[0], exchange_rate=terms[1])
    tz = await core_api.organizations.timezone_async(db, org_id)
    filed_on = document_date_column(zone_name(tz))
    rows = (
        await db.execute(
            select(
                DocumentLine.product_template_id,
                DocumentLine.name,
                DocumentLine.done_quantity,
                DocumentLine.uom_id,
                DocumentLine.line_value,
                Document.currency,
            )
            .join(Document, Document.id == DocumentLine.document_id)
            .where(
                Document.organization_id == org_id,
                Document.type.in_([dt.OUT, 'WZ']),
                Document.status == DocumentStatus.COMPLETED.value,
                Document.partner_id == partner_id,
                func.coalesce(
                    DocumentLine.source_location_id, Document.source_location_id
                ).in_(places),
                filed_on >= date_from,
                filed_on <= date_to,
                DocumentLine.done_quantity > 0,
            )
            .order_by(DocumentLine.name, DocumentLine.id)
        )
    ).all()
    currencies: set[str | None] = set()
    quantities: dict[UUID | None, Decimal] = {}
    values: dict[UUID | None, Decimal | None] = {}
    names: dict[UUID | None, str | None] = {}
    for template_id, name, done, uom_id, value, currency in rows:
        quantity = await quantity_in_unit_async(
            db, org_id, template_id, done or Decimal('0'), uom_id, None
        )
        quantities[template_id] = quantities.get(template_id, Decimal('0')) + quantity
        if value is not None:
            values[template_id] = (values.get(template_id) or Decimal('0')) + value
        else:
            values.setdefault(template_id, None)
        if name is not None and (
            names.get(template_id) is None or name > names[template_id]
        ):
            names[template_id] = name
        currencies.add(currency)
    units = await _unit_symbols_async(
        db,
        org_id,
        [template_id for template_id in quantities if template_id is not None],
    )
    sold.lines = [
        PartnerSoldLine(
            product_template_id=template_id,
            product_name=names.get(template_id),
            quantity=quantity,
            uom_symbol=units.get(template_id),
            value=values.get(template_id),
        )
        for template_id, quantity in sorted(
            quantities.items(),
            key=lambda item: (
                names.get(item[0]) is None,
                names.get(item[0]) or '',
            ),
        )
    ]
    if len(currencies) == 1:
        sold.currency = next(iter(currencies))
    return sold


async def _unit_symbols_async(
    db: AsyncSession, org_id: UUID, template_ids: list[UUID]
) -> dict[UUID | None, str]:
    """Each product's unit symbol, for the products that name one."""
    if not template_ids:
        return {}
    templates = await core_api.product_templates.get_many_async(
        db, org_id, template_ids
    )
    symbols = {
        uom.id: uom.symbol for uom in await core_api.uoms.list_for_org_async(db, org_id)
    }
    return {
        template_id: symbols[template.uom_id]
        for template_id, template in templates.items()
        if template.uom_id in symbols
    }
