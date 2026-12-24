"""Who or what holds an asset: one answer for every reader.

An assignment hands an asset to a person or stands it in a place.
``assigned_to_name`` means a person only (``my_assets`` matches on it and the
handover protocol prints it above the signature line), so a deployment stores it
empty. Readers take the name and the ``kind`` from here, never from the raw
columns, and word the two kinds differently. Whitespace counts as empty.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Final, Literal
from uuid import UUID

from .models import EquipmentAssignment

PERSON: Final = 'person'
PLACE: Final = 'location'

HolderKind = Literal['person', 'location']


@dataclass(frozen=True)
class Holder:
    """The asset's holder: a person's name, or the place it stands in."""

    name: str
    kind: HolderKind
    #: Set for a place: while the asset stands there, the list and the asset
    #: page give it as the asset's location.
    place_id: UUID | None = None


def holder_of_parts(
    *,
    partner_name: str | None = None,
    assigned_to_name: str | None = None,
    checkout_location_name: str | None = None,
) -> Holder | None:
    """Resolve the holder from the three raw fields, in one order.

    The partner record outranks the name copied at checkout, so a renamed
    employee shows their current name; a person outranks a place.
    """
    person = (partner_name or '').strip() or (assigned_to_name or '').strip()
    if person:
        return Holder(name=person, kind=PERSON)
    place = (checkout_location_name or '').strip()
    if place:
        return Holder(name=place, kind=PLACE)
    return None


def holder_of_assignment(assignment: EquipmentAssignment) -> Holder | None:
    """The holder of an assignment row, read through its relationships."""
    partner = assignment.assignee_partner
    location = assignment.checkout_location
    holder = holder_of_parts(
        partner_name=partner.name if partner is not None else None,
        assigned_to_name=assignment.assigned_to_name,
        checkout_location_name=location.name if location is not None else None,
    )
    if holder is not None and holder.kind == PLACE:
        return replace(holder, place_id=assignment.checkout_location_id)
    return holder
