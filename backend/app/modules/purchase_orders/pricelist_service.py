"""Partner pricelist service — CRUD + procurement queries.

All functions are async and use ``db.flush()`` only (no commit) for
writes — the caller commits. Reads return ORM rows; the public API
wraps them in DTOs.

Key queries:
- ``list_for_partner_async`` — all offers from a supplier
- ``list_for_template_async`` — all suppliers for a product (price
  comparison)
- ``get_best_price_async`` — the offer that prices a template at a given
  date and quantity (``pick_offer`` decides among the valid entries)
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import ConflictException, ServiceRejectionError
from app.i18n.service import get_current_lang, get_error_message
from app.modules.purchase_orders._references import ensure_references_visible
from app.modules.purchase_orders._service_settings import UNSET, _Unset
from app.modules.purchase_orders.models import PartnerPricelist


async def _reject_a_second_price_for_the_same_offer(
    db: AsyncSession,
    *,
    organization_id: UUID,
    partner_id: UUID,
    product_template_id: UUID,
    valid_from: date,
    valid_to: date | None,
    min_quantity: Decimal | None,
    exclude_id: UUID | None = None,
) -> None:
    """Refuse a second price for one supplier's one offer of one product.

    Two rows differing only in price answered the same question two ways, and
    ``get_best_price_async`` quietly took the cheaper one. So a buyer who
    corrected 62.62 to 55.00 kept getting 29.85 on the order, with nothing on
    the screen to say why. Refused rather than overwritten: which of the two
    is right is a fact about the supplier, not something this code can know.

    Only an exact match is refused — same validity window, same minimum
    quantity. Overlapping windows and different quantity tiers are how a real
    price list is written.
    """
    query = select(PartnerPricelist.id).where(
        PartnerPricelist.organization_id == organization_id,
        PartnerPricelist.partner_id == partner_id,
        PartnerPricelist.product_template_id == product_template_id,
        PartnerPricelist.valid_from == valid_from,
        PartnerPricelist.valid_to.is_(None)
        if valid_to is None
        else PartnerPricelist.valid_to == valid_to,
        PartnerPricelist.min_quantity.is_(None)
        if min_quantity is None
        else PartnerPricelist.min_quantity == min_quantity,
    )
    if exclude_id is not None:
        query = query.where(PartnerPricelist.id != exclude_id)
    if (await db.scalars(query)).first() is not None:
        raise ConflictException(
            code='PRICELIST_DUPLICATE',
            message=get_error_message('pricelist_duplicate', get_current_lang()),
        )


async def house_currency_async(db: AsyncSession, organization_id: UUID) -> str:
    """The organization's own currency — the one its prices are read in."""
    from app.core.public_api import core_api

    org = await core_api.organizations.get_async(db, organization_id)
    return (org.currency if org else None) or 'USD'


def _offer_order(entry: PartnerPricelist, house_currency: str) -> tuple[object, ...]:
    """Sort key of an offer: house currency, then currency, then price."""
    return (
        entry.currency != house_currency,
        entry.currency,
        entry.unit_price,
        entry.id,
    )


def pick_offer(
    entries: Iterable[PartnerPricelist],
    quantity: Decimal | None,
    house_currency: str,
) -> PartnerPricelist | None:
    """The entry that prices an order of *quantity*, or ``None``.

    Only entries the quantity reaches are candidates — no minimum, or a
    minimum the quantity has met; a volume price an order is too small for is
    not a price it can get. Of those, the house currency comes first, so a
    4.00 in euros never beats 5.00 in the organization's own money on the
    strength of the number; when nothing is quoted in it, one other currency
    is chosen whole (alphabetically, as no rate is held), never a mix. Within
    a currency the lowest unit price wins. ``quantity=None`` considers every
    entry — an indicative quote with no order in mind.
    """
    reached = [
        e
        for e in entries
        if quantity is None or e.min_quantity is None or e.min_quantity <= quantity
    ]
    if not reached:
        return None
    return min(reached, key=lambda e: _offer_order(e, house_currency))


async def create_async(
    db: AsyncSession,
    *,
    organization_id: UUID,
    partner_id: UUID,
    product_template_id: UUID,
    unit_price: Decimal,
    valid_from: date,
    currency: str | None = None,
    uom_id: UUID | None = None,
    min_quantity: Decimal | None = None,
    valid_to: date | None = None,
    notes: str | None = None,
) -> PartnerPricelist:
    """Create a new price list entry. Raises ValueError on invalid input.

    ``currency`` defaults to the organization's own currency — the
       previous ``'USD'`` default was invisible in the form and followed the price
       all the way onto a purchase order line.
    """
    if unit_price <= 0:
        raise ServiceRejectionError(
            'pricelist_unit_price_not_positive', unit_price=unit_price
        )
    if valid_to is not None and valid_to < valid_from:
        raise ServiceRejectionError(
            'pricelist_valid_to_before_valid_from',
            valid_to=valid_to,
            valid_from=valid_from,
        )
    if min_quantity is not None and min_quantity <= 0:
        raise ServiceRejectionError(
            'pricelist_min_quantity_not_positive', min_quantity=min_quantity
        )

    await ensure_references_visible(
        db,
        organization_id,
        partner_id=partner_id,
        template_id=product_template_id,
        uom_ids=[uom_id],
    )
    await _reject_a_second_price_for_the_same_offer(
        db,
        organization_id=organization_id,
        partner_id=partner_id,
        product_template_id=product_template_id,
        valid_from=valid_from,
        valid_to=valid_to,
        min_quantity=min_quantity,
    )

    if not currency:
        currency = await house_currency_async(db, organization_id)

    entry = PartnerPricelist(
        organization_id=organization_id,
        partner_id=partner_id,
        product_template_id=product_template_id,
        unit_price=unit_price,
        currency=currency,
        uom_id=uom_id,
        min_quantity=min_quantity,
        valid_from=valid_from,
        valid_to=valid_to,
        notes=notes,
    )
    db.add(entry)
    await db.flush()
    await db.refresh(entry)
    return entry


async def get_async(
    db: AsyncSession,
    organization_id: UUID,
    entry_id: UUID,
) -> PartnerPricelist | None:
    """Return one entry (with partner + template + uom eagerly loaded)."""
    result = await db.scalars(
        select(PartnerPricelist)
        .options(
            selectinload(PartnerPricelist.partner),
            selectinload(PartnerPricelist.product_template),
            selectinload(PartnerPricelist.uom),
        )
        .where(
            PartnerPricelist.id == entry_id,
            PartnerPricelist.organization_id == organization_id,
        )
    )
    return result.first()


async def list_for_partner_async(
    db: AsyncSession,
    organization_id: UUID,
    partner_id: UUID,
    *,
    active_on: date | None = None,
    product_template_id: UUID | None = None,
) -> list[PartnerPricelist]:
    """All pricelist entries for one supplier.

    Args:
        active_on: If set, only include entries valid on that date.
        product_template_id: Optional template filter.
    """
    stmt = (
        select(PartnerPricelist)
        .options(
            selectinload(PartnerPricelist.partner),
            selectinload(PartnerPricelist.product_template),
            selectinload(PartnerPricelist.uom),
        )
        .where(
            PartnerPricelist.organization_id == organization_id,
            PartnerPricelist.partner_id == partner_id,
        )
    )
    if active_on is not None:
        stmt = stmt.where(
            PartnerPricelist.valid_from <= active_on,
            (PartnerPricelist.valid_to.is_(None))
            | (PartnerPricelist.valid_to >= active_on),
        )
    if product_template_id is not None:
        stmt = stmt.where(PartnerPricelist.product_template_id == product_template_id)
    stmt = stmt.order_by(
        PartnerPricelist.product_template_id,
        PartnerPricelist.unit_price,
        PartnerPricelist.id,
    )
    return list((await db.scalars(stmt)).all())


async def list_for_template_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    *,
    active_on: date | None = None,
) -> list[PartnerPricelist]:
    """All supplier offers for one product (price comparison view).

    Ordered the way ``pick_offer`` chooses: the organization's own currency
    first, then any other currency whole, the lowest unit price first within
    each. Unit prices in different currencies are not comparable as numbers,
    and no rate is held to make them so.

    Args:
        active_on: If set, only include entries valid on that date.
    """
    stmt = (
        select(PartnerPricelist)
        .options(
            selectinload(PartnerPricelist.partner),
            selectinload(PartnerPricelist.product_template),
            selectinload(PartnerPricelist.uom),
        )
        .where(
            PartnerPricelist.organization_id == organization_id,
            PartnerPricelist.product_template_id == product_template_id,
        )
    )
    if active_on is not None:
        stmt = stmt.where(
            PartnerPricelist.valid_from <= active_on,
            (PartnerPricelist.valid_to.is_(None))
            | (PartnerPricelist.valid_to >= active_on),
        )
    entries = list((await db.scalars(stmt)).all())
    house = await house_currency_async(db, organization_id)
    return sorted(entries, key=lambda e: _offer_order(e, house))


async def cheapest_offers_async(
    db: AsyncSession,
    organization_id: UUID,
    wanted: Iterable[tuple[UUID, Decimal]],
    *,
    active_on: date,
) -> dict[tuple[UUID, Decimal], PartnerPricelist]:
    """The offer that prices each wanted ``(product, quantity)`` pair.

    One query for the whole set, for callers that need a supplier per
    product (the replenishment alerts) and would otherwise ask once per
    row. A pair nobody quotes at that quantity is simply absent from the
    result. An offer of a deactivated supplier never counts: an order to it
    is refused when it is confirmed, so the next offer wins. Which offer
    wins is ``pick_offer``'s call.
    """
    quantities_by_product: dict[UUID, set[Decimal]] = {}
    for product_id, quantity in wanted:
        quantities_by_product.setdefault(product_id, set()).add(quantity)
    if not quantities_by_product:
        return {}
    stmt = (
        select(PartnerPricelist)
        .options(selectinload(PartnerPricelist.partner))
        .where(
            PartnerPricelist.organization_id == organization_id,
            PartnerPricelist.product_template_id.in_(quantities_by_product),
            PartnerPricelist.valid_from <= active_on,
            (PartnerPricelist.valid_to.is_(None))
            | (PartnerPricelist.valid_to >= active_on),
        )
    )
    entries_by_product: dict[UUID, list[PartnerPricelist]] = {}
    for entry in (await db.scalars(stmt)).all():
        if entry.partner.is_active:
            entries_by_product.setdefault(entry.product_template_id, []).append(entry)
    house = await house_currency_async(db, organization_id)
    offers: dict[tuple[UUID, Decimal], PartnerPricelist] = {}
    for product_id, quantities in quantities_by_product.items():
        for quantity in quantities:
            offer = pick_offer(entries_by_product.get(product_id, []), quantity, house)
            if offer is not None:
                offers[(product_id, quantity)] = offer
    return offers


async def get_best_price_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    *,
    on_date: date | None = None,
    quantity: Decimal | None = None,
    partner_id: UUID | None = None,
) -> PartnerPricelist | None:
    """Return the best currently valid offer for a template, or ``None``.

    Used for procurement's current quote. Indicative costs use the registered
    batch provider, which normalizes units and filters to house currency.

    Args:
        on_date: Reference date (defaults to the organization's own day —
            validity windows cut on the org's clock, not the server's).
        quantity: If set, only entries it reaches count (no ``min_quantity``,
            or a minimum it has met); with none reached the answer is
            ``None``. See ``pick_offer`` for the choice among them.
        partner_id: If set, only that supplier's entries are considered.
    """
    if on_date is not None:
        reference = on_date
    else:
        from app.core.public_api import core_api

        reference = await core_api.organizations.today_async(db, organization_id)

    stmt = (
        select(PartnerPricelist)
        .options(
            selectinload(PartnerPricelist.partner),
            selectinload(PartnerPricelist.product_template),
            selectinload(PartnerPricelist.uom),
        )
        .where(
            PartnerPricelist.organization_id == organization_id,
            PartnerPricelist.product_template_id == product_template_id,
            PartnerPricelist.valid_from <= reference,
            (PartnerPricelist.valid_to.is_(None))
            | (PartnerPricelist.valid_to >= reference),
        )
    )
    if partner_id is not None:
        stmt = stmt.where(PartnerPricelist.partner_id == partner_id)
    entries = (await db.scalars(stmt)).all()
    if not entries:
        return None
    return pick_offer(
        entries, quantity, await house_currency_async(db, organization_id)
    )


async def update_async(
    db: AsyncSession,
    *,
    organization_id: UUID,
    entry_id: UUID,
    unit_price: Decimal | None = None,
    currency: str | None = None,
    uom_id: UUID | None | _Unset = UNSET,
    min_quantity: Decimal | None | _Unset = UNSET,
    valid_from: date | None = None,
    valid_to: date | None | _Unset = UNSET,
    notes: str | None | _Unset = UNSET,
) -> PartnerPricelist | None:
    """Patch an existing entry. Returns the updated row or None if missing.

    The clearable columns (uom_id, min_quantity, valid_to, notes — the
    nullable ones) answer three ways: UNSET leaves the column alone,
    ``None`` clears it, a value sets it. An entry with an end date has to
    be able to become open-ended again, and a value read only when not
    None made that impossible. unit_price, currency and valid_from are
    NOT NULL — they keep the two-way reading.
    """
    entry = await db.scalar(
        select(PartnerPricelist).where(
            PartnerPricelist.id == entry_id,
            PartnerPricelist.organization_id == organization_id,
        )
    )
    if entry is None:
        return None

    if unit_price is not None:
        if unit_price <= 0:
            raise ServiceRejectionError(
                'pricelist_unit_price_not_positive', unit_price=unit_price
            )
        entry.unit_price = unit_price
    if currency is not None:
        entry.currency = currency
    if not isinstance(uom_id, _Unset):
        await ensure_references_visible(db, organization_id, uom_ids=[uom_id])
        entry.uom_id = uom_id
    if not isinstance(min_quantity, _Unset):
        if min_quantity is not None and min_quantity <= 0:
            raise ServiceRejectionError(
                'pricelist_min_quantity_not_positive', min_quantity=min_quantity
            )
        entry.min_quantity = min_quantity
    if valid_from is not None:
        entry.valid_from = valid_from
    if not isinstance(valid_to, _Unset):
        entry.valid_to = valid_to
    if not isinstance(notes, _Unset):
        entry.notes = notes

    if entry.valid_to is not None and entry.valid_to < entry.valid_from:
        raise ServiceRejectionError(
            'pricelist_valid_to_before_valid_from',
            valid_to=entry.valid_to,
            valid_from=entry.valid_from,
        )

    # An edit can walk an entry onto another one's dates just as easily as a
    # create can land on them.
    await _reject_a_second_price_for_the_same_offer(
        db,
        organization_id=organization_id,
        partner_id=entry.partner_id,
        product_template_id=entry.product_template_id,
        valid_from=entry.valid_from,
        valid_to=entry.valid_to,
        min_quantity=entry.min_quantity,
        exclude_id=entry.id,
    )

    await db.flush()
    await db.refresh(entry)
    return entry


async def delete_async(
    db: AsyncSession,
    organization_id: UUID,
    entry_id: UUID,
) -> bool:
    """Delete an entry. Returns True if a row was removed."""
    entry = await db.scalar(
        select(PartnerPricelist).where(
            PartnerPricelist.id == entry_id,
            PartnerPricelist.organization_id == organization_id,
        )
    )
    if entry is None:
        return False
    await db.delete(entry)
    await db.flush()
    return True
