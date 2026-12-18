"""What was thrown away, per product: how much, how heavy and what it cost.

A product is its template, or its name where a record has none. The quantity is
said in the records' own units; weight and volume follow
``app.services.items.weight``; money comes from the valuation layers and is
stated only where somebody priced the goods.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.contracts import WastedProductDTO, WastedQuantityDTO, WasteReportDTO
from app.core.db_utils import in_ids
from app.models import Item
from app.models.product_template import ProductTemplate
from app.models.uom import Uom, UomCategory
from app.services.items.weight import line_measure

from ._common import UNCATEGORIZED, rounded

#: The most products one report names, largest first; the totals cover all.
MAX_WASTED_PRODUCTS = 200


@dataclass
class _Product:
    name: str
    category: str
    category_code: str | None
    quantities: dict[str | None, Decimal] = field(default_factory=dict)
    #: Totals in ``kg`` and ``l``.
    measures: dict[str, Decimal] = field(default_factory=dict)
    unmeasured: bool = False
    value: Decimal | None = None
    unpriced: bool = False

    def measure(self, unit: str) -> Decimal | None:
        return None if self.unmeasured else self.measures.get(unit)


async def _records_async(
    db: AsyncSession, organization_id: UUID, item_ids: list[UUID]
) -> dict[UUID, Any]:
    """Each record's product, unit and unit weight."""
    unit_kind, weight_unit, weight_kind = (
        aliased(UomCategory),
        aliased(Uom),
        aliased(UomCategory),
    )
    rows = await db.execute(
        select(
            Item.id,
            Item.template_id,
            ProductTemplate.name.label('product_name'),
            Uom.symbol,
            Uom.factor,
            unit_kind.name.label('uom_category'),
            ProductTemplate.weight_value,
            weight_unit.factor.label('weight_factor'),
            weight_kind.name.label('weight_category'),
        )
        .outerjoin(ProductTemplate, Item.template_id == ProductTemplate.id)
        .outerjoin(Uom, Item.uom_id == Uom.id)
        .outerjoin(unit_kind, Uom.category_id == unit_kind.id)
        .outerjoin(weight_unit, ProductTemplate.weight_uom_id == weight_unit.id)
        .outerjoin(weight_kind, weight_unit.category_id == weight_kind.id)
        .where(Item.organization_id == organization_id, in_ids(Item.id, item_ids))
    )
    return {row.id: row for row in rows.all()}


def _total(values: list[Decimal | None]) -> float | None:
    known = [value for value in values if value is not None]
    return rounded(sum(known, Decimal('0')), 3) if known else None


async def waste_report_async(
    db: AsyncSession,
    organization_id: UUID,
    lines: Sequence[Any],
    costs: dict[UUID, tuple[Decimal, bool]],
) -> WasteReportDTO:
    """The report over *lines*, one per wasted record (``item_id``, ``name``,
    ``category_name``, ``category_code``, ``quantity``), priced by *costs*
    (see ``outflow_cost_by_item_async``)."""
    records = await _records_async(db, organization_id, [x.item_id for x in lines])
    products: dict[UUID | str, _Product] = {}
    for line in lines:
        record = records[line.item_id]
        product = products.setdefault(
            record.template_id or line.name,
            _Product(
                name=record.product_name or line.name,
                category=line.category_name or UNCATEGORIZED,
                category_code=line.category_code,
            ),
        )
        quantity = Decimal(str(round(line.quantity, 3)))
        product.quantities[record.symbol] = (
            product.quantities.get(record.symbol, Decimal('0')) + quantity
        )
        measure = line_measure(
            quantity,
            uom_category=record.uom_category,
            uom_factor=record.factor,
            weight_value=record.weight_value,
            weight_uom_factor=record.weight_factor,
            weight_uom_category=record.weight_category,
        )
        if measure is None:
            product.unmeasured = True
        else:
            amount, unit = measure
            product.measures[unit] = product.measures.get(unit, Decimal('0')) + amount
        value, whole = costs.get(line.item_id, (Decimal('0'), False))
        # A layer nobody priced holds 0.00, which is not a price.
        if whole or value > 0:
            product.value = (product.value or Decimal('0')) + value
        product.unpriced = product.unpriced or not whole

    ranked = sorted(
        products.values(),
        key=lambda p: (
            p.value is None,
            -(p.value or Decimal('0')),
            -sum(p.measures.values(), Decimal('0')),
            p.name.casefold(),
            p.name,
        ),
    )
    values = [p.value for p in ranked if p.value is not None]
    return WasteReportDTO(
        products=[
            WastedProductDTO(
                name=p.name,
                category=p.category,
                category_code=p.category_code,
                quantities=[
                    WastedQuantityDTO(quantity=float(amount), unit=symbol)
                    for symbol, amount in sorted(
                        p.quantities.items(), key=lambda x: x[0] or ''
                    )
                ],
                weight_kg=_total([p.measure('kg')]),
                volume_l=_total([p.measure('l')]),
                value=None if p.value is None else rounded(p.value),
                partly_unpriced=p.value is not None and p.unpriced,
            )
            for p in ranked[:MAX_WASTED_PRODUCTS]
        ],
        product_count=len(ranked),
        weight_kg=_total([p.measure('kg') for p in ranked]),
        volume_l=_total([p.measure('l') for p in ranked]),
        unmeasured_count=sum(1 for p in ranked if p.unmeasured or not p.measures),
        value=rounded(sum(values, Decimal('0'))) if values else None,
        unpriced_count=sum(1 for p in ranked if p.unpriced),
    )
