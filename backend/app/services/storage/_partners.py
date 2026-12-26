"""Which places stand at a partner, and which partner each one is at.

A place naming a partner (``StorageLocation.partner_id``) and every place below
it, down to one naming its own, are at that partner. The goods stay the
organization's stock and value, but a draw naming no place (reservation,
dispatch or production run with no source, picking suggestion) passes them
over. Naming the place itself (a transfer home, the partner's settlement) still
reaches it; naming a zone is ``zone_shelves_async``.

Every reader asks here: one recursive read, not a tree walk per caller.
"""

from __future__ import annotations

from collections.abc import Collection
from typing import Any, cast
from uuid import UUID

from sqlalchemy import CTE, ColumnElement, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models.storage_location import StorageLocation


def places_at_partners(organization_id: UUID) -> CTE:
    """Every place of the organization at a partner, with the partner it is at.

    Columns ``location_id`` and ``partner_id``. The nearest place up the tree
    that names a partner decides, so each place appears once.
    """
    top = (
        select(
            StorageLocation.id.label('location_id'),
            StorageLocation.partner_id.label('partner_id'),
        )
        .where(
            StorageLocation.organization_id == organization_id,
            StorageLocation.partner_id.is_not(None),
        )
        .cte('places_at_partners', recursive=True)
    )
    child = aliased(StorageLocation)
    return top.union_all(
        select(child.id, top.c.partner_id)
        .join(top, child.parent_id == top.c.location_id)
        .where(
            child.organization_id == organization_id,
            child.partner_id.is_(None),
        )
    )


def not_at_a_partner(
    organization_id: UUID, location_column: Any
) -> ColumnElement[bool]:
    """True for a place of the organization's own, not one at a partner."""
    places = places_at_partners(organization_id)
    return cast(
        ColumnElement[bool], location_column.not_in(select(places.c.location_id))
    )


async def places_of_partner_async(
    db: AsyncSession, organization_id: UUID, partner_id: UUID
) -> list[UUID]:
    """The places at *partner_id*: those that name it and every place below them."""
    places = places_at_partners(organization_id)
    return list(
        (
            await db.scalars(
                select(places.c.location_id).where(places.c.partner_id == partner_id)
            )
        ).all()
    )


async def partner_of_place_async(
    db: AsyncSession, organization_id: UUID, location_id: UUID
) -> UUID | None:
    """The partner *location_id* stands at — its own or the nearest above — or None."""
    places = places_at_partners(organization_id)
    return await db.scalar(
        select(places.c.partner_id).where(places.c.location_id == location_id)
    )


async def partner_by_place_async(
    db: AsyncSession, organization_id: UUID
) -> dict[UUID, UUID]:
    """Every place of the organization at a partner, and the partner it is at."""
    places = places_at_partners(organization_id)
    return dict(
        (await db.execute(select(places.c.location_id, places.c.partner_id)))
        .tuples()
        .all()
    )


async def zone_shelves_async(
    db: AsyncSession,
    organization_id: UUID,
    zone_id: UUID,
    *,
    serving_partner_id: UUID | None = None,
) -> list[UUID]:
    """The zone and the places below it that a draw from the zone may take from.

    A place below that stands at a partner is left out unless the zone stands at
    that partner or the draw serves it (*serving_partner_id*). The zone comes
    first.
    """
    draw = (zone_id, serving_partner_id)
    return (await shelves_of_zones_async(db, organization_id, [draw]))[draw]


async def shelves_of_zones_async(
    db: AsyncSession,
    organization_id: UUID,
    draws: Collection[tuple[UUID, UUID | None]],
) -> dict[tuple[UUID, UUID | None], list[UUID]]:
    """:func:`zone_shelves_async` for many draws at once.

    Each draw is its zone and the partner it serves, and keys its answer.
    """
    from app.services.storage._queries import descendants_of_async

    if not draws:
        return {}
    at = await partner_by_place_async(db, organization_id)
    below = await descendants_of_async(db, organization_id, {zone for zone, _ in draws})
    return {
        (zone, partner): [
            place
            for place in (zone, *below.get(zone, ()))
            if at.get(place) in {None, at.get(zone), partner}
        ]
        for zone, partner in draws
    }
