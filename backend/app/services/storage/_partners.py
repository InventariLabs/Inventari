"""Which places stand at a partner, and which partner each one is at.

A place names the partner it is at (``StorageLocation.partner_id``); every
place below it is at the same partner, down to a place that names a partner
of its own. The goods there stay the organization's stock and value. What
the link changes is who may be offered them: a draw that names no place —
a reservation, a dispatch or a production run with no source, the picking
suggestion — passes them over, so the stock at a café is not promised to
the next customer. A door that names the place itself (a transfer back
home, the partner's own settlement) still reaches it.

Every reader asks here, so the rule is one recursive read and not a walk of
the tree per caller.
"""

from __future__ import annotations

from typing import Any, cast
from uuid import UUID

from sqlalchemy import CTE, ColumnElement, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models.storage_location import StorageLocation


def places_at_partners(organization_id: UUID) -> CTE:
    """Every place of the organization at a partner, with the partner it is at.

    Columns ``location_id`` and ``partner_id``. A place that names a partner
    is at it, and so is every place below, down to one that names its own:
    the nearest place up the tree that names a partner decides, so each
    place appears once.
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


async def partner_by_place_async(
    db: AsyncSession, organization_id: UUID
) -> dict[UUID, UUID]:
    """Place -> the partner it stands at, for every place at a partner."""
    places = places_at_partners(organization_id)
    rows = await db.execute(select(places.c.location_id, places.c.partner_id))
    return dict(rows.tuples().all())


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
