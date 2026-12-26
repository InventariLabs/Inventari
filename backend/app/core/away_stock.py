"""Goods the books count on a record that may not be standing there.

Picked, held or handed-out goods post no movement, yet a stock take must know
of them, and Core must not read a module's documents. The owning module
registers a provider at startup. With none, nothing is away.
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

    It names either a record (``record_id``) or a stock group (product, place,
    batch, owner) that several records may share.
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
