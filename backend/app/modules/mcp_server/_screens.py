"""What the screens leave out and how they name a place, for the answers.

A person checks an answer against the screens, so a read answers with the
records and places the general lists show and names a shelf by its path.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    get_current_lang,
    get_module_error_message,
    hidden_module_tags_async,
    join_location_path,
)
from app.core.public_api import core_api

from ._identity import MODULE_NAME
from .schemas import ExpiringItem, ItemView, LotView


@dataclass(frozen=True)
class GeneralLists:
    """The organization's hide setting, as one answer applies it."""

    hidden_tags: set[str] | None
    #: The sentence saying the answer is partial; None when nothing is hidden.
    notice: str | None


async def general_lists(db: AsyncSession, organization_id: UUID) -> GeneralLists:
    hidden = await hidden_module_tags_async(db, organization_id)
    places, records = await core_api.queries.count_hidden_from_general_lists_async(
        db, organization_id, hidden
    )
    notice = None
    if places or records:
        notice = get_module_error_message(
            MODULE_NAME,
            'hidden_by_setting',
            get_current_lang(),
            places=places,
            records=records,
        )
    return GeneralLists(hidden_tags=hidden, notice=notice)


async def add_shelf_paths(
    db: AsyncSession,
    organization_id: UUID,
    views: Sequence[ItemView | ExpiringItem],
) -> None:
    """Write each record's place as the screens do: the shelf's path, then the
    spot on it that the record itself names."""
    paths = await core_api.locations.paths_async(
        db, organization_id, {view.shelf_id for view in views if view.shelf_id}
    )
    for view in views:
        path = paths.get(view.shelf_id) if view.shelf_id else None
        if path:
            spot = [view.shelf_location] if view.shelf_location else []
            view.shelf_location = join_location_path([path, *spot])


async def add_lot_paths(
    db: AsyncSession, organization_id: UUID, lot: LotView
) -> LotView:
    paths = await core_api.locations.paths_async(
        db, organization_id, {location.location_id for location in lot.locations}
    )
    for location in lot.locations:
        location.location_path = paths.get(location.location_id)
    return lot
