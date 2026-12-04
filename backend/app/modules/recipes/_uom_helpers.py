"""UOM conversion helpers used by recipe availability checks.

Lives in its own module so tests can import the conversion helpers
directly without pulling in the full CRUD/availability machinery.

Both conversions here delegate to the core converter through the
public API (``core_api.uoms.convert_quantity``) — there is one conversion
mechanism, and its rule is that an impossible conversion is a refusal,
never the same number back. :func:`_convert_qty_to_uom` is the plain
factor ratio and says ``None`` when the measures don't meet.
:func:`convert_qty_for_template` answers the question the shelf cares
about and says ``None`` instead of guessing: a recipe asking for 400 g
and a shelf holding 7 pieces are not comparable until something says
what one piece weighs.
"""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
from typing import Protocol, cast
from uuid import UUID

from app.core.contracts import ProductTemplateDTO, UomDTO


class UomLike(Protocol):
    """Structural type covering the UOM attributes read by conversion helpers.

    Accepts both the ORM ``Uom`` model and the ``UomDTO`` contract (used in
    unit tests), since only ``id``, ``category_id`` and ``factor`` are read.
    """

    @property
    def id(self) -> UUID: ...

    @property
    def category_id(self) -> UUID: ...

    @property
    def factor(self) -> Decimal: ...


class PackagedTemplate(Protocol):
    """The template fields that bridge a countable unit to a physical measure.

    ``weight_value`` / ``volume_value`` state what one stock unit of the
    template amounts to — the column comment says it outright, "1 Piece =
    500g" — which is the only thing that can put pieces and grams on the
    same scale.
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


def _convert_qty_to_uom(
    qty: Decimal,
    source_uom: UomLike | None,
    target_uom: UomLike | None,
) -> Decimal | None:
    """Convert *qty* from *source_uom* to *target_uom* using factor ratio.

    Delegates to the core converter through the public API. Returns
    ``None`` when conversion is impossible (None UOM or cross-category
    mismatch or zero target factor) — a refusal, not the same number
    back.
    """
    from app.core.public_api import core_api

    converted, ok = core_api.uoms.convert_quantity(
        qty,
        cast('UomDTO | None', source_uom),
        cast('UomDTO | None', target_uom),
    )
    return converted if ok else None


def convert_qty_for_template(
    qty: Decimal,
    source_uom: UomLike | None,
    target_uom: UomLike | None,
    template: PackagedTemplate | None = None,
    uoms_by_id: Mapping[UUID, UomLike] | None = None,
) -> Decimal | None:
    """Convert *qty* into *target_uom*, or return None when the measures don't meet.

    Across kinds of unit the answer goes through what one stock unit of
    *template* weighs or holds (``core_api.uoms.convert_for_product``).
    ``None`` is the honest answer for "7 pieces against 400 g with nothing
    saying what a piece weighs". It is not the same answer as "there is
    none left", and callers must not collapse the two.
    """
    from app.core.public_api import core_api

    if source_uom is None and target_uom is None:
        return qty
    converted, ok = core_api.uoms.convert_for_product(
        qty,
        cast('UomDTO | None', source_uom),
        cast('UomDTO | None', target_uom),
        cast('ProductTemplateDTO | None', template),
        cast('Mapping[UUID, UomDTO]', uoms_by_id or {}),
    )
    return converted if ok else None
