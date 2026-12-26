"""Check an upload's magic bytes against its declared type, not trusting
``Content-Type`` or the file name."""

from app.core.exceptions import catalogue_refusal

# Acceptable leading bytes per MIME type.
_SIGNATURES: dict[str, tuple[bytes, ...]] = {
    'image/png': (b'\x89PNG\r\n\x1a\n',),
    'image/jpeg': (b'\xff\xd8\xff',),
    'image/gif': (b'GIF87a', b'GIF89a'),
    'application/pdf': (b'%PDF',),
    # RIFF also covers wav and avi: webp needs a second check.
    'image/webp': (b'RIFF',),
    # ZIP containers (xlsx, docx, odt, jar etc.)
    'application/zip': (b'PK\x03\x04', b'PK\x05\x06', b'PK\x07\x08'),
    # Legacy MS Office (OLE2): .xls, .doc, .ppt
    'application/vnd.ms-excel': (b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1',),
    'application/msword': (b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1',),
}

# OLE2 magic names the container, not the format inside, so a declared .doc is
# kept and not stored as the first OLE2 entry that matches. No attachment
# accepts .doc (``upload_validation.ATTACHMENT_CONTENT_TYPES``), a product call.
_OLE2_FAMILY_MIMES = frozenset(
    {
        'application/msword',
        'application/vnd.ms-excel',
    }
)

# ZIP-based MIME types, looked up as 'application/zip'.
_ZIP_FAMILY_MIMES = frozenset(
    {
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',  # .xlsx
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',  # .docx
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',  # .pptx
        'application/x-zip-compressed',
    }
)

# Text formats have no signature and are not checked here: the caller's
# extension check is the only gate.
_NO_SIGNATURE_MIMES = frozenset(
    {
        'text/plain',
        'text/csv',
        'application/json',
        'application/xml',
        'text/xml',
        'image/svg+xml',  # XML text — relies on a separate sanitiser
    }
)


def _normalise_mime(declared_mime: str) -> str:
    """Map ZIP-family MIME types to the canonical 'application/zip' signature."""
    if declared_mime in _ZIP_FAMILY_MIMES:
        return 'application/zip'
    return declared_mime


def sniff_mime(content: bytes) -> str | None:
    """Return the MIME type implied by *content*'s magic bytes, or ``None``.

    ``None``: the bytes identify no type here. An OOXML file reads as
    ``application/zip``. Fall back to a declared type only after
    :func:`validate_signature` has passed.
    """
    if content.startswith(b'RIFF') and content[8:12] == b'WEBP':
        return 'image/webp'
    for mime, signatures in _SIGNATURES.items():
        if mime == 'image/webp':
            continue  # handled above: bare RIFF is not enough
        if any(content.startswith(sig) for sig in signatures):
            return mime
    return None


def resolve_mime(content: bytes, declared_mime: str) -> str:
    """Decide which MIME type to persist for *content*.

    The bytes win over the declaration, except where they cannot be more
    specific: text formats, ZIP and OLE2 families. Assumes
    :func:`validate_signature` has passed.
    """
    sniffed = sniff_mime(content)
    if sniffed is None:
        return declared_mime
    if sniffed == 'application/zip' and declared_mime in _ZIP_FAMILY_MIMES:
        return declared_mime
    if sniffed in _OLE2_FAMILY_MIMES and declared_mime in _OLE2_FAMILY_MIMES:
        return declared_mime
    return sniffed


def validate_signature(content: bytes, declared_mime: str) -> None:
    """Raise ``HTTPException(400)`` if *content* does not match *declared_mime*.

    A missing or unknown declared type and empty content are refused. Text
    formats (``_NO_SIGNATURE_MIMES``) are not checked.
    """
    if not declared_mime:
        raise catalogue_refusal('file_content_type_missing')

    if declared_mime in _NO_SIGNATURE_MIMES:
        return  # no signature to verify — extension check handles these

    effective_mime = _normalise_mime(declared_mime)
    signatures = _SIGNATURES.get(effective_mime)
    if signatures is None:
        # Unknown MIME: reject rather than accept blindly.
        raise catalogue_refusal('file_type_not_allowed')

    if not content:
        raise catalogue_refusal('file_empty')

    if not any(content.startswith(sig) for sig in signatures):
        raise catalogue_refusal('file_signature_mismatch')

    # WEBP must also carry 'WEBP' at offset 8.
    if declared_mime == 'image/webp' and content[8:12] != b'WEBP':
        raise catalogue_refusal('file_not_webp')
