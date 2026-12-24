"""Lets the core ``/uploads/{path}`` route verify who owns a recipe cover, which is
recorded only on ``Recipe.image_url`` (no attachment row).
"""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contributions import OwnedFileMeta, UploadPathResolver

from .models import Recipe

_EXT_TO_MIME: dict[str, str] = {
    'jpg': 'image/jpeg',
    'jpeg': 'image/jpeg',
    'png': 'image/png',
    'gif': 'image/gif',
    'webp': 'image/webp',
}


class RecipeCoverResolver(UploadPathResolver):
    """Resolve ``<org_id>/recipes/<recipe_id>/cover.<digest>.<ext>``, the recipe
    cover.

    The first segment must be the asking organization's id, and the recipe must be its
    own. A URL without that segment (``recipes/<recipe_id>/...``) is deliberately not
    resolved: it points outside the caller's namespace, so the screen shows no cover.
    """

    async def resolve(
        self,
        db: AsyncSession,
        file_path: str,
        organization_id: UUID,
    ) -> OwnedFileMeta | None:
        parts = file_path.split('/')
        if len(parts) != 4 or parts[0] != str(organization_id) or parts[1] != 'recipes':
            return None
        try:
            recipe_id = UUID(parts[2])
        except ValueError:
            return None
        filename = parts[3]
        if not filename.startswith('cover.'):
            return None

        owned = await db.scalar(
            select(Recipe.id).where(
                Recipe.id == recipe_id, Recipe.organization_id == organization_id
            )
        )
        if owned is None:
            return None

        ext = filename.rsplit('.', 1)[-1].lower() if '.' in filename else ''
        return OwnedFileMeta(
            content_type=_EXT_TO_MIME.get(ext, 'application/octet-stream'),
            display_name=filename,
        )
