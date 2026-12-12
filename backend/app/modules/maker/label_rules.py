"""The label rules a trade module registers for the products it makes.

Production composes a made product's label from its recipe the way the food
regulation asks. A trade has rules of its own — a cured meat lists its
ingredients by weight and adds the nitrite statement, a jam says how much
fruit went into 100 g, a soap lists INCI names and leaves its lye and its
packaging off the list — and a module states them here instead of composing
the label again beside production. The composing stays production's: the
module answers a :class:`~app.core.contracts.LabelRulesDTO` and production
applies it (``labelling.compose_async``).
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import LabelRulesDTO
from app.core.public_api import core_api

#: A provider answers the rules for one made product, or None for "not mine".
LabelRulesProvider = Callable[
    [AsyncSession, UUID, UUID], Awaitable[LabelRulesDTO | None]
]

_providers: dict[str, LabelRulesProvider] = {}


def register_label_rules(module: str, provider: LabelRulesProvider) -> None:
    """Register *module*'s label rules; registering again replaces them.

    The provider receives the session, the organization and the made
    product's template id. It is asked only while its module is enabled for
    the organization.
    """
    _providers[module] = provider


async def rules_for_async(
    db: AsyncSession, organization_id: UUID, template_id: UUID
) -> LabelRulesDTO:
    """What the registered modules say about the label of *template_id*.

    Providers are asked in the order of their module names. The first one
    that states an order decides it; the exclusions of every provider add up
    and so do their statements, in that order.
    """
    merged = LabelRulesDTO()
    for module in sorted(_providers):
        if not await core_api.organizations.is_module_enabled_async(
            db, organization_id, module
        ):
            continue
        answer = await _providers[module](db, organization_id, template_id)
        if answer is None:
            continue
        merged = LabelRulesDTO(
            order=merged.order or answer.order,
            exclude_template_ids=[
                *merged.exclude_template_ids,
                *answer.exclude_template_ids,
            ],
            statements=[*merged.statements, *answer.statements],
        )
    return merged
