"""Lets the core ``/uploads/{path}`` route verify who owns an equipment attachment.

The route itself consults only core tables, and these files are recorded in
``equipment_attachments``.
"""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contributions import OwnedFileMeta, UploadPathResolver

from .models import EquipmentAttachment


class EquipmentAttachmentResolver(UploadPathResolver):
    """Resolve ``<org_id>/equipment/<item_id>/<uuid>.<ext>``.

    The row stores ``<item_id>/<uuid>.<ext>``; every storage call adds the
    ``<org_id>/equipment/`` prefix, and the first segment must be the asking
    organization. A legacy row holding ``equipment/<item_id>/<file>`` is
    deliberately not served: its path names no organization.
    """

    async def resolve(
        self,
        db: AsyncSession,
        file_path: str,
        organization_id: UUID,
    ) -> OwnedFileMeta | None:
        parts = file_path.split('/')
        if (
            len(parts) != 4
            or parts[0] != str(organization_id)
            or parts[1] != 'equipment'
        ):
            return None
        row = (
            await db.scalars(
                select(EquipmentAttachment).where(
                    EquipmentAttachment.file_path == f'{parts[2]}/{parts[3]}',
                    EquipmentAttachment.organization_id == organization_id,
                )
            )
        ).first()
        if row is None:
            return None
        return OwnedFileMeta(
            content_type=row.content_type,
            display_name=row.original_name,
        )
