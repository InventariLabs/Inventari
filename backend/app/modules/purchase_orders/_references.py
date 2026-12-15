"""The ids a request body may put on this module's rows.

The scoped session does not look at a foreign key a client writes, and what
is stored there is read back with the row's name. Core's reads answer for the
organization's own rows and the shared ones (built-in units, products of no
organization); another organization's id is refused as an unknown one is.
"""

from __future__ import annotations

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api


async def ensure_references_visible(
    db: AsyncSession,
    org_id: UUID,
    *,
    partner_id: UUID | None = None,
    template_id: UUID | None = None,
    location_id: UUID | None = None,
    uom_ids: Iterable[UUID | None] = (),
) -> None:
    """Refuse an id the organization may not name; ``None`` names nothing."""
    if (
        partner_id is not None
        and await core_api.partners.get_async(db, org_id, partner_id) is None
    ):
        raise ServiceRejectionError(
            'partner_not_found', sentence_key='partner_not_found_supplier'
        )
    if (
        template_id is not None
        and not await core_api.product_templates.exists_for_org_async(
            db, org_id, template_id
        )
    ):
        raise ServiceRejectionError('product_template_not_found')
    if (
        location_id is not None
        and await core_api.locations.get_async(db, org_id, location_id) is None
    ):
        raise ServiceRejectionError('storage_not_found')
    units = {i for i in uom_ids if i is not None}
    if units and units - await core_api.uoms.existing_ids_async(db, units, org_id):
        raise ServiceRejectionError('uom_not_found')
