"""Lot-trace sources: how a module names the movements it writes.

A recall asks who supplied a batch and who it went to (EU 178/2002 Art. 18).
The ledger knows each movement's ``reference_type`` and ``reference_id``; the
partner and document number live in the module that wrote it, which Core must
never import. So a module registers a source for each type it writes, which
the trace and the movement ledger's list ask. A source that turns batches into
new ones (a production run) sets ``transforms``.

A reference nobody describes still appears, with kind, date and quantity but no
partner.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Sequence
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from uuid import UUID

    from sqlalchemy.ext.asyncio import AsyncSession

    from app.core.contracts import LotTraceReferenceDTO


class LotTraceSource(ABC):
    """Describes the references of one ``reference_type`` for a lot's trace."""

    #: The ``StockMove.reference_type`` this source answers for.
    reference_type: str
    #: True when a reference consumes batches and produces others: the trace
    #: then follows each batch that came in under it.
    transforms: bool = False

    @abstractmethod
    async def describe_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        reference_ids: Sequence[UUID],
    ) -> dict[UUID, LotTraceReferenceDTO]:
        """What each of *reference_ids* is, within *organization_id*.

        One it cannot find (another organization's, deleted) is left out rather
        than raising.
        """


_sources: dict[str, LotTraceSource] = {}


def register_lot_trace_source(source: LotTraceSource) -> None:
    """Register *source* for its ``reference_type``; registering again replaces
    it."""
    _sources[source.reference_type] = source


def get_lot_trace_source(reference_type: str | None) -> LotTraceSource | None:
    """The source registered for *reference_type*, if any."""
    if reference_type is None:
        return None
    return _sources.get(reference_type)
