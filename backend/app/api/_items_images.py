import asyncio
from typing import Any
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    File,
    UploadFile,
    status,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_user_storage_ids
from app.core.contracts import SystemPermission, UserContextDTO
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import AppException, catalogue_refusal
from app.core.file_reference import cover_leaf, cover_leaf_of, served_url
from app.core.file_signature import validate_signature
from app.core.public_api import core_api
from app.core.upload_validation import decode_image, read_capped_upload
from app.i18n.service import get_current_lang, get_error_message
from app.schemas._common import ImageUploadResponse
from app.schemas.item import ItemUpdate
from app.services.items import update_item
from app.services.items._query_special import get_item_or_404_async

#: Ten megabytes, for phone photos. Hand-synced with the frontend gate (a unit test pins
#: the number) and with the other interface-image limits.
_MAX_IMAGE_BYTES = 10 * 1024 * 1024

router = APIRouter()


#: The extension comes from the validated MIME, never from the
#: client-supplied filename.
_MIME_TO_EXT = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
}


@router.post('/{item_id}/image', response_model=ImageUploadResponse)
async def upload_item_image(
    item_id: UUID,
    image: UploadFile = File(...),
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
) -> Any:
    """Upload a cover image for an item."""
    org_id = require_org(current_user)
    item = await get_item_or_404_async(db, item_id, user_storage_ids)

    if not image.content_type or image.content_type not in _MIME_TO_EXT:
        raise catalogue_refusal('only_image_files_allowed')

    # Capped while reading: `await image.read()` would buffer a body far over the limit
    # before refusing it.
    try:
        content = await read_capped_upload(image, get_current_lang(), _MAX_IMAGE_BYTES)
    except ValueError as exc:
        from app.core.upload_validation import format_size_limit

        raise AppException(
            status_code=413,
            code='FILE_TOO_LARGE',
            message=get_error_message(
                'image_too_large',
                get_current_lang(),
                limit=format_size_limit(_MAX_IMAGE_BYTES),
            ),
        ) from exc
    # The content type is client-supplied; check the bytes too.
    validate_signature(content, image.content_type)
    # A signature says only what the file claims to be. Decoding it proves it, and
    # bounds what it decodes to; either refusal is `image_unreadable` (decode_image).
    await asyncio.to_thread(decode_image, content)

    # The extension comes from the validated MIME type: the filename is attacker data,
    # and only LocalStorageProvider's is_relative_to check would stand between it and
    # the filesystem.
    ext = _MIME_TO_EXT[image.content_type]

    # The row keeps the org-scoped storage key
    # (``<org>/items/<id>/cover.<digest>.<ext>``), and the address is built when it is
    # read (``Item.image_url``), so moving the files or switching backends rewrites
    # nothing. The digest makes a replaced picture a new address. The old file stays: an
    # opened package or a form still open may name it, and a delete before the commit
    # could leave the row naming nothing.
    leaf = cover_leaf(content, ext)
    stored_key = await core_api.file_storage.save_for_org_async(
        org_id, 'items', f'{item_id}/{leaf}', content, image.content_type
    )
    url = served_url(stored_key)

    await update_item(
        db=db, item=item, item_in=ItemUpdate(image_url=url), user=current_user
    )
    return {'image_url': url}


@router.delete('/{item_id}/image', status_code=status.HTTP_204_NO_CONTENT)
async def delete_item_image(
    item_id: UUID,
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
) -> None:
    """Delete the cover image for an item."""
    org_id = require_org(current_user)
    item = await get_item_or_404_async(db, item_id, user_storage_ids)

    # The row's reference is writable through the item form and could name another
    # item's cover, so only its file name is read and the key is rebuilt from this
    # organization and this item. A picture on a foreign server gives no file name: only
    # the reference is removed.
    leaf = cover_leaf_of(item.image_url)
    if leaf:
        try:
            await core_api.file_storage.delete_for_org_async(
                org_id, 'items', f'{item_id}/{leaf}'
            )
        except FileNotFoundError:
            pass

    await update_item(
        db=db, item=item, item_in=ItemUpdate(image_url=None), user=current_user
    )
