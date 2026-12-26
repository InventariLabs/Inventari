"""Goods the books count on a record that may not be standing there.

A record keeps its quantity while its goods are picked for a delivery and
waiting in a box, held for a document, or out with a person: none of those
posts a movement. A flow that compares the shelf with the books (a stock
take) has to know about them, and Core must not read a module's documents or
assignments to find out.

The owning module *registers* a provider here at startup; the reader asks
:func:`away_goods_async` about the records it is looking at.

Graceful degradation: with no provider registered nothing is away, and the
books are compared with the shelf as they stand.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.core.contracts import ItemDTO


@dataclass(frozen=True, kw_only=True)
class AwayGoods:
    """One quantity that may be away from its shelf, and for whom.

    It names either one record (``record_id``: an asset, a unit of its own)
    or a group of stock (product, place, batch, owner) that several records
    may share.
    """

    #: In the product's stock unit, as a record's quantity is.
    quantity: Decimal
    #: What a person recognises it by: a document number, a name, a place.
    holder: str
    #: True when the goods are known to be off the shelf (picked, handed out);
    #: False when they are only held, and only a person at the shelf knows.
    off_the_shelf: bool
    record_id: UUID | None = None
    template_id: UUID | None = None
    location_id: UUID | None = None
    lot_id: UUID | None = None
    owner_id: UUID | None = None


AwayGoodsProvider = Callable[
    ['AsyncSession', UUID, Sequence['ItemDTO']], Awaitable['list[AwayGoods]']
]

_providers: dict[str, AwayGoodsProvider] = {}


def register_away_goods(module: str, provider: AwayGoodsProvider) -> None:
    """Register what one module has away (called by the owning module)."""
    _providers[module] = provider


async def away_goods_async(
    db: AsyncSession, organization_id: UUID, records: Sequence[ItemDTO]
) -> list[AwayGoods]:
    """Everything any module has away from the shelves of *records*."""
    if not records:
        return []
    away: list[AwayGoods] = []
    for provider in list(_providers.values()):
        away.extend(await provider(db, organization_id, records))
    return away
