"""What a file-backed column keeps, and the address a reader is handed.

A row stores the **storage key** (``<organization_id>/<module>/<relative>``,
from :meth:`CoreFileStorageAPI.save_for_org_async`), or a foreign
``http(s)`` address, never the address a browser loads: that is built on
read, so the storage backend stays configuration.

:func:`served_url` and :func:`stored_reference` are total and idempotent, so
a client may post back what it was shown.
"""

from __future__ import annotations

import hashlib
import re

#: The route serving every stored file (``app/api/uploads.py``).
UPLOAD_ROUTE_PREFIX = '/uploads/'

#: A reference starting with one of these is already an address.
_ADDRESS_PREFIXES = ('http://', 'https://', '/')

#: Cover extensions the upload paths derive from the validated MIME type, plus
#: ``jpeg``, which older uploads wrote.
_COVER_EXTENSIONS = frozenset({'jpg', 'jpeg', 'png', 'gif', 'webp'})


def served_url(reference: str | None) -> str | None:
    """The address a client loads for *reference*: a key becomes
    ``/uploads/<key>``, an address is returned unchanged.
    """
    if not reference:
        return reference
    if reference.startswith(_ADDRESS_PREFIXES):
        return reference
    return f'{UPLOAD_ROUTE_PREFIX}{reference}'


def stored_reference(value: str | None) -> str | None:
    """What a file-backed column keeps for *value*, an address or a key.

    A served address becomes its key; a foreign one is kept.
    """
    if value is None:
        return None
    if value.startswith(UPLOAD_ROUTE_PREFIX):
        return value[len(UPLOAD_ROUTE_PREFIX) :]
    return value


def cover_extension(reference: str | None) -> str | None:
    """The extension *reference* names, if it names one of our covers.

    The forms write ``image_url``, so a row may name another row's picture: a
    delete takes only the extension and rebuilds the key from the organization
    and entity id it serves. A foreign address or another tail gives ``None``.
    """
    if not reference or reference.startswith(('http://', 'https://')):
        return None
    extension = reference.rsplit('.', 1)[-1].lower() if '.' in reference else ''
    return extension if extension in _COVER_EXTENSIONS else None


#: ``cover.<ext>`` as older uploads wrote it, or ``cover.<digest>.<ext>``.
_COVER_LEAF = re.compile(
    r'cover(?:\.(?P<digest>[0-9a-f]{12}))?\.(?:'
    + '|'.join(sorted(_COVER_EXTENSIONS))
    + r')'
)


def cover_leaf(content: bytes, extension: str) -> str:
    """The file name a cover with these bytes is saved under.

    It carries a digest so a replaced picture gets a new address, which browsers
    cannot answer from cache. It still starts ``cover.`` and ends in the
    extension, all the upload resolvers read.
    """
    return f'cover.{hashlib.sha256(content).hexdigest()[:12]}.{extension}'


def names_its_bytes(storage_key: str) -> bool:
    """Whether the file under *storage_key* can never hold other bytes.

    True only for a digest-named cover (:func:`cover_leaf`), so a browser may
    keep it for good; other names can be overwritten in place.
    """
    match = _COVER_LEAF.fullmatch(storage_key.rsplit('/', 1)[-1])
    return match is not None and match['digest'] is not None


def cover_leaf_of(reference: str | None) -> str | None:
    """The cover file name *reference* ends in, if it ends in one of ours.

    Like :func:`cover_extension`, only the tail is kept, so a reference cannot
    pick another row's file. A foreign address or another tail gives ``None``.
    """
    if not reference or reference.startswith(('http://', 'https://')):
        return None
    leaf = reference.rsplit('/', 1)[-1]
    return leaf if _COVER_LEAF.fullmatch(leaf) else None
