"""The product and unit ids a request body may put on this module's rows.

The scoped session does not check a foreign key a client writes, and a stored one is
read back with that row's name and values. Core's reads answer for the organization's
own rows and the shared ones; another organization's id is as absent as an unknown
one.
"""

from __future__ import annotations

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundException
from app.core.public_api import core_api


async def ensure_references_visible(
    db: AsyncSession,
    org_id: UUID,
    *,
    template_ids: Iterable[UUID | None] = (),
    uom_ids: Iterable[UUID | None] = (),
) -> None:
    """404 for a product or unit the organization may not name.

    ``None`` names nothing and passes.
    """
    templates = {i for i in template_ids if i is not None}
    found = await core_api.product_templates.get_many_async(db, org_id, list(templates))
    if templates - found.keys():
        raise NotFoundException('template')

    units = {i for i in uom_ids if i is not None}
    if units - await core_api.uoms.existing_ids_async(db, units, org_id):
        raise NotFoundException('uom')
