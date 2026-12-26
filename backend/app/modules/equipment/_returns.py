"""A hand-out that ends, told to the modules that handed the asset out.

A module that opens assignments keeps its own record of what is out. It
registers here and hears of every return, whichever door of the register
closed the assignment. The register knows none of them by name.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession


@dataclass(frozen=True)
class EquipmentReturnDTO:
    """One assignment closed: which, when, and how the asset came back."""

    assignment_id: UUID
    item_id: UUID
    returned_at: datetime
    condition: str | None
    note: str | None


# ``(db, org_id, returned, user_id)``. A listener writes in the return's own
# transaction, so what it refuses or fails at undoes the return with it.
ReturnListener = Callable[
    [AsyncSession, UUID, EquipmentReturnDTO, UUID], Awaitable[None]
]

_listeners: dict[str, ReturnListener] = {}


def register_return_listener(module: str, listener: ReturnListener) -> None:
    """Call *listener* for every return; a module registers one, at import."""
    _listeners[module] = listener


async def tell_return_async(
    db: AsyncSession, org_id: UUID, returned: EquipmentReturnDTO, user_id: UUID
) -> None:
    """Announce a return to the listeners, before the assignment is written.

    A listener takes its own row locks, so it runs while the return holds
    none on the assignment: the same order the listener's own writes take.
    """
    for listener in _listeners.values():
        await listener(db, org_id, returned, user_id)
