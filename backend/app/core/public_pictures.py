"""Pictures on a page without an account.

A stored file is served to signed-in users only. A public page is handed, for
each picture it lists, a signed address that opens that one file, for a short
time, and only while the link it was listed for is active.
"""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import time
from dataclasses import dataclass
from urllib.parse import urlencode
from uuid import UUID

from PIL import ImageOps

from app.config import settings
from app.core.file_reference import stored_reference
from app.core.upload_validation import decode_image

#: No extension in the path: the edge serves ``*.jpg`` as the app's own file.
PICTURE_PATH = '/public/pictures'

#: Long enough to load a page, too short to be worth passing on.
PICTURE_LIFETIME_SECONDS = 15 * 60

_PICTURE_EXTENSIONS = frozenset({'gif', 'jpeg', 'jpg', 'png', 'webp'})

#: What a decoded picture is sent as, by the format its bytes turn out to be.
#: ``MPO`` is what a phone's JPEG with a second frame reads as.
_SENT_AS = {'JPEG': 'JPEG', 'MPO': 'JPEG', 'PNG': 'PNG', 'WEBP': 'WEBP'}


@dataclass(frozen=True, slots=True)
class SignedPicture:
    link_id: UUID
    key: str


def _signature(link: str, expires: str, key: str) -> str:
    # A key of its own, so no other signature made from the secret passes here.
    secret = hmac.digest(
        settings.SECRET_KEY.encode(), b'public-picture', hashlib.sha256
    )
    message = json.dumps([link, expires, key]).encode()
    return hmac.new(secret, message, hashlib.sha256).hexdigest()


def signed_picture_url(
    link_id: UUID, organization_id: UUID, reference: str | None
) -> str | None:
    """The address of the stored picture *reference* names, for one link.

    None for anything else: a foreign address, a file that is no picture, or a
    file outside the organization's own storage.
    """
    key = stored_reference(reference)
    if (
        not key
        or not key.startswith(f'{organization_id}/')
        or '..' in key.split('/')
        or key.rsplit('.', 1)[-1].lower() not in _PICTURE_EXTENSIONS
    ):
        return None
    link = str(link_id)
    expires = str(int(time.time()) + PICTURE_LIFETIME_SECONDS)
    query = {
        'link': link,
        'expires': expires,
        'file': key,
        'signature': _signature(link, expires, key),
    }
    return f'{PICTURE_PATH}?{urlencode(query)}'


def read_picture_address(
    link: str, expires: str, key: str, signature: str
) -> SignedPicture | None:
    """What a signed address names; None when it was changed or has expired."""
    expected = _signature(link, expires, key)
    if not hmac.compare_digest(signature.encode(), expected.encode()):
        return None
    # Signed here, so both values are well formed.
    if int(expires) < time.time():
        return None
    return SignedPicture(link_id=UUID(link), key=key)


def stranger_copy(content: bytes) -> tuple[bytes, str]:
    """The picture without what its file says about it, and its media type.

    A phone's photo names the phone and often the place it was taken. Turned
    the way it is shown first, because that too is only a note in the file.
    A GIF keeps its frames and is sent as it is.
    """
    opened = decode_image(content)
    if opened.format == 'GIF':
        return content, 'image/gif'
    kind = _SENT_AS[opened.format or '']
    picture = ImageOps.exif_transpose(opened)
    picture.info = {
        name: value
        for name, value in picture.info.items()
        if name in ('icc_profile', 'transparency')
    }
    buffer = io.BytesIO()
    picture.save(
        buffer,
        format=kind,
        quality=88,
        icc_profile=picture.info.get('icc_profile'),
    )
    return buffer.getvalue(), f'image/{kind.lower()}'
