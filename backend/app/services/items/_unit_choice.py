"""One precedence rule for a record's unit, and the paper it leaves.

The matched product template's unit is the reference. A record may be entered
in another unit only through a choice the caller confirmed, or a picker left
on grams would turn two kilograms into two grams. This module owns the refusal
of an unconfirmed difference and the history entry for a confirmed one.

A confirmed difference is restated in the card's unit on the way in
(``keep_in_card_unit_async``), because the movement, the cost layer and the
records' view carry a number and no unit; the history entry keeps what was
entered.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ProductTemplateDTO
from app.core.exceptions import ServiceRejectionError
from app.core.money import quantise
from app.i18n.service import get_unit_label, stated_quantity
from app.models.item import Item
from app.models.item_history import ItemAction
from app.models.product_template import ProductTemplate
from app.models.uom import PIECE_CATEGORY, Uom, UomCategory
from app.schemas.validators import PRICE_MAX, PRICE_SCALE, QUANTITY_MAX
from app.services.uom_service import STOCK_PLACES, convert_quantity, get_uom_async

from .history import log_history_async

#: The reason this module writes into a record's history.
UNIT_CHOSEN_OVER_TEMPLATE = 'unit_chosen_over_template'


class _UnitWords:
    """The symbol and the name of one unit — how a record names it."""

    def __init__(self, symbol: str | None, name: str | None) -> None:
        self.symbol = symbol
        self.name = name


async def _unit_words_async(db: AsyncSession, uom_id: UUID | None) -> _UnitWords:
    """Read a unit's symbol and name; ``None``/``None`` for a blank unit."""
    if uom_id is None:
        return _UnitWords(None, None)
    row = (
        await db.execute(select(Uom.symbol, Uom.name).where(Uom.id == uom_id))
    ).first()
    if row is None:
        return _UnitWords(None, None)
    return _UnitWords(row[0], row[1])


async def refuse_unconfirmed_unit_difference_async(
    db: AsyncSession,
    *,
    template_uom_id: UUID | None,
    chosen_uom_id: UUID | None,
    product_name: str | None,
    confirmed: bool,
) -> None:
    """Refuse a unit the matched template does not keep, unless it is confirmed.

    A caller that means the difference says so through
    ``unit_confirmed_over_template``; anything else (a stale picker, a module
    answering for the wrong product) stops here, with both units named in the
    reader's language. A template with no unit makes no claim, so there is
    nothing to confirm; that case takes the piece default, decided elsewhere.
    """
    if confirmed or template_uom_id is None or chosen_uom_id is None:
        return
    if template_uom_id == chosen_uom_id:
        return

    template = await _unit_words_async(db, template_uom_id)
    chosen = await _unit_words_async(db, chosen_uom_id)
    raise ServiceRejectionError(
        'item_unit_differs_from_template_confirmation_required',
        product=product_name or '—',
        template_unit=template.symbol or '—',
        chosen_unit=chosen.symbol or '—',
    )


async def log_unit_chosen_over_template_async(
    db: AsyncSession,
    item: Item,
    action: ItemAction,
    *,
    template_uom_id: UUID | None,
    chosen_uom_id: UUID | None,
    entered_quantity: Decimal | None = None,
    user_id: UUID | None = None,
) -> None:
    """Write the confirmed choice into the record's history.

    *entered_quantity* is the number as typed, in the chosen unit, written
    beside the one the record keeps; an edit that named a unit and no quantity
    has none.

    No difference, no row, even when confirmed: a caller such as the importer
    sets the flag on every row without knowing whether a difference exists.
    """
    if (
        template_uom_id is None
        or chosen_uom_id is None
        or template_uom_id == chosen_uom_id
    ):
        return
    template = await _unit_words_async(db, template_uom_id)
    chosen = await _unit_words_async(db, chosen_uom_id)
    changes: dict[str, Any] = {
        'reason': UNIT_CHOSEN_OVER_TEMPLATE,
        'template_uom': template.symbol,
        'template_uom_name': template.name,
        'chosen_uom': chosen.symbol,
        'chosen_uom_name': chosen.name,
    }
    if entered_quantity is not None:
        changes['entered_quantity'] = str(entered_quantity)
        changes['kept_quantity'] = str(item.quantity)
    await log_history_async(db, item, action, changes, user_id=user_id)


async def _is_piece_async(db: AsyncSession, uom: Uom) -> bool:
    name = await db.scalar(
        select(UomCategory.name).where(UomCategory.id == uom.category_id)
    )
    return name == PIECE_CATEGORY


async def _card_units_per_chosen_unit_async(
    db: AsyncSession, card: ProductTemplate, card_uom: Uom, chosen: Uom
) -> Decimal | None:
    """How many of the card's units one chosen unit is, or ``None``.

    Within a category it is the units' own ratio: a gram is 0.001 kg. Between
    a piece and a weight or a volume it is what one piece measures on the
    card. Nothing else crosses a category.
    """
    ratio, ok = convert_quantity(Decimal('1'), chosen, card_uom)
    if ok:
        return ratio or None
    chosen_is_piece = await _is_piece_async(db, chosen)
    if chosen_is_piece == await _is_piece_async(db, card_uom):
        return None
    for value, measure_uom_id in (
        (card.weight_value, card.weight_uom_id),
        (card.volume_value, card.volume_uom_id),
    ):
        measure = await get_uom_async(db, measure_uom_id) if measure_uom_id else None
        if not value or measure is None:
            continue
        one_piece = Decimal(str(value))
        if chosen_is_piece:
            per_piece, ok = convert_quantity(one_piece, measure, card_uom)
            if ok and per_piece:
                return per_piece
        else:
            per_piece, ok = convert_quantity(one_piece, measure, chosen)
            if ok and per_piece:
                return Decimal('1') / per_piece
    return None


async def bridged_uom_category_ids_async(
    db: AsyncSession, card: ProductTemplate | ProductTemplateDTO
) -> list[UUID]:
    """The unit categories besides its own that *card* takes an amount in.

    What ``keep_in_card_unit_async`` accepts across categories, for a form to
    know before it offers to convert: the two answer alike.
    """
    card_uom = await get_uom_async(db, card.uom_id) if card.uom_id else None
    if card_uom is None:
        return []
    measured: set[UUID] = set()
    for value, uom_id in (
        (card.weight_value, card.weight_uom_id),
        (card.volume_value, card.volume_uom_id),
    ):
        uom = await get_uom_async(db, uom_id) if value and uom_id else None
        if uom is not None:
            measured.add(uom.category_id)
    if await _is_piece_async(db, card_uom):
        return sorted(measured - {card_uom.category_id})
    if card_uom.category_id not in measured:
        return []
    pieces = await db.scalars(
        select(UomCategory.id).where(UomCategory.name == PIECE_CATEGORY)
    )
    return list(pieces)


async def keep_in_card_unit_async(
    db: AsyncSession,
    data: dict[str, Any],
    card: ProductTemplate | None,
    *,
    product_name: str | None,
) -> Decimal | None:
    """Restate *data*'s quantity and unit price in the card's unit, in place.

    *data* is the incoming fields of a create or an edit, with any unit
    difference already confirmed. The quantity is rounded to the three places
    stock columns keep, and the unit price is converted the other way so the
    value stays what it was. A card with no unit makes no claim, and a record
    without a card has no stock to keep.

    A unit that does not convert is refused, with both units in the reader's
    language, before anything is written.

    Returns how many of the card's units one of the named units is, or
    ``None`` when there was nothing to convert.
    """
    chosen_uom_id = data.get('uom_id')
    if (
        card is None
        or card.uom_id is None
        or chosen_uom_id is None
        or chosen_uom_id == card.uom_id
    ):
        return None
    card_uom = await get_uom_async(db, card.uom_id)
    chosen = await get_uom_async(db, chosen_uom_id)
    ratio = (
        await _card_units_per_chosen_unit_async(db, card, card_uom, chosen)
        if card_uom is not None and chosen is not None
        else None
    )
    if ratio is None:
        raise ServiceRejectionError(
            'item_unit_not_convertible_to_card',
            product=product_name or '—',
            template_unit=card_uom.symbol if card_uom else '—',
            chosen_unit=chosen.symbol if chosen else '—',
        )
    if data.get('quantity') is not None:
        quantity = quantise(Decimal(str(data['quantity'])) * ratio, STOCK_PLACES)
        # The request's bound belongs to the unit it named; kilograms on a
        # card kept in grams can outgrow the column once restated.
        if quantity > QUANTITY_MAX:
            raise ServiceRejectionError(
                'item_quantity_above_ceiling',
                quantity=stated_quantity(quantity),
                ceiling=stated_quantity(QUANTITY_MAX),
            )
        if quantity == 0 and Decimal(str(data['quantity'])) != 0:
            raise ServiceRejectionError(
                'stock_quantity_below_precision', product=product_name or '—'
            )
        data['quantity'] = quantity
    if data.get('purchase_price') is not None:
        price = quantise(Decimal(str(data['purchase_price'])) / ratio, PRICE_SCALE)
        # A price per gram restated per kilogram can outgrow the column the
        # request's own bound was checked against.
        if abs(price) > PRICE_MAX:
            raise ServiceRejectionError(
                'item_price_above_ceiling',
                price=stated_quantity(price),
                unit=get_unit_label(card_uom.symbol if card_uom else '—'),
                ceiling=stated_quantity(PRICE_MAX),
            )
        data['purchase_price'] = price
    data['uom_id'] = card.uom_id
    return ratio


__all__ = [
    'UNIT_CHOSEN_OVER_TEMPLATE',
    'bridged_uom_category_ids_async',
    'keep_in_card_unit_async',
    'log_unit_chosen_over_template_async',
    'refuse_unconfirmed_unit_difference_async',
]
