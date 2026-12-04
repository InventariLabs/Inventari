"""A record's version as an HTTP validator: its ETag, and the edit that names it.

Item and Document count their writes in ``version`` (``version_id_col``):
the ORM raises the number with every UPDATE and puts the number it read into
that UPDATE's WHERE clause, so a write over a row somebody changed since it
was read matches nothing and fails with ``StaleDataError`` instead of quietly
replacing their change.

The API sends the number as the record's ``ETag``. An edit that sends it back
in ``If-Match`` says which copy it was made on, and is refused with 409
``EDIT_CONFLICT`` when the record has moved past it. An edit without the
header is not compared with anything: the contract is additive, and a client
that never read an ETag behaves as it always has.
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import TypeAdapter

from app.core.exceptions import ConflictException
from app.i18n.service import get_current_lang, get_error_message

#: The code of every refusal of an edit made on an old copy, whether the
#: precondition said so or the UPDATE found the row moved.
EDIT_CONFLICT = 'EDIT_CONFLICT'


def etag_of(version: int) -> str:
    """The strong entity tag a record at *version* is sent with."""
    return f'"{version}"'


def if_match_holds(if_match: str | None, version: int) -> bool:
    """Whether an edit's ``If-Match`` names the record's current *version*.

    No header, or ``*``, holds for any version. Otherwise the header is a
    comma-separated list of entity tags, and one of them must be this
    version's; a bare number is read as its tag. A weak tag (``W/"3"``) never
    matches: ``If-Match`` compares strongly.
    """
    if if_match is None:
        return True
    tags = {tag.strip() for tag in if_match.split(',')}
    return '*' in tags or etag_of(version) in tags or str(version) in tags


def stale_edit_refusal(
    *, version: int, updated_at: datetime, changed_by: UUID | None
) -> ConflictException:
    """The 409 for an edit made on a copy the record has moved past.

    Its details say where the record stands now, so a client can tell its
    reader what happened before asking them to reload: the version the next
    edit must name, when the record was last written, and who wrote it as far
    as the record's own journal says (``None`` when it does not).
    """
    details: dict[str, Any] = {
        'current_version': version,
        # In the form the record's own ``updated_at`` is answered in.
        'updated_at': TypeAdapter(datetime).dump_python(updated_at, mode='json'),
        'changed_by': str(changed_by) if changed_by is not None else None,
    }
    return ConflictException(
        EDIT_CONFLICT,
        get_error_message('edit_conflict', get_current_lang()),
        details=details,
    )
