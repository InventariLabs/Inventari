import hashlib
from typing import Any, cast
from uuid import UUID

from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import JSONResponse, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contributions import OwnedFileMeta, contribution_registry
from app.core.deps import get_async_db
from app.core.exceptions import ForbiddenException, catalogue_status_refusal
from app.core.file_reference import names_its_bytes
from app.core.file_storage.service import FileStorageService
from app.core.logging import get_logger
from app.core.uploads.resolvers import CORE_RESOLVERS
from app.core.utils import content_disposition
from app.i18n.service import get_current_lang, get_error_message
from app.services.identity_service import get_media_user

logger = get_logger(__name__)

router = APIRouter()


def _refused(status_code: int, key: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={'detail': catalogue_status_refusal(key, status_code).detail},
    )


def _forbidden() -> JSONResponse:
    return _refused(403, 'forbidden')


def _not_found() -> JSONResponse:
    return _refused(404, 'not_found')


async def _resolve(
    db: AsyncSession, file_path: str, org_id: UUID | None
) -> OwnedFileMeta | None:
    """Return OwnedFileMeta for the first resolver that owns ``file_path``.

    Core resolvers are consulted first, then any module-registered
    ``upload_path_resolvers`` contributions.
    """
    resolvers = [*CORE_RESOLVERS, *contribution_registry.get('upload_path_resolvers')]
    for resolver in resolvers:
        meta = await resolver.resolve(db, file_path, org_id)
        if meta is not None:
            return cast(OwnedFileMeta | None, meta)
    return None


async def get_media_organization_id(
    user: Any = Depends(get_media_user),
) -> UUID:
    """The organization of :func:`get_media_user`, for serving media.

    Ownership is the only question that route asks, so neither the organization
    record nor the permissions are loaded for every picture on a page. A user
    with no organization is refused with 403, as ``require_org`` refuses one.
    """
    organization_id: UUID | None = user.organization_id
    if not organization_id:
        raise ForbiddenException(
            get_error_message('organization_required', get_current_lang())
        )
    return organization_id


#: A digest-named file never holds other bytes, so the browser keeps it a year without
#: asking. ``private`` because a shared cache must not hand one organization's bytes to
#: another.
_IMMUTABLE = 'private, max-age=31536000, immutable'
#: Any other name can be overwritten in place, so every use revalidates against the
#: ETag; an unchanged file costs a 304.
_REVALIDATE = 'private, no-cache'


def _matches(if_none_match: str | None, etag: str) -> bool:
    """Whether an ``If-None-Match`` header names *etag* (weak or strong)."""
    if not if_none_match:
        return False
    tags = {tag.strip().removeprefix('W/') for tag in if_none_match.split(',')}
    return etag in tags or '*' in tags


@router.get('/uploads/{filepath:path}', response_model=None)
async def serve_upload(
    filepath: str,
    request: Request,
    org_id: UUID = Depends(get_media_organization_id),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Response:
    """Serve an uploaded file with organization ownership verification.

    Ownership is resolved by the upload path resolvers (core + module contributions),
    each covering one file family (item covers, attachments, ...). The bytes are read
    through the storage abstraction, so any configured backend works (local or S3).

    Authentication is the ``Authorization: Bearer`` header; browser-native requests
    (``<img>``, attachment download) that can't set it fall back to the HttpOnly
    ``refresh_token`` cookie.

    Every file carries an ETag of its bytes and may be cached by the browser only
    (``private``): a cover named by its digest for a year without asking again, any
    other file revalidated on each use.
    """
    # Path-traversal guard: reject any attempt to escape the uploads namespace.
    if '..' in filepath.split('/'):
        return _forbidden()

    meta = await _resolve(db, filepath, org_id)
    if meta is None:
        return _not_found()

    # Reads go straight to the storage service on the path from the URL: the resolvers
    # above already verified ownership.
    service = FileStorageService()
    if not await service.exists(filepath):
        return _not_found()

    content = (await service.get(filepath)).read()
    etag = f'"{hashlib.sha256(content).hexdigest()[:32]}"'
    headers = {
        'Cache-Control': _IMMUTABLE if names_its_bytes(filepath) else _REVALIDATE,
        'ETag': etag,
    }
    if _matches(request.headers.get('If-None-Match'), etag):
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    if meta.display_name:
        headers['Content-Disposition'] = content_disposition(
            meta.display_name, 'inline'
        )
    return Response(
        content=content,
        media_type=meta.content_type or 'application/octet-stream',
        headers=headers,
    )
