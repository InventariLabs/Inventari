"""Read-only service for Units of Measure."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from decimal import ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP, Decimal
from typing import Any, NamedTuple, Protocol
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import ServiceRejectionError
from app.core.money import quantise
from app.i18n.service import get_unit_label, stated_quantity
from app.models.uom import Uom
from app.schemas.validators import QUANTITY_MAX, QUANTITY_STEP


class UomLike(Protocol):
    """Structural UoM contract for conversion — satisfied by both the
    ``Uom`` ORM model and the CoreAPI ``UomDTO``."""

    id: UUID
    category_id: UUID
    factor: Decimal
    #: The smallest step the unit is counted in. Read through
    #: :func:`quantity_step` rather than directly — a unit may name a step
    #: finer than the quantity columns can keep.
    rounding: Decimal


def convert_quantity(
    qty: Decimal,
    source: UomLike | None,
    target: UomLike | None,
) -> tuple[Decimal, bool]:
    """Convert *qty* from *source* to *target* by their category ``factor``.

    Returns ``(converted, True)``, or ``(qty, False)`` when either unit is
    missing, the categories differ or the target factor is zero: report it in
    its own unit. Packaging units (pack, can, bottle, box, bag) each have their
    own category: the packaging-to-contents ratio belongs to the product.
    """
    if source is None or target is None:
        return qty, False
    if source.id == target.id:
        return qty, True
    if source.category_id != target.category_id:
        return qty, False
    if target.factor == 0:
        return qty, False
    return qty * source.factor / target.factor, True


def quantity_step(uom: UomLike | None) -> Decimal:
    """The step a quantity stated in *uom* is counted in.

    ``Uom.rounding``, floored at the quantity columns' scale, which would round
    a finer step away silently; a unit that names no step gets that scale too.
    So does zero or less, which would let such a unit take a fraction: no
    catalogue unit has it and the API cannot create one.
    """
    raw = getattr(uom, 'rounding', None) if uom is not None else None
    if raw is None:
        return QUANTITY_STEP
    step = Decimal(str(raw)).normalize()
    if step == step.to_integral_value():
        step = step.quantize(Decimal('1'))
    return step if step > QUANTITY_STEP else QUANTITY_STEP


#: How far above a step, in steps, a value still counts as on it. ``Decimal``
#: division leaves last-place noise (3 eggs × 5/3 is 5.000...001), which
#: rounding up would read as 6. No quantity a reader can state is this close.
_STEP_NOISE = Decimal('1e-12')


def _on_step(qty: Decimal, step: Decimal, rounding: str) -> Decimal:
    if step <= 0:
        return qty
    steps = qty / step
    whole = abs(steps).to_integral_value(rounding=ROUND_FLOOR)
    # ``whole`` is zero below one step, and part of a step is a step: the
    # band only excuses a value that is already a multiple of one.
    if whole and abs(steps) - whole <= _STEP_NOISE:
        steps = whole if steps >= 0 else -whole
    return steps.quantize(Decimal('1'), rounding=rounding) * step


def quantize_to_uom(qty: Decimal, uom: UomLike | None) -> Decimal:
    """*qty* on the nearest step of *uom*: the rounding a reading takes.

    For what was scanned, taken or written in a recipe, as
    :func:`app.schemas.validators.quantize_quantity` does at the door.
    """
    return _on_step(qty, quantity_step(uom), ROUND_HALF_UP)


def round_up_to_uom(qty: Decimal, uom: UomLike | None) -> Decimal:
    """*qty* rounded up to a step of *uom*: the rounding a requirement takes.

    The nearest step can be zero: a third of an egg would buy and pick none.
    """
    return _on_step(qty, quantity_step(uom), ROUND_CEILING)


def is_on_uom_step(qty: Decimal, uom: UomLike | None) -> bool:
    """Whether *qty* already sits on one of *uom*'s steps.

    With the allowance for a quotient's noise that :func:`round_up_to_uom`
    makes (``_STEP_NOISE``), so no rounding is explained where none happened.
    """
    step = quantity_step(uom)
    if step <= 0:
        return True
    return abs(round_up_to_uom(qty, uom) - qty) <= step * _STEP_NOISE


class CategorisedUom(UomLike, Protocol):
    """A unit that also says whether it is its category's reference."""

    is_reference: bool
    symbol: str


class CanonicalMeasure(NamedTuple):
    """A quantity restated in its category's reference unit."""

    amount: Decimal
    #: The reference unit's symbol — ``g`` for the weight family,
    #: ``ml`` for volume — so the caller knows what was answered.
    symbol: str


def canonical_measure(
    qty: Decimal,
    uom: UomLike | None,
    uoms: Iterable[CategorisedUom],
) -> CanonicalMeasure | None:
    """:func:`to_canonical_measure_async` over units the caller has loaded.

    *uoms* must hold the reference unit of *uom*'s category; a list of every
    unit the organization may see does.
    """
    if uom is None:
        return None
    reference = next(
        (u for u in uoms if u.category_id == uom.category_id and u.is_reference),
        None,
    )
    if reference is None:
        return None
    converted, ok = convert_quantity(qty, uom, reference)
    if not ok:
        return None
    return CanonicalMeasure(converted, reference.symbol)


async def to_canonical_measure_async(
    db: AsyncSession,
    qty: Decimal,
    uom: UomLike | None,
) -> CanonicalMeasure | None:
    """Express *qty* in the reference unit of *uom*'s own category.

    Grams for weight, millilitres for volume: ask this rather than keep a
    private conversion table. ``None`` when there is no unit, no reference row
    or the conversion refuses, never a silently unchanged quantity.
    """
    if uom is None:
        return None
    result = await db.scalars(
        select(Uom).where(
            Uom.category_id == uom.category_id,
            Uom.is_reference.is_(True),
        )
    )
    return canonical_measure(qty, uom, result.all())


async def get_uom_by_symbol_async(
    db: AsyncSession, symbol: str, organization_id: UUID | None = None
) -> Uom | None:
    """Async: return the Uom row whose ``symbol`` matches exactly, or None."""
    from app.models.uom import Uom

    query = select(Uom).where(Uom.symbol == symbol)
    if organization_id is not None:
        query = query.where(
            or_(Uom.organization_id == organization_id, Uom.organization_id.is_(None))
        ).order_by(Uom.organization_id.is_(None))
    result = await db.scalars(query)
    return result.first()


async def get_uom_async(
    db: AsyncSession, uom_id: UUID, organization_id: UUID | None = None
) -> Uom | None:
    """Async: return the Uom row for *uom_id*, or None.

    With *organization_id* only that organization's or a system unit
    (``organization_id IS NULL``). ``None`` is an unscoped read, for internal conversions whose ids
    came from org-scoped lookups; a caller that holds a tenant passes it.
    """
    from app.models.uom import Uom

    query = select(Uom).where(Uom.id == uom_id)
    if organization_id is not None:
        query = query.where(
            or_(Uom.organization_id == organization_id, Uom.organization_id.is_(None))
        )
    result = await db.scalars(query)
    return result.first()


async def existing_uom_ids_async(
    db: AsyncSession, uom_ids: set[UUID], organization_id: UUID
) -> set[UUID]:
    """Async: return the subset of *uom_ids* that have a row, in one query.

    Only the organization's own units and the system catalogue count.
    """
    from app.models.uom import Uom

    result = await db.scalars(
        select(Uom.id).where(
            Uom.id.in_(uom_ids),
            (Uom.organization_id == organization_id) | (Uom.organization_id.is_(None)),
        )
    )
    return set(result.all())


async def list_uoms_for_org_async(db: AsyncSession, organization_id: UUID) -> list[Uom]:
    """Return all Uom rows visible to *organization_id* using an AsyncSession."""
    from app.models.uom import Uom

    result = await db.scalars(
        select(Uom).where(
            or_(Uom.organization_id == organization_id, Uom.organization_id.is_(None))
        )
    )
    return list(result.all())


async def list_uom_categories_for_org_async(
    db: AsyncSession, organization_id: UUID
) -> list[Any]:
    """Return all UomCategory rows visible to *organization_id* with eager-loaded uoms."""
    from app.models.uom import UomCategory

    result = await db.scalars(
        select(UomCategory)
        .options(selectinload(UomCategory.uoms))
        .where(
            or_(
                UomCategory.organization_id == organization_id,
                UomCategory.organization_id.is_(None),
            )
        )
    )
    return list(result.all())


def _kept_decimal_places(step: Decimal) -> int:
    """How many decimal places *step* really keeps: 2 for 0.01.

    ``numeric(12, 6)`` reads it back as ``0.010000``, whose scale says 6.
    """
    return abs(int(step.normalize().as_tuple().exponent))


async def validate_quantity_precision_async(
    db: AsyncSession,
    uom_id: UUID,
    quantity: Decimal,
    organization_id: UUID | None = None,
    *,
    allow_open_remainder: bool = False,
) -> None:
    """Async: refuse a *quantity* the given UoM cannot hold.

    Raises ``ServiceRejectionError``, in the request's language and naming the
    unit by its label. A negative quantity is refused too, for callers with no
    schema in front.

    With *organization_id*, a unit that organization cannot see is refused like
    an unknown one, or a stranger's step would apply to its stock. Without it
    the lookup is unscoped, for ids that came from org-scoped rows, and an
    unknown unit passes.

    *allow_open_remainder*: the quantity is what an opened package holds, so a
    counted unit also takes a fraction below one. Only the caller holds the
    record to know that; a new record keeps the whole-number rule.
    """
    if uom_id is None:
        return
    if quantity < 0:
        raise ServiceRejectionError('uom_quantity_non_negative')
    if quantity > QUANTITY_MAX:
        # Refused before the step remainder, which decimal cannot take of a
        # number this much larger than the step.
        raise ServiceRejectionError(
            'item_quantity_above_ceiling',
            quantity=stated_quantity(quantity),
            ceiling=stated_quantity(QUANTITY_MAX),
        )
    query = select(Uom).where(Uom.id == uom_id)
    if organization_id is not None:
        query = query.where(
            or_(Uom.organization_id == organization_id, Uom.organization_id.is_(None))
        )
    result = await db.scalars(query)
    uom = result.first()
    if uom is None:
        if organization_id is not None:
            raise ServiceRejectionError('uom_not_found')
        return
    rounding = Decimal(str(uom.rounding))
    if rounding >= Decimal('1'):
        # 1.5 pcs is two records; a part below one is what is left of an opened
        # package.
        part_of_one = Decimal('0') < quantity < Decimal('1')
        if quantity != quantity.to_integral_value() and not (
            allow_open_remainder and part_of_one
        ):
            raise ServiceRejectionError(
                'uom_quantity_requires_whole_number',
                unit=get_unit_label(uom.symbol),
                quantity=stated_quantity(quantity),
            )
    else:
        remainder = quantity % rounding
        tolerance = rounding / Decimal('1000')
        if remainder > tolerance and (rounding - remainder) > tolerance:
            raise ServiceRejectionError(
                'uom_quantity_too_many_decimal_places',
                unit=get_unit_label(uom.symbol),
                places=_kept_decimal_places(rounding),
                quantity=stated_quantity(quantity),
            )


#: Decimals a stock quantity is kept to — the scale of every quantity column
#: in the schema (``numeric(12,3)``).
STOCK_PLACES = 3


async def to_stock_uom_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID | None,
    quantity: Decimal,
    uom_id: UUID | None,
    *,
    moving: bool = False,
) -> Decimal:
    """Express *quantity*, stated in *uom_id*, in the product's stock unit.

    Stock and movements carry a number and no unit, so every entry is converted
    into the product's one stock unit: 500 g received into a product kept in
    kilograms must not become 500 kg. Refuses rather than guesses when the
    units do not convert. The quantity passes through when either side names no
    unit, as many older products do not.

    *moving*: the answer is about to be posted as stock, so an amount that is not
    nothing and would be kept as nothing is refused.
    """
    from app.models.product_template import ProductTemplate

    if uom_id is None or product_template_id is None:
        return quantity
    # Org-scoped like the valuation lookups: only a global template or the
    # caller's own may decide the unit. ``db.get``, so a posting that already
    # holds the card asks nobody.
    template = await db.get(ProductTemplate, product_template_id)
    template_uom_id = (
        template.uom_id
        if template is not None and template.organization_id in (organization_id, None)
        else None
    )
    if template_uom_id is None or template_uom_id == uom_id:
        return quantity

    source = await db.get(Uom, uom_id)
    target = await db.get(Uom, template_uom_id)
    converted, ok = convert_quantity(quantity, source, target)
    if not ok:
        raise ServiceRejectionError(
            'uom_conversion_unavailable',
            unit=get_unit_label(source.symbol if source else str(uom_id)),
            stock_unit=get_unit_label(
                target.symbol if target else str(template_uom_id)
            ),
        )
    # Rounded here, half away from zero, not by the column: the code that
    # computed the number can then recognise it later.
    kept = quantise(converted, STOCK_PLACES)
    if moving and converted and not kept:
        assert target is not None  # the units converted
        raise ServiceRejectionError(
            'uom_quantity_too_many_decimal_places',
            unit=get_unit_label(target.symbol),
            places=STOCK_PLACES,
            quantity=stated_quantity(converted),
        )
    return kept


async def convert_exactly_async(
    db: AsyncSession,
    organization_id: UUID,
    quantity: Decimal,
    source_id: UUID,
    target_id: UUID | None,
) -> Decimal:
    """*quantity*, said in one unit, as the number a record kept in another holds.

    Refused, never rounded: between units of different kinds, onto a record that
    names no unit, and where the result is finer than the quantity columns keep.
    The target unit's own step is the caller's to ask.
    """
    source = await get_uom_async(db, source_id, organization_id)
    if source is None:
        raise ServiceRejectionError('uom_not_found')
    target = (
        await get_uom_async(db, target_id, organization_id)
        if target_id is not None
        else None
    )
    if target is None:
        raise ServiceRejectionError(
            'uom_record_has_no_unit', unit=get_unit_label(source.symbol)
        )
    converted, ok = convert_quantity(quantity, source, target)
    if not ok:
        raise ServiceRejectionError(
            'uom_conversion_unavailable',
            unit=get_unit_label(source.symbol),
            stock_unit=get_unit_label(target.symbol),
        )
    if converted % QUANTITY_STEP:
        raise ServiceRejectionError(
            'uom_quantity_too_many_decimal_places',
            unit=get_unit_label(target.symbol),
            places=_kept_decimal_places(quantity_step(target)),
            quantity=stated_quantity(converted),
        )
    return converted


class PackagedProduct(Protocol):
    """The product fields that bridge a unit of stock to a physical measure.

    ``weight_value`` / ``volume_value`` say what one stock unit amounts to
    ("1 piece = 500 g"). ``ProductTemplate`` and ``ProductTemplateDTO`` fit.
    """

    @property
    def uom_id(self) -> UUID | None: ...

    @property
    def weight_value(self) -> Decimal | float | None: ...

    @property
    def weight_uom_id(self) -> UUID | None: ...

    @property
    def volume_value(self) -> Decimal | float | None: ...

    @property
    def volume_uom_id(self) -> UUID | None: ...


def convert_quantity_for_product(
    qty: Decimal,
    source: UomLike | None,
    target: UomLike | None,
    product: PackagedProduct | None,
    uoms_by_id: Mapping[UUID, UomLike],
) -> tuple[Decimal, bool]:
    """:func:`convert_quantity`, reading across kinds through *product*.

    Grams against stock in pieces or litres convert only where the product says
    what one stock unit weighs or holds (units looked up in *uoms_by_id*);
    otherwise ``(qty, False)``.
    """
    converted, ok = convert_quantity(qty, source, target)
    if ok or source is None or target is None or product is None:
        return converted, ok
    if source.category_id == target.category_id:
        return qty, False
    bridged = _bridge(qty, source, target, product, uoms_by_id)
    return (qty, False) if bridged is None else (bridged, True)


def _bridge(
    qty: Decimal,
    source: UomLike,
    target: UomLike,
    product: PackagedProduct,
    uoms_by_id: Mapping[UUID, UomLike],
) -> Decimal | None:
    """Cross the category boundary using what one stock unit measures."""
    stock = uoms_by_id.get(product.uom_id) if product.uom_id else None
    for value, measure_id in (
        (product.weight_value, product.weight_uom_id),
        (product.volume_value, product.volume_uom_id),
    ):
        measure = uoms_by_id.get(measure_id) if measure_id else None
        if not value or measure is None:
            continue
        per_unit = Decimal(str(value))
        if target.category_id == measure.category_id != source.category_id:
            # Counted stock asked about in a physical measure. A source of a
            # third kind (packs of a product kept in pieces) is refused:
            # nothing says how many pieces a pack holds.
            if stock is not None and source.category_id != stock.category_id:
                return None
            units, ok = (
                (qty, True) if stock is None else convert_quantity(qty, source, stock)
            )
            if not ok:
                return None
            measured, ok = convert_quantity(units * per_unit, measure, target)
            return measured if ok else None
        if source.category_id == measure.category_id != target.category_id:
            # A physical measure asked about in counted stock. A product with
            # no stock unit leaves the bare quotient in the target's scale.
            measured, ok = convert_quantity(qty, source, measure)
            if not ok:
                return None
            if stock is None:
                return measured / per_unit
            if target.category_id != stock.category_id:
                return None
            counted, ok = convert_quantity(measured / per_unit, stock, target)
            return counted if ok else None
    return None
