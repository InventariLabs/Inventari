"""Which products already here a move from Grocy would go under, by a barcode.

A barcode names one product, so a Grocy product whose code a product here has
goes under that product, as it does through the form and from a sheet. Where
the two names differ, a wrong code would put one product's stock on another,
so the step before the move names each such pair and the summary names it again.

Read once and matched in memory: the move itself matches product by product,
as each product it makes can be the one a later product's code names.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.barcode import PRODUCT_CODE_MAX_LENGTH, is_carton_gtin
from app.core.grocy_file import GrocyProduct
from app.models.item import Item
from app.models.product_barcode import ProductBarcode
from app.models.product_template import ProductTemplate


def joined_under(grocy_name: str, product: str) -> dict[str, str] | None:
    """The pair to name, or ``None`` when both sides carry one name."""
    if grocy_name.strip().lower() == product.strip().lower():
        return None
    return {'name': grocy_name, 'product': product}


@dataclass(eq=False)
class _Card:
    """A product here, or (without an id) one the move would make."""

    name: str
    id: UUID | None = None


@dataclass
class _Catalogue:
    by_code: dict[str, _Card] = field(default_factory=dict)
    by_name: dict[str, _Card] = field(default_factory=dict)
    #: The shared catalogue's, which take no code of an organization's.
    shared_by_code: dict[str, _Card] = field(default_factory=dict)
    #: A code on a live record → that record's product.
    worn: dict[str, UUID | None] = field(default_factory=dict)

    @classmethod
    async def load(cls, db: AsyncSession, org_id: UUID) -> _Catalogue:
        here = cls()
        own: dict[UUID, _Card] = {}
        rows = await db.execute(
            select(
                ProductTemplate.id,
                ProductTemplate.name,
                ProductTemplate.barcode,
                ProductTemplate.organization_id,
            ).where(
                (ProductTemplate.organization_id == org_id)
                | ProductTemplate.organization_id.is_(None)
            )
        )
        for card_id, name, barcode, owner in rows.all():
            card = _Card(name, card_id)
            if owner is not None:
                own[card_id] = card
                here.by_name.setdefault(name, card)
            if barcode:
                codes = here.shared_by_code if owner is None else here.by_code
                codes.setdefault(barcode, card)
        further = await db.execute(
            select(ProductBarcode.barcode, ProductBarcode.template_id).where(
                ProductBarcode.organization_id == org_id
            )
        )
        for barcode, card_id in further.all():
            here.by_code.setdefault(barcode, own[card_id])
        records = await db.execute(
            select(Item.barcode, Item.template_id).where(
                Item.organization_id == org_id,
                Item.barcode.is_not(None),
                Item.is_deleted.is_(False),
            )
        )
        for code, card_id in records.all():
            if code:
                here.worn[code] = card_id
        return here

    def refuses(self, card: _Card, code: str) -> bool:
        """Whether *code* may not be added to *card*'s further ones."""
        carrier = self.by_code.get(code)
        if carrier is not None:
            return carrier is not card
        return (
            len(code) > PRODUCT_CODE_MAX_LENGTH
            or is_carton_gtin(code)
            or (code in self.worn and (card.id is None or self.worn[code] != card.id))
        )


@dataclass
class ForeseenJoins:
    joined: list[dict[str, str]] = field(default_factory=list)
    #: Codes that would stay behind: another product or its record has them.
    refused_barcodes: set[str] = field(default_factory=set)


async def foresee_joins_async(
    db: AsyncSession, org_id: UUID, products: Iterable[tuple[GrocyProduct, bool]]
) -> ForeseenJoins:
    """What the move would join by a barcode, and the codes it could not add.

    *products* are those an earlier move has not brought, in the move's order,
    each with whether it has stock: only a record joins the shared catalogue.
    """
    here = await _Catalogue.load(db, org_id)
    foreseen = ForeseenJoins()
    for product, has_stock in products:
        codes = product.barcodes
        card = next((here.by_code[c] for c in codes if c in here.by_code), None)
        shared = here.shared_by_code.get(codes[0]) if codes and card is None else None
        if card is None and shared is None:
            card = here.by_name.get(product.name)
        under = card or (shared if has_stock else None)
        pair = joined_under(product.name, under.name) if under else None
        if pair:
            foreseen.joined.append(pair)
        if card is None and under is not None:
            foreseen.refused_barcodes.update(codes[1:])
            continue
        if card is None:
            card = _Card(product.name)
            here.by_name.setdefault(product.name, card)
            # The product is made with its first code as the main one.
            for code in codes[:1]:
                here.by_code[code] = card
        for code in codes:
            if here.refuses(card, code):
                foreseen.refused_barcodes.add(code)
            else:
                here.by_code[code] = card
    return foreseen
