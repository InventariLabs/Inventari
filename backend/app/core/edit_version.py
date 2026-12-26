"""A record's version as an HTTP validator: its ETag, and the edit naming it.

Item and Document count writes in ``version`` (``version_id_col``), which the
ORM raises on every UPDATE and checks in its WHERE, so writing over a changed
row raises ``StaleDataError``.

The API sends it as ``ETag``. An edit sending it back in ``If-Match`` is
refused with 409 ``EDIT_CONFLICT`` when the record has moved past it; an edit
without the header is not compared.
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import TypeAdapter

from app.core.exceptions import ConflictException
from app.i18n.service import get_current_lang, get_error_message

#: The code of every refusal of an edit on an old copy, by precondition or by
#: the UPDATE.
EDIT_CONFLICT = 'EDIT_CONFLICT'


def etag_of(version: int) -> str:
    """The strong entity tag a record at *version* is sent with."""
    return f'"{version}"'


def if_match_holds(if_match: str | None, version: int) -> bool:
    """Whether an edit's ``If-Match`` names the record's current *version*.

    No header or ``*`` holds for any. Otherwise one tag of the comma-separated
    list must be this version's (a bare number counts). A weak tag never matches.
    """
    if if_match is None:
        return True
    tags = {tag.strip() for tag in if_match.split(',')}
    return '*' in tags or etag_of(version) in tags or str(version) in tags


def stale_edit_refusal(
    *, version: int, updated_at: datetime, changed_by: UUID | None
) -> ConflictException:
    """The 409 for an edit on a copy the record has moved past.

    Its details carry the version the next edit must name, when the record was
    last written, and who wrote it per the record's journal (``None`` if
    unknown).
    """
    details: dict[str, Any] = {
        'current_version': version,
        # Formatted as the record's own ``updated_at`` is answered.
        'updated_at': TypeAdapter(datetime).dump_python(updated_at, mode='json'),
        'changed_by': str(changed_by) if changed_by is not None else None,
    }
    return ConflictException(
        EDIT_CONFLICT,
        get_error_message('edit_conflict', get_current_lang()),
        details=details,
    )
