"""A recipe's cover image, held by the app and never linked to.

A picture on somebody else's server can change or refuse to load, and opening the
recipe would send the reader's address there. An imported cover is therefore fetched
once and kept, or the recipe has no cover.

The bytes are re-encoded, which normalises what scrapers find (a JPEG that is really a
PNG, a progressive file some viewers cannot decode) and drops EXIF (a phone photograph
carries the place it was taken). The image is *not* cropped: the header, meal-plan
cards and suggestion tiles each show it at their own shape.
"""

import asyncio
import io
from typing import TYPE_CHECKING
from urllib.parse import urlparse
from uuid import UUID

import httpx
from fastapi import HTTPException
from PIL import Image, ImageOps
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException
from app.core.file_signature import validate_signature
from app.core.logging import get_logger
from app.core.module_sdk import cover_leaf
from app.core.public_api import core_api
from app.core.ssrf_guard import validate_webhook_url
from app.core.upload_validation import ImageUnreadableError, decode_image

if TYPE_CHECKING:
    from .models import Recipe

log = get_logger(__name__)


class CoverUnreadableError(ValueError):
    """The bytes passed the type and magic-number checks but do not decode."""


# The stored extension comes from the validated MIME type, never from a filename or a
# URL path: both are attacker data on their way to a storage path (same rule as
# `api/_items_images.py`).
RECIPE_IMAGE_MIME_TO_EXT = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
}
ALLOWED_RECIPE_IMAGE_MIMES = frozenset(RECIPE_IMAGE_MIME_TO_EXT)

#: Hand-synced with the frontend gate (a unit test pins the number) and the other
#: interface-image limits. It only bounds the copy in memory; the width cap below
#: decides the stored size.
MAX_COVER_BYTES = 10 * 1024 * 1024
#: Every surface that shows a cover is narrower than this.
MAX_COVER_WIDTH = 1600
_FETCH_TIMEOUT = 15.0
#: Together with the fetch it stays under the 30 s the browser waits for an answer.
_STORE_TIMEOUT = 10.0
_FETCH_HEADERS = {'Accept': 'image/*'}


def _reencode(content: bytes, content_type: str) -> tuple[bytes, str]:
    """The same picture, written by us, at most `MAX_COVER_WIDTH` wide.

    Raises :class:`CoverUnreadableError` when the bytes are not an image the library
    can read, or describe more pixels than an upload may decode.
    """
    try:
        opened = decode_image(content)
    except ImageUnreadableError as exc:
        raise CoverUnreadableError(str(exc)) from exc
    # Re-encoding drops the EXIF tag, so turn the pixels it described first.
    image: Image.Image = ImageOps.exif_transpose(opened)
    if image.width > MAX_COVER_WIDTH:
        height = round(image.height * MAX_COVER_WIDTH / image.width)
        image = image.resize(
            (MAX_COVER_WIDTH, max(1, height)), Image.Resampling.LANCZOS
        )

    buffer = io.BytesIO()
    if content_type == 'image/png' or (
        content_type == 'image/webp' and image.mode in ('RGBA', 'LA', 'P')
    ):
        image.convert('RGBA').save(buffer, format='PNG', optimize=True)
        return buffer.getvalue(), 'image/png'
    # A GIF keeps its first frame only: the header does not animate.
    image.convert('RGB').save(buffer, format='JPEG', quality=88, optimize=True)
    return buffer.getvalue(), 'image/jpeg'


async def store_cover(
    organization_id: UUID, recipe_id: object, content: bytes, content_type: str
) -> str:
    """Put *content* in the app's own storage and return its storage key.

    The file lives under ``<org>/recipes/<recipe_id>/cover.<digest>.<ext>``, and the
    facade adds the ``<org>/recipes`` prefix on every call. The recipe keeps only the
    key; the address a reader loads is built on read (``Recipe.image_url``), never
    stored.
    """
    data, stored_type = _reencode(content, content_type)
    path = f'{recipe_id}/{cover_leaf(data, RECIPE_IMAGE_MIME_TO_EXT[stored_type])}'
    return await core_api.file_storage.save_for_org_async(
        organization_id, 'recipes', path, data, stored_type
    )


async def fetch_remote_cover(
    url: str, *, _transport: httpx.AsyncBaseTransport | None = None
) -> tuple[bytes, str] | None:
    """Download the image at *url*, or return None and say why in the log.

    Never an error: a recipe whose picture could not be fetched is still worth having.
    ``_transport`` is for tests.
    """
    try:
        # The guard returns the address it verified, and the request goes to that
        # address. Fetching by hostname would resolve again, and a server that
        # answered publicly here could answer privately then. The hostname still
        # travels for SNI and virtual-host routing.
        pinned_ip = validate_webhook_url(url, allow_private=False)
    except ValueError as exc:
        log.warning('recipe cover: address rejected: %s', exc)
        return None

    parsed = urlparse(url)
    hostname = parsed.hostname or ''
    # A bare IPv6 literal needs brackets in a URL.
    host_part = f'[{pinned_ip}]' if ':' in pinned_ip else pinned_ip
    port_suffix = f':{parsed.port}' if parsed.port else ''
    target_url = f'{parsed.scheme}://{host_part}{port_suffix}{parsed.path}'
    if parsed.query:
        target_url += f'?{parsed.query}'

    chunks = bytearray()
    try:
        async with httpx.AsyncClient(
            timeout=_FETCH_TIMEOUT, follow_redirects=False, transport=_transport
        ) as client:
            async with client.stream(
                'GET',
                target_url,
                headers={**_FETCH_HEADERS, 'Host': hostname},
                extensions={'sni_hostname': hostname, 'target_hostname': hostname},
            ) as response:
                response.raise_for_status()
                content_type = (
                    response.headers.get('content-type', '').split(';')[0].strip()
                )
                if content_type not in ALLOWED_RECIPE_IMAGE_MIMES:
                    log.info('recipe cover: %r is not an image we store', content_type)
                    return None
                async for chunk in response.aiter_bytes():
                    chunks.extend(chunk)
                    # Count what arrives: a Content-Length can lie, and a chunked
                    # response need not carry one.
                    if len(chunks) > MAX_COVER_BYTES:
                        log.info('recipe cover: larger than %d bytes', MAX_COVER_BYTES)
                        return None
    except httpx.HTTPError as exc:
        log.info('recipe cover: fetch failed for %r: %s', url, exc)
        return None

    content = bytes(chunks)
    try:
        # The declared type is the sender's word; the magic bytes are the file's.
        validate_signature(content, content_type)
    except HTTPException as exc:
        log.warning('recipe cover: content does not match %r: %s', content_type, exc)
        return None
    return content, content_type


def _is_demo_refusal(exc: Exception) -> bool:
    """Whether *exc* is the demo's upload cap, an expected 413."""
    if not isinstance(exc, AppException) or exc.status_code != 413:
        return False
    code = exc.detail.get('code') if isinstance(exc.detail, dict) else None
    return str(code).startswith('DEMO_UPLOAD_')


async def adopt_remote_cover(
    db: AsyncSession,
    recipe: Recipe,
    source: str | None,
    *,
    _transport: httpx.AsyncBaseTransport | None = None,
) -> None:
    """Give *recipe* a cover of its own, fetched from *source*.

    *source* is passed in, never read off the recipe: with S3 storage the app's own
    covers also have ``https`` addresses, and one of those would be fetched as if
    remote.

    Without a *source* the recipe is left alone. A cover that cannot be fetched or
    kept leaves the recipe with none.
    """
    from .services import set_recipe_image_url

    if not source:
        return

    stored_key: str | None = None
    fetched = await fetch_remote_cover(source, _transport=_transport)
    if fetched is not None:
        content, content_type = fetched
        # Only the storage call is guarded: a database error must still reach the
        # caller, whose transaction it has broken.
        try:
            async with asyncio.timeout(_STORE_TIMEOUT):
                stored_key = await store_cover(
                    recipe.organization_id, recipe.id, content, content_type
                )
        except CoverUnreadableError as exc:
            log.warning('recipe cover: %r could not be re-encoded: %s', source, exc)
        except Exception as exc:
            if _is_demo_refusal(exc):
                log.warning('recipe cover: %r refused by the demo cap: %s', source, exc)
            else:
                log.exception('recipe cover: %r could not be stored', source)

    await set_recipe_image_url(db, recipe, stored_key)
