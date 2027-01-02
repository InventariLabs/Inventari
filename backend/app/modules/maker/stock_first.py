"""What an intermediate product already has on the shelf, before it is made.

A formula line whose ingredient has a recipe of its own (dough in the bread) is
taken from its own stock first, and only the uncovered part is made. A batch on
hold counts for the split: the run comes up short of the intermediate rather than
making it again from raw materials. A line marked ``make_fresh`` does that.

Every reader of a plan (availability, the preview, the cost estimate, the
shortage list, completion) explodes through the same ``StockPool``, so they
cannot disagree about the split. A pool is spent as it is asked: two lines
naming one intermediate do not both count the same dough. Leaves are not asked
here; the draw takes them from the shelf.
"""

from __future__ import annotations

from collections.abc import Iterable
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import LotStatus, ProductTemplateDTO, UomDTO
from app.core.public_api import core_api

#: A hold somebody lifts again, unlike a recall or a passed date.
_ON_HOLD = {LotStatus.HELD, LotStatus.QUARANTINED}


async def held_stock(
    db: AsyncSession,
    organization_id: UUID,
    template_ids: list[UUID],
    *,
    location_id: UUID | None = None,
) -> dict[UUID, Decimal]:
    """What stands on the shelf in batches on hold, per product, in its stock unit.

    A held batch past its date is left out: releasing it would not make it
    usable. Without *location_id*, the organization's own places.
    """
    if not template_ids:
        return {}
    quants = [
        quant
        for quant in await core_api.stock.list_quants_async(
            db,
            organization_id,
            storage_location_id=location_id,
            product_template_ids=template_ids,
        )
        if quant.lot_id is not None and quant.available_quantity > 0
    ]
    if not quants:
        return {}
    today = await core_api.organizations.today_async(db, organization_id)
    held = {
        lot.id
        for lot in await core_api.stock.get_lots_by_ids_async(
            db, organization_id, sorted({q.lot_id for q in quants if q.lot_id})
        )
        if lot.status in _ON_HOLD
        and not any(d and d < today for d in (lot.use_by_date, lot.expiry_date))
    }
    away = (
        {}
        if location_id
        else await core_api.locations.partner_by_place_async(db, organization_id)
    )
    totals: dict[UUID, Decimal] = {}
    for quant in quants:
        if quant.lot_id in held and quant.location_id not in away:
            totals[quant.product_template_id] = (
                totals.get(quant.product_template_id, Decimal('0'))
                + quant.available_quantity
            )
    return totals


class _Loaded:
    """What the shelf holds, read once and shared by every fork of a pool."""

    def __init__(self) -> None:
        self.stock: dict[UUID, Decimal] = {}
        self.held: dict[UUID, Decimal] = {}
        self.products: dict[UUID, ProductTemplateDTO | None] = {}
        self.uoms: dict[UUID, UomDTO] | None = None


class StockPool:
    """Available stock per intermediate, spent as the explosion takes from it.

    *location_id* is the scope the availability check judges a run under: the
    run's own shelf under PER_LOCATION, everything (None) under GLOBAL, so the
    pool and the draw that follows read the same stock.
    """

    def __init__(
        self,
        db: AsyncSession,
        organization_id: UUID,
        location_id: UUID | None,
        *,
        _loaded: _Loaded | None = None,
    ) -> None:
        self._db = db
        self._org = organization_id
        self._location_id = location_id
        self._loaded = _loaded if _loaded is not None else _Loaded()
        self._used: dict[UUID, Decimal] = {}

    @property
    def spent(self) -> bool:
        """Whether the explosion took anything from this pool."""
        return any(qty > 0 for qty in self._used.values())

    def fork(self) -> StockPool:
        """A pool with nothing spent yet, over the stock this one already read."""
        return StockPool(self._db, self._org, self._location_id, _loaded=self._loaded)

    async def ensure(self, template_ids: Iterable[UUID]) -> None:
        """Read the stock of the templates not read yet, in one round."""
        loaded = self._loaded
        missing = sorted({tid for tid in template_ids if tid not in loaded.products})
        if not missing:
            return
        quants = await core_api.stock.list_quants_async(
            self._db,
            self._org,
            storage_location_id=self._location_id,
            product_template_ids=missing,
            drawable_only=True,
        )
        for quant in quants:
            if quant.available_quantity > 0:
                loaded.stock[quant.product_template_id] = (
                    loaded.stock.get(quant.product_template_id, Decimal('0'))
                    + quant.available_quantity
                )
        loaded.held.update(
            await held_stock(
                self._db, self._org, missing, location_id=self._location_id
            )
        )
        templates = await core_api.product_templates.get_many_async(
            self._db, self._org, missing
        )
        for tid in missing:
            loaded.products[tid] = templates.get(tid)
        if loaded.uoms is None:
            loaded.uoms = {
                uom.id: uom
                for uom in await core_api.uoms.list_for_org_async(self._db, self._org)
            }

    def on_hand(self, template_id: UUID) -> Decimal:
        """What the shelf has to draw of *template_id*, in its own stock unit."""
        return self._loaded.stock.get(template_id, Decimal('0'))

    def on_hand_in(self, template_id: UUID, line_uom_id: UUID | None) -> Decimal | None:
        """What the shelf holds of *template_id*, in the unit a line names.

        ``None`` when the line's unit cannot be converted to the stock's,
        where :meth:`take` takes nothing.
        """
        return self._in_line_unit(template_id, self.on_hand(template_id), line_uom_id)

    def held_in(self, template_id: UUID, line_uom_id: UUID | None) -> Decimal | None:
        """What stands on hold of *template_id*, in the unit a line names.

        ``None`` where nothing does, or the units cannot be converted.
        """
        held = self._loaded.held.get(template_id)
        return self._in_line_unit(template_id, held, line_uom_id) if held else None

    def _in_line_unit(
        self, template_id: UUID, qty: Decimal, line_uom_id: UUID | None
    ) -> Decimal | None:
        product = self._loaded.products.get(template_id)
        stock_uom_id = product.uom_id if product else None
        if line_uom_id is None or stock_uom_id is None or line_uom_id == stock_uom_id:
            return qty
        uoms = self._loaded.uoms or {}
        converted, ok = core_api.uoms.convert_for_product(
            qty, uoms.get(stock_uom_id), uoms.get(line_uom_id), product, uoms
        )
        return converted if ok else None

    def take(
        self, template_id: UUID, qty: Decimal, line_uom_id: UUID | None
    ) -> Decimal:
        """Take up to *qty* (in the line's unit) from the shelf; return what was taken.

        Usable stock goes first, then what is on hold. The return is in the
        line's unit too, for the caller to subtract from the line's need. A line whose unit cannot be converted to the stock's takes nothing, so
        the run makes the whole quantity.
        """
        if qty <= 0:
            return Decimal('0')
        loaded = self._loaded
        product = loaded.products.get(template_id)
        stock_uom_id = product.uom_id if product else None
        need_in_stock_unit = qty
        if (
            line_uom_id is not None
            and stock_uom_id is not None
            and line_uom_id != stock_uom_id
        ):
            uoms = loaded.uoms or {}
            need_in_stock_unit, ok = core_api.uoms.convert_for_product(
                qty,
                uoms.get(line_uom_id),
                uoms.get(stock_uom_id),
                product,
                uoms,
            )
            if not ok:
                return Decimal('0')
        left = (
            loaded.stock.get(template_id, Decimal('0'))
            + loaded.held.get(template_id, Decimal('0'))
            - self._used.get(template_id, Decimal('0'))
        )
        if left <= 0:
            return Decimal('0')
        if left >= need_in_stock_unit:
            self._used[template_id] = (
                self._used.get(template_id, Decimal('0')) + need_in_stock_unit
            )
            return qty
        self._used[template_id] = self._used.get(template_id, Decimal('0')) + left
        return qty * left / need_in_stock_unit
