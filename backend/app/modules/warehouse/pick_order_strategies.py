"""How the warehouse is walked: the picking order.

The default goes by the location numbers, then code and name. A module registers
another way (a zone first, a computed route) under a name at import, and the
organization chooses one in the warehouse settings. The default applies when
nothing is chosen or the chosen strategy's module is switched off.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import PickOrderLineDTO
from app.core.exceptions import ContractViolationError
from app.core.public_api import core_api

#: ``(db, org_id, lines) -> the same lines in pick order``; each line carries the
#: product, quantity, shelf and its path. Asked inside the session start's
#: transaction: it must not commit.
PickOrderStrategy = Callable[
    [AsyncSession, UUID, list[PickOrderLineDTO]],
    Awaitable[Sequence[PickOrderLineDTO]],
]

#: The walk the warehouse does when nobody has chosen: the order the
#: locations are numbered.
DEFAULT_PICK_ORDER_STRATEGY = 'location_sequence'

#: A level of the path where a location carries no number: after every number.
_UNNUMBERED = (True, 0)

_STRATEGIES: dict[str, tuple[str, PickOrderStrategy]] = {}


def register_pick_order_strategy(
    module: str, name: str, strategy: PickOrderStrategy
) -> None:
    """Claim a way of walking the warehouse under one name.

    The settings offer it as ``<module>:pickOrderStrategies.<name>``. The stored
    choice is the name alone, so a name another module holds is refused; the same
    module registering it again replaces the entry (reloads, tests).
    """
    held = _STRATEGIES.get(name)
    if held is not None and held[0] != module:
        raise ContractViolationError(
            f'Pick-order strategy {name!r} is registered by module '
            f'{held[0]!r}; module {module!r} must register under another name'
        )
    _STRATEGIES[name] = (module, strategy)


def pick_order_strategies() -> dict[str, tuple[str, PickOrderStrategy]]:
    """The registered strategies by name, each beside the module that owns it."""
    return dict(_STRATEGIES)


def strategy_label_key(module: str, name: str) -> str:
    """The catalogue key the settings name this strategy by.

    The form a module setting's ``title_key`` takes; the screen falls back to the
    bare name.
    """
    return f'{module}:pickOrderStrategies.{name}'


async def resolve_pick_order_strategy_async(
    db: AsyncSession, org_id: UUID
) -> PickOrderStrategy:
    """The strategy this organization walks by: the default, never a refusal.

    Nothing chosen, an unregistered name and a switched-off module all answer the
    default, so the session still starts.
    """
    from .document_profile_service import get_profile

    profile = await get_profile(db, org_id)
    name = profile.pick_order_strategy if profile is not None else None
    entry = _STRATEGIES.get(name) if name else None
    if entry is not None:
        module, strategy = entry
        if await core_api.organizations.is_module_enabled_async(db, org_id, module):
            return strategy
    return _STRATEGIES[DEFAULT_PICK_ORDER_STRATEGY][1]


async def _order_by_location_sequence(
    db: AsyncSession, org_id: UUID, lines: list[PickOrderLineDTO]
) -> Sequence[PickOrderLineDTO]:
    """Order lines by the location numbers, each ancestor's then the location's.

    A level without a number comes after the numbered ones; equal paths fall back
    to code, then name. Lines with no location come last.
    """
    depth = max((len(line.location_path) for line in lines), default=0)

    def walk_key(line: PickOrderLineDTO) -> tuple[Any, ...]:
        path = [
            (step.sequence is None, step.sequence or 0) for step in line.location_path
        ] + [_UNNUMBERED] * (depth - len(line.location_path))
        own = line.location_path[-1] if line.location_path else None
        return (
            own is None,
            path,
            (own.short_code or '') if own else '',
            (own.name or '') if own else '',
            line.bin_location or '',
        )

    return sorted(lines, key=walk_key)


register_pick_order_strategy(
    'warehouse', DEFAULT_PICK_ORDER_STRATEGY, _order_by_location_sequence
)
