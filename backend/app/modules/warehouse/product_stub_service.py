"""Product stub creation service for warehouse module."""

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api


async def quick_create_stub_async(
    db: AsyncSession,
    org_id: UUID,
    name: str,
    barcode: str | None = None,
    user_id: UUID | None = None,
    *,
    sku: str | None = None,
    uom_id: UUID | None = None,
) -> Any:
    dto = await core_api.product_templates.create_stub_async(
        db, org_id, name, barcode, user_id, sku=sku, uom_id=uom_id
    )
    # No commit: the stub rides the caller's transaction, so a failed import
    # leaves no stubs behind.
    return await core_api.product_templates.get_async(db, org_id, dto.id)
