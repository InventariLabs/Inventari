"""``GET /public/pictures``: one stored picture, at an address a page was given."""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_async_db
from app.core.file_storage.service import FileStorageService
from app.core.limiter import limiter
from app.core.public_links import open_link_organization, unknown_public_link
from app.core.public_pictures import (
    PICTURE_PATH,
    read_picture_address,
    stranger_copy,
)
from app.core.upload_validation import ImageUnreadableError

router_public = APIRouter(tags=['Public pictures'])


async def _load(key: str) -> tuple[bytes, str] | None:
    storage = FileStorageService()
    if not await storage.exists(key):
        return None
    content = (await storage.get(key)).read()
    try:
        # Decoding and encoding a photo would hold up every other request.
        return await asyncio.to_thread(stranger_copy, content)
    except (ImageUnreadableError, KeyError):
        return None


@router_public.get(PICTURE_PATH, response_class=Response)
# A page of pictures is one request each.
@limiter.limit('600/minute')
async def get_public_picture(
    request: Request,
    link: str = '',
    expires: str = '',
    file: str = '',
    signature: str = '',
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Response:
    """Every refusal is the answer an unknown link gets."""
    picture = read_picture_address(link, expires, file, signature)
    if picture is None:
        raise unknown_public_link()
    organization_id = await open_link_organization(db, picture.link_id)
    if organization_id is None or not picture.key.startswith(f'{organization_id}/'):
        raise unknown_public_link()
    loaded = await _load(picture.key)
    if loaded is None:
        raise unknown_public_link()
    content, media_type = loaded
    return Response(content=content, media_type=media_type)
