import re
from collections.abc import Awaitable, Callable, Iterable
from datetime import date
from typing import cast
from uuid import UUID, uuid4

from sqlalchemy import ColumnElement, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

from . import document_types as dt
from .document_profile_service import get_profile
from .models import Document, DocumentNumberSequence
from .models.profile import DEFAULT_NUMBER_PADDING, DEFAULT_NUMBERING_FORMAT


def _get_type_label(doc_type: str, type_labels: dict[str, str] | None) -> str:
    """The organization's own label for *doc_type*, else its short code.

    ``{TYPE_LABEL}`` shows the profile's label table, which may skip types; a skipped or
    blank one falls back to the short code ``{TYPE}`` writes, never the enum name. A
    legacy spelling reads its canonical type's label.
    """
    if type_labels:
        label = type_labels.get(doc_type)
        if label is None:
            label = type_labels.get(dt.normalize(doc_type))
        if isinstance(label, str) and label.strip():
            return label.strip()
    return dt.short_code(doc_type)


def _parse_seq_format(format_str: str) -> tuple[str, int]:
    match = re.search(r'\{SEQ:(\d+)d\}', format_str)
    if match:
        placeholder = match.group(0)
        digits = int(match.group(1))
        return placeholder, digits
    return '{SEQ:03d}', 3


def _with_seq_width(format_str: str, width: int) -> str:
    """*format_str* with its sequence placeholder stated at *width* digits.

    Lets a type keep the width already printed on its paper without a format of its own.
    """
    placeholder, _ = _parse_seq_format(format_str)
    return format_str.replace(placeholder, f'{{SEQ:{width}d}}')


def _extract_seq(number: str, prefix: str) -> int | None:
    """Return the integer sequence in ``number`` after ``prefix``, or None.

    Only fully-numeric suffixes count (as the PO numbering regex ``^[0-9]+$``), so
    'IN/2026/042-A' is skipped. The number must start with the prefix, not just match
    its length: this is part of the warehouse module's public API.
    """
    if not number.startswith(prefix):
        return None
    suffix = number[len(prefix) :]
    if re.fullmatch(r'\d+', suffix):
        return int(suffix)
    return None


async def _build_prefix(
    db: AsyncSession,
    org_id: UUID,
    doc_type: str,
    profile_format: str,
    document_date: date | None = None,
) -> str:
    """The literal text every number of this type and period starts with.

    ``{TYPE}`` writes the short code (``II/2026/001``), never the stored
    ``INTERNAL_OUT``, which would also let one number contain another in a search.
    ``{TYPE_LABEL}`` writes the profile's label.

    ``{YEAR}`` and ``{MONTH}`` are the document's own date, the one the register and
    period guard read. Without one (always for a production run) it is the
    organization's today, not the server's UTC date.
    """
    on = document_date or await core_api.organizations.today_async(db, org_id)
    year = on.year
    month = on.month
    type_label = dt.short_code(doc_type)

    if '{TYPE_LABEL}' in profile_format:
        profile = await get_profile(db, org_id)
        if profile and profile.type_labels:
            type_label = _get_type_label(doc_type, profile.type_labels)

    prefix = profile_format
    prefix = prefix.replace('{TYPE}', dt.short_code(doc_type))
    prefix = prefix.replace('{TYPE_LABEL}', type_label)
    prefix = prefix.replace('{YEAR}', str(year))
    prefix = prefix.replace('{MONTH}', f'{month:02d}')
    prefix = re.sub(r'\{ORG_PREFIX\}', '', prefix)
    placeholder, _ = _parse_seq_format(prefix)
    prefix = prefix.replace(placeholder, '')

    return prefix


#: How a type whose records are not documents (purchase orders, with a table of their
#: own) reports the largest sequence it has printed under a prefix.
HighestInUse = Callable[[str], Awaitable[int]]


def highest_sequence(numbers: Iterable[str], prefix: str) -> int:
    """The largest fully-numeric sequence among *numbers* under *prefix*."""
    highest = 0
    for number in numbers:
        seq = _extract_seq(number, prefix)
        if seq is not None and seq > highest:
            highest = seq
    return highest


async def _highest_in_use_async(db: AsyncSession, org_id: UUID, prefix: str) -> int:
    """The largest sequence already printed on a document under *prefix*.

    Only fully-numeric suffixes count: others are skipped, and sort past numeric ones,
    so taking the last row would miss the maximum. Read when a prefix is first counted,
    so a running organization continues from where it was.
    """
    numbers = await db.scalars(
        select(Document.number).where(
            Document.organization_id == org_id,
            Document.number.like(f'{prefix}%'),
        )
    )
    return highest_sequence(numbers.all(), prefix)


async def _next_in_sequence_async(
    db: AsyncSession,
    org_id: UUID,
    prefix: str,
    highest_in_use: HighestInUse | None = None,
) -> int:
    """Take the next number under *prefix* and leave the counter one higher.

    The counter records what was handed out, so a deleted draft does not give its number
    back. One atomic statement in the caller's transaction, with no advisory lock: the
    counter row is held until the caller commits, so callers claim as late as they can.
    A session of its own would hold a second pooled connection, and a burst of documents
    would starve the pool.
    """
    table = DocumentNumberSequence.__table__
    claimed = await db.scalar(
        update(DocumentNumberSequence)
        .where(
            DocumentNumberSequence.organization_id == org_id,
            DocumentNumberSequence.prefix == prefix,
        )
        .values(next_value=DocumentNumberSequence.next_value + 1)
        .returning(DocumentNumberSequence.next_value - 1)
    )
    if claimed is not None:
        return claimed
    floor = (
        await highest_in_use(prefix)
        if highest_in_use is not None
        else await _highest_in_use_async(db, org_id, prefix)
    )
    # A worker that lost the race to create the counter lands on the conflict
    # branch and takes the next number of the winner's counter instead.
    return cast(
        int,
        await db.scalar(
            insert(DocumentNumberSequence)
            .values(organization_id=org_id, prefix=prefix, next_value=floor + 2)
            .on_conflict_do_update(
                index_elements=['organization_id', 'prefix'],
                set_={'next_value': table.c.next_value + 1},
            )
            .returning(DocumentNumberSequence.next_value - 1)
        ),
    )


async def _format_in_force(
    db: AsyncSession,
    org_id: UUID,
    sequence_format: str | None,
    sequence_width: int | None = None,
) -> tuple[str, int]:
    """``(format, digits)``: the per-type override, else the profile's, else the
    default.

    *sequence_width* changes only the digits, not the shape.
    """
    if sequence_format:
        _, digits = _parse_seq_format(sequence_format)
        if sequence_width is not None:
            return _with_seq_width(sequence_format, sequence_width), sequence_width
        return sequence_format, digits
    profile = await get_profile(db, org_id)
    if profile:
        if sequence_width is not None:
            return (
                _with_seq_width(profile.numbering_format, sequence_width),
                sequence_width,
            )
        return profile.numbering_format, int(profile.number_padding)
    # The preset's and column's own constant, so an organization with no profile yet is
    # numbered the same way.
    if sequence_width is not None:
        return _with_seq_width(DEFAULT_NUMBERING_FORMAT, sequence_width), sequence_width
    return DEFAULT_NUMBERING_FORMAT, DEFAULT_NUMBER_PADDING


async def number_for_date_async(
    db: AsyncSession,
    org_id: UUID,
    doc_type: str,
    number: str,
    sequence_format: str | None,
    document_date: date | None,
    highest_in_use: HighestInUse | None = None,
) -> str:
    """*number* if it is still filed where *document_date* says, else a new one.

    The number carries the period, so a draft moved from December to January is
    renumbered, to agree with the register and period guard. The old number is not given
    back.
    """
    format_str, _ = await _format_in_force(db, org_id, sequence_format)
    prefix = await _build_prefix(db, org_id, doc_type, format_str, document_date)
    if number.startswith(prefix) and _extract_seq(number, prefix) is not None:
        return number
    return await generate_number(
        db, org_id, doc_type, sequence_format, document_date, highest_in_use
    )


#: The letters an identifier may end on, never a digit: ``generate_number`` writes the
#: sequence digits last, so the two shapes stay apart whatever the format.
_IDENTIFIER_TAIL = 'ABCDEF'


def temporary_number() -> str:
    """What a draft carries until confirmation gives it its number.

    Numbering drafts at creation left register gaps for documents thrown away. The
    number is drawn at ``confirm_document``. Eleven hex characters of a UUID keep drafts
    apart; the final hex *letter* is what ``is_temporary_number`` reads, since every
    issued number ends on a digit.
    """
    token = uuid4().hex
    return f'DRAFT-{token[:11].upper()}{_IDENTIFIER_TAIL[int(token[11], 16) % 6]}'


#: The shape ``temporary_number`` writes. The whole string must match:
#: ``DRAFT-IN/2026/0003`` and ``DRAFT-000000000001`` can be issued numbers of a
#: configured format.
_TEMPORARY_NUMBER = re.compile(r'DRAFT-[0-9A-F]{11}[A-F]')


def has_register_number() -> ColumnElement[bool]:
    """The documents ``is_temporary_number`` answers no for, as a condition."""
    return Document.number.op('!~')(f'^{_TEMPORARY_NUMBER.pattern}$')


def is_temporary_number(number: str) -> bool:
    """Is *number* a draft's identifier rather than a number of the register?

    The whole shape decides, not the prefix: ``DRAFT-{TYPE}/{YEAR}/{SEQ:03d}`` and
    ``DRAFT-000000000{SEQ:03d}`` are legal profile formats. Issued numbers end on a
    digit, identifiers on a hex letter, so detection does not depend on the format.

    The only drafts carrying a register number were numbered outside confirmation
    (carried-over data, fixtures). Confirmation draws one only for a document without
    it.
    """
    return _TEMPORARY_NUMBER.fullmatch(number) is not None


async def generate_number(
    db: AsyncSession,
    org_id: UUID,
    doc_type: str,
    sequence_format: str | None = None,
    document_date: date | None = None,
    highest_in_use: HighestInUse | None = None,
    sequence_width: int | None = None,
) -> str:
    """Next free number for ``doc_type`` in this organization.

    ``sequence_format`` is the per-type ``DocumentTypeConfig`` override, passed by the
    caller that loaded it. ``document_date`` is the date the document is *for*
    (scheduled date, as the period guard and register read it) and sets the prefix's
    year and month; absent, the organization's today.

    The sequence digits are written last and nothing may be appended after them:
    ``is_temporary_number`` relies on every issued number ending on a digit.
    """
    format_str, digits = await _format_in_force(
        db, org_id, sequence_format, sequence_width
    )
    prefix = await _build_prefix(db, org_id, doc_type, format_str, document_date)

    seq = await _next_in_sequence_async(db, org_id, prefix, highest_in_use)
    return f'{prefix}{seq:0{digits}d}'
