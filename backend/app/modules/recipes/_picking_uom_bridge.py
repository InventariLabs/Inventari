"""Put the recipe's measure and the shelf's measure on one scale, or refuse.

Picking takes an amount in the item's own unit. When nothing records how that unit
relates to the recipe's, the answer is ``None``: comparing raw digits would let "500
g" swallow a whole piece.
"""

from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID

from app.core.public_api import core_api
from app.i18n.service import get_current_lang

from ._uom_helpers import convert_line_qty_for_template, convert_qty_for_template
from .unit_conversion_service import (
    conversion_for_line,
    index_conversions,
    list_conversions,
)

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.core.contracts import ItemDTO, UomDTO

    from .models import RecipeIngredient


class UnitBridge:
    """What the recipe asks for, expressed against one item on the shelf."""

    def __init__(
        self,
        needed_in_item_uom: Decimal | None,
        required_uom_symbol: str | None,
        available_uom_symbol: str | None,
        required_uom: UomDTO | None = None,
    ) -> None:
        self.needed_in_item_uom = needed_in_item_uom
        self.required_uom_symbol = required_uom_symbol
        self.available_uom_symbol = available_uom_symbol
        #: The recipe's own unit, so the caller can restate progress in it without
        #: loading the unit table again.
        self.required_uom = required_uom

    @property
    def comparable(self) -> bool:
        return self.needed_in_item_uom is not None


async def bridge_needed_quantity(
    db: AsyncSession,
    org_id: UUID,
    ingredient: RecipeIngredient,
    scanned_item: ItemDTO,
    needed: Decimal,
    uoms: dict[UUID, UomDTO] | None = None,
) -> UnitBridge:
    """Express *needed* (the ingredient's unit) in the scanned item's unit.

    Two bare numbers pass straight through when neither side names a unit; refusing
    them would block picking for every product without one.
    """
    if uoms is None:
        uoms = {
            uom.id: uom for uom in await core_api.uoms.list_for_org_async(db, org_id)
        }
    source = uoms.get(ingredient.uom_id) if ingredient.uom_id else None
    target = uoms.get(scanned_item.uom_id) if scanned_item.uom_id else None

    template = None
    if scanned_item.template_id:
        templates = await core_api.product_templates.get_many_async(
            db, org_id, [scanned_item.template_id]
        )
        template = templates.get(scanned_item.template_id)

    converted = convert_qty_for_template(needed, source, target, template, uoms)
    if converted is None and source is not None:
        # No factor reaches the shelf's unit from a household measure; the conversion
        # table knows what one tablespoon of this ingredient is.
        rows = await list_conversions(db, org_id, get_current_lang())
        household = conversion_for_line(
            index_conversions(rows), ingredient.name, source.symbol
        )
        if household is not None:
            converted = convert_line_qty_for_template(
                needed,
                source,
                target,
                template,
                uoms,
                household=household,
                household_uom=source,
                uoms_by_symbol={uom.symbol: uom for uom in uoms.values()},
            )
    return UnitBridge(
        # ``uom=None``: only the quantity column's scale applies, not the item unit's
        # step. An opened package holds a fraction of a piece, and rounding half a
        # one-kilogram piece up to a whole would take twice what the recipe asks for.
        needed_in_item_uom=core_api.uoms.quantize(converted, None)
        if converted is not None
        else None,
        required_uom_symbol=source.symbol if source else None,
        available_uom_symbol=target.symbol if target else scanned_item.uom_symbol,
        required_uom=source,
    )
