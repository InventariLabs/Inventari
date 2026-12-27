"""What a module settles when two products become one.

Core points every reference to the merged product at the kept one, and where
both have a row that may exist once (a price, a tax rate) the kept product's
row stays. A module that would lose something by that rule registers a handler
here: it runs before anything is moved, settles its own rows or refuses the
merge.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING
from uuid import UUID

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession


@dataclass(frozen=True, kw_only=True)
class ProductMerge:
    """The two products of one merge, both the organization's own."""

    organization_id: UUID
    kept_id: UUID
    merged_id: UUID
    #: How a person reads the product that goes away.
    merged_name: str


ProductMergeHandler = Callable[['AsyncSession', ProductMerge], Awaitable[None]]

_handlers: dict[str, ProductMergeHandler] = {}


def register_product_merge(module: str, handler: ProductMergeHandler) -> None:
    """Register one module's handler (called by the owning module)."""
    _handlers[module] = handler


async def settle_product_merge_async(db: AsyncSession, merge: ProductMerge) -> None:
    """Let every module settle *merge*; a refusal stops it with nothing moved."""
    for handler in list(_handlers.values()):
        await handler(db, merge)
