"""The answer of a put-away: the posted move and what to ask about its shelf."""

from __future__ import annotations

from .putaway_schemas import HomeShelfOffer
from .schemas import DocumentSchema


class PutawayDone(DocumentSchema):
    """The posted move. ``home_shelf`` offers to make the shelf the product's
    home, or says why it cannot be; empty when there is nothing to ask."""

    home_shelf: HomeShelfOffer | None = None
