"""What a module says about the shelves a putaway rule offers.

A rule only one kind of warehouse has ("chilled goods go on a cold shelf") is
registered by its module as a criterion, at import time. The ranking asks each
module enabled for the organization which of a rule's shelves may not take the
line.

Only the rule's own list is governed. A shelf named on the line, on the serial
number's record or as the document's destination is a person's answer; a module
that must stop those refuses the posting with a pre-post check.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Collection
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import PutawayCandidateDTO
from app.core.public_api import core_api

#: ``(db, org_id, candidate) -> the shelves that may not take the line``.
#: Asked inside the read or the posting that plans the line; it must not
#: write.
PutawayCriterion = Callable[
    [AsyncSession, UUID, PutawayCandidateDTO], Awaitable[Collection[UUID]]
]

_CRITERIA: dict[str, PutawayCriterion] = {}


def register_putaway_criterion(module: str, criterion: PutawayCriterion) -> None:
    """Register the module's criterion; registering again replaces it."""
    _CRITERIA[module] = criterion


async def refused_shelves_async(
    db: AsyncSession, org_id: UUID, candidate: PutawayCandidateDTO
) -> set[UUID]:
    """The shelves of ``candidate`` any enabled module's criterion refuses.

    An error propagates: ignoring a criterion that cannot answer would put the
    goods where its module would have stopped them.
    """
    refused: set[UUID] = set()
    if not candidate.location_ids:
        return refused
    for module, criterion in dict(_CRITERIA).items():
        if await core_api.organizations.is_module_enabled_async(db, org_id, module):
            refused.update(await criterion(db, org_id, candidate))
    return refused
