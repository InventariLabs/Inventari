"""What an upload may be, asked once: the import-sheet gate, ``decode_image``
for pictures, and the attachment policy.

Item attachments (10 MB, extension from the filename) and equipment's (20 MB,
extension from the validated type) differ on purpose, but both accept
``ATTACHMENT_CONTENT_TYPES``.
"""

from __future__ import annotations

import io
import os
import threading
import zipfile
from dataclasses import dataclass

from fastapi import HTTPException, UploadFile
from PIL import Image, ImageFile

from app.core.exceptions import ServiceRejectionError, ValidationException
from app.core.file_signature import resolve_mime, validate_signature
from app.i18n import Language
from app.i18n.service import get_current_lang

ALLOWED_IMPORT_EXTENSIONS = {'.csv', '.xlsx', '.xls'}
MAX_IMPORT_SIZE = 50 * 1024 * 1024  # 50 MB

# The byte limit does not bound the work: a small file can hold hundreds of
# thousands of rows, each costing queries in one request.
MAX_IMPORT_ROWS = 10_000

# Sliced so an oversized upload is refused as soon as it crosses the limit.
_READ_CHUNK_SIZE = 64 * 1024

# Cap on what an xlsx may expand to: magic bytes only prove it starts with
# ``PK``, so a small file can unpack into gigabytes inside pandas.
MAX_DECOMPRESSED_IMPORT_SIZE = 250 * 1024 * 1024  # 250 MB

_ZIP_BASED_EXTENSIONS = {'.xlsx'}

# .csv has no signature and is skipped in validate_signature.
_EXT_TO_MIME = {
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.xls': 'application/vnd.ms-excel',
    '.csv': 'text/csv',
}


def validate_import_file(file: UploadFile, lang: Language | None = None) -> None:
    lang = lang or get_current_lang()
    if not file.filename:
        raise ServiceRejectionError('file_type_not_allowed')
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in ALLOWED_IMPORT_EXTENSIONS:
        raise ServiceRejectionError(
            'file_type_not_allowed_list',
            allowed=', '.join(sorted(ALLOWED_IMPORT_EXTENSIONS)),
        )


def format_size_limit(limit: int) -> str:
    """Bytes as a refusal says them: one unit, no decimals."""
    if limit >= 1024 * 1024:
        return f'{limit / (1024 * 1024):g} MB'
    if limit >= 1024:
        return f'{limit / 1024:g} KB'
    return f'{limit} B'


async def read_capped_upload(
    file: UploadFile, lang: Language | None = None, limit: int = MAX_IMPORT_SIZE
) -> bytes:
    """Copy an upload into memory, stopping the moment it passes *limit*.

    For endpoints accepting a format outside ``ALLOWED_IMPORT_EXTENSIONS`` (JSON,
    say) that would otherwise ``file.read()`` it all.

    Not admission control: Starlette has already received the body into a spooled
    file, so only the in-memory copy is capped. The request is bounded by
    ``MAX_REQUEST_BODY_SIZE`` in ``BodySizeLimitMiddleware``; keep each caller's
    limit well below it.
    """
    return await _read_capped(file, limit, lang or get_current_lang())


async def _read_capped(file: UploadFile, limit: int, lang: Language) -> bytes:
    """``read_capped_upload`` without the language default."""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(_READ_CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > limit:
            raise ServiceRejectionError('file_too_large')
        chunks.append(chunk)
    return b''.join(chunks)


def _decompressed_size_exceeds(content: bytes, limit: int) -> bool:
    """True when the archive unpacks to more than *limit* bytes.

    The sizes in the central directory are attacker-controlled, so they only
    allow an early exit; decompressing with a counter gives the answer.
    """
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            entries = archive.infolist()
            if sum(max(entry.file_size, 0) for entry in entries) > limit:
                return True

            total = 0
            for entry in entries:
                with archive.open(entry) as stream:
                    while True:
                        chunk = stream.read(_READ_CHUNK_SIZE)
                        if not chunk:
                            break
                        total += len(chunk)
                        if total > limit:
                            return True
    except (zipfile.BadZipFile, OSError, RuntimeError, EOFError):
        # Not a readable archive: the parser downstream reports it better.
        return False
    return False


async def read_import_file(file: UploadFile, lang: Language | None = None) -> bytes:
    lang = lang or get_current_lang()
    validate_import_file(file, lang)
    content = await _read_capped(file, MAX_IMPORT_SIZE, lang)
    # Verify magic bytes match the declared extension.
    ext = os.path.splitext(file.filename or '')[1].lower()
    mime = _EXT_TO_MIME.get(ext)
    if mime is not None:
        try:
            validate_signature(content, mime)
        except ValidationException as exc:
            raise ServiceRejectionError('sheet_unreadable') from exc
    if ext in _ZIP_BASED_EXTENSIONS and _decompressed_size_exceeds(
        content, MAX_DECOMPRESSED_IMPORT_SIZE
    ):
        raise ServiceRejectionError('file_too_large')
    return content


#: Most pixels an uploaded picture may decode to; the file's byte limit does
#: not bound this (a small PNG can describe 12000 x 12000, some 570 MB).
#: Pillow's own guard only refuses past about 179 million. 60 million clears a
#: 50-megapixel phone photo (8160 x 6144) and holds about 240 MB. The browser
#: shrinks uploads to 1600 px a side, so API clients and fetched covers meet it.
MAX_UPLOAD_IMAGE_PIXELS = 60_000_000


class ImageUnreadableError(ServiceRejectionError):
    """The bytes are not a picture this server will decode.

    Answered ``image_unreadable`` wherever not caught; Pillow's own error, if
    any, is the ``__cause__``.
    """

    def __init__(self) -> None:
        super().__init__('image_unreadable')


#: Guards the process-wide switch :func:`decode_image` changes, so concurrent
#: reads do not restore each other's value.
_DECODE_LOCK = threading.Lock()


def decode_image(content: bytes) -> Image.Image:
    """The picture in *content*, decoded, once its canvas is known to fit.

    The size is read off the header, so a canvas past
    :data:`MAX_UPLOAD_IMAGE_PIXELS` costs nothing to refuse. Any broken or
    non-picture file raises :class:`ImageUnreadableError`.

    Importing WeasyPrint turns on ``ImageFile.LOAD_TRUNCATED_IMAGES``, under
    which a cut-off picture decodes with pixels filled in; it is held off for
    the read and restored.
    """
    try:
        with _DECODE_LOCK:
            was_truncating = ImageFile.LOAD_TRUNCATED_IMAGES
            ImageFile.LOAD_TRUNCATED_IMAGES = False
            try:
                picture = Image.open(io.BytesIO(content))
                width, height = picture.size
                if width * height > MAX_UPLOAD_IMAGE_PIXELS:
                    raise ImageUnreadableError
                # verify() checks PNG chunks and CRCs (a no-op elsewhere, where the
                # strict load catches it) and leaves the image unusable, so reopen.
                picture.verify()
                picture = Image.open(io.BytesIO(content))
                picture.load()
            finally:
                ImageFile.LOAD_TRUNCATED_IMAGES = was_truncating
    except ImageUnreadableError:
        raise
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as exc:
        raise ImageUnreadableError from exc
    return picture


class UploadRejectedError(ValueError):
    """An attachment upload failed validation; routers map subclasses to statuses."""


class FileTypeNotAllowedError(UploadRejectedError):
    """Extension, declared type, or actual bytes are not an accepted type."""


class FileSignatureMismatchError(FileTypeNotAllowedError):
    """Declared Content-Type does not match the file's magic bytes.

    A subclass so service callers catch one family, while routers answer 400
    instead of 415.
    """


class FileTooLargeError(UploadRejectedError):
    """Upload exceeds the policy's size limit."""


#: What an attachment may be, for items and equipment alike; a caller narrows
#: or widens it in its own code.
#:
#: No ``.doc``, by decision: it has the same OLE2 header as ``.xls``. ``.docx``
#: is the Word format to use.
ATTACHMENT_CONTENT_TYPES: frozenset[str] = frozenset(
    {
        'image/jpeg',
        'image/png',
        'image/gif',
        'image/webp',
        'application/pdf',
        'text/plain',
        'application/zip',
        'application/x-zip-compressed',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }
)

#: Extension per validated content type, never taken from the uploader's
#: filename.
CONTENT_TYPE_TO_EXT: dict[str, str] = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/zip': 'zip',
    'application/x-zip-compressed': 'zip',
    'text/plain': 'txt',
}


@dataclass(frozen=True)
class UploadMessages:
    """What each refusal says, in the caller's own words and language."""

    type_not_allowed: str
    too_large: str
    signature_mismatch: str


@dataclass(frozen=True)
class AcceptedUpload:
    """A file that passed. ``stored_type`` is what the bytes are, not what was
    claimed; ``extension`` is what to write it under."""

    stored_type: str
    extension: str


@dataclass(frozen=True)
class UploadPolicy:
    """One caller's limits: size, content types and, optionally, filename
    extensions checked in addition to the content type.
    """

    max_bytes: int
    content_types: frozenset[str]
    extensions: frozenset[str] | None = None

    def check(
        self,
        content: bytes,
        *,
        declared_type: str,
        messages: UploadMessages,
        filename: str | None = None,
    ) -> AcceptedUpload:
        """Accept the bytes, or raise the reason they are refused.

        The cheap refusals (extension, declared type, size) come before the
        signature is read.
        """
        if self.extensions is not None:
            ext = os.path.splitext(os.path.basename(filename or ''))[1].lower()
            if ext not in self.extensions:
                raise FileTypeNotAllowedError(messages.type_not_allowed)

        if declared_type not in self.content_types:
            raise FileTypeNotAllowedError(messages.type_not_allowed)

        if len(content) > self.max_bytes:
            raise FileTooLargeError(messages.too_large)

        try:
            validate_signature(content, declared_type)
        except HTTPException as exc:
            # The caller's router decides the status code.
            raise FileSignatureMismatchError(messages.signature_mismatch) from exc

        # Content-Type is client-controlled and is later served back to browsers.
        stored_type = resolve_mime(content, declared_type)
        return AcceptedUpload(
            stored_type=stored_type,
            extension=CONTENT_TYPE_TO_EXT.get(stored_type, 'bin'),
        )
