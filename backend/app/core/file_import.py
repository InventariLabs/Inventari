"""Shared file import utilities (CSV/XLS analysis)."""

from typing import Any
from uuid import UUID

import pandas as pd
from babel.dates import format_skeleton
from sqlalchemy.ext.asyncio import AsyncSession

from app.core._file_import_types import FileAnalysis
from app.core.contracts import CategoryCreateDTO, SystemPermission, UserContextDTO
from app.core.exceptions import ForbiddenException, ServiceRejectionError
from app.core.import_sheet import (
    SheetColumns,
    cell_text,
    looks_like_numeric_date,
    read_sheet,
    row_text,
)
from app.core.location_path import join_location_path
from app.core.logging import get_logger
from app.i18n.service import get_current_lang, get_plural_error_message
from app.i18n.workbook import category_labels

logger = get_logger(__name__)


#: How many rows the mapping step shows the reader before they commit.
PREVIEW_ROWS = 5


def _filled_counts(df: pd.DataFrame) -> dict[str, int]:
    """Per column, how many of the file's rows carry a non-empty value.

    Read over the whole frame, not the preview: a mapping step that warns
    about the data must speak about the file, and the preview stops at
    ``PREVIEW_ROWS`` rows — a sheet whose codes start below them is not an
    empty-coded sheet, whatever the first rows say.
    """
    counts: dict[str, int] = {}
    for column in df.columns:
        values = df[column].astype('string').str.strip()
        counts[column] = int(values.ne('').sum())
    return counts


def _not_numbers(full_df: pd.DataFrame, preview: pd.DataFrame) -> dict[str, list[int]]:
    """Per column, the preview rows whose filled cell does not read as a number.

    Read as the import reads a price, the reading that accepts the most: a
    currency beside the digits is not marked.
    """
    sheet = SheetColumns(full_df)
    marked: dict[str, list[int]] = {}
    for column in full_df.columns:
        for row, value in enumerate(preview[column]):
            if cell_text(value) is None:
                continue
            try:
                sheet.number(value, column, money=True)
            # ``ArithmeticError``: digits and separators that add up to no
            # number ("1,2.3,4").
            except (ValueError, ArithmeticError):
                marked.setdefault(column, []).append(row)
    return marked


def dates_as_stored(full_df: pd.DataFrame, preview: pd.DataFrame) -> pd.DataFrame:
    """The preview with every date column written as the import will store it.

    A column whose every filled cell is a numeric date ("05.11.2026") is read
    the way the import will read it — day-first or month-first, decided from
    the whole column — and each preview cell shows that day in words in the
    reader's language ("5 lis 2026"), so a day swapped with its month is seen
    before the rows are written, not after. Only the column mapped to a date
    field should show this reading; the cells as the file writes them travel
    beside it (:func:`analyze_import_file`), for a column the reader maps to
    a text field such as a batch or a serial number.
    """
    shown = preview.copy()
    sheet = SheetColumns(full_df)
    for column in full_df.columns:
        filled = [text for text in map(cell_text, full_df[column]) if text]
        if not filled or not all(looks_like_numeric_date(text) for text in filled):
            continue
        shown[column] = [
            _stored_date(value, column, sheet) for value in preview[column]
        ]
    return shown


def _stored_date(value: Any, column: str, sheet: SheetColumns) -> Any:
    """One preview cell as the stored day in words; the cell itself when unreadable."""
    if cell_text(value) is None:
        return value
    try:
        day = sheet.date(value, column)
    except ValueError:
        return value
    return format_skeleton('yMMMd', day, locale=get_current_lang())


async def analyze_import_file(file_content: bytes, filename: str) -> FileAnalysis:
    """Return headers, a short preview, the total row count and per-column
    filled counts.

    The file is parsed ONCE. The five preview rows and the count come from the
    same pass, not from a second read in full purely to count them — and an xlsx is a ZIP, so
    the second pass paid the decompression cost a second time on a file
    somebody uploaded. When that second read failed the count silently
    stayed at five, which is the other reason it is gone: a wrong total is
    worse than a refusal, because the reader acts on it.

    Two readings of the preview travel together: ``preview_rows`` with a
    date column written as the day it will be stored, and
    ``preview_rows_as_written`` with every cell as the file writes it. The
    mapping step shows the first for a date field and the second for
    everything else, so a batch number that reads like a date keeps its
    characters.
    """
    full_df = read_sheet(file_content, filename)

    preview = full_df.head(PREVIEW_ROWS)
    preview = preview.where(pd.notnull(preview), None)
    as_written = preview.fillna('').to_dict(orient='records')
    not_numbers = _not_numbers(full_df, preview)
    preview = dates_as_stored(full_df, preview)

    return {
        'headers': list(full_df.columns),
        'preview_rows': preview.fillna('').to_dict(orient='records'),
        'preview_rows_as_written': as_written,
        'total_rows': len(full_df),
        'filled_counts': _filled_counts(full_df),
        'preview_not_numbers': not_numbers,
    }


def refuse_founding_without_permission(
    user: UserContextDTO,
    mapping: Any,
    *,
    create_missing_locations: bool,
    create_missing_categories: bool,
) -> None:
    """Refuse an import that would found what its caller may not create.

    Founding a category or a whole location path is the work the front doors
    (POST /categories, POST /locations) gate by permission — an import asks
    for items:write only, and both switches default to on, so without this
    check it would grant a permission the caller does not hold. Refused, not
    silently downgraded: the sheet asked for creation, and quietly importing
    without it would be a half-true answer. The sheet asks only through a
    column the mapping names — with no category or location column nothing can
    be founded, whatever the switches say. Every missing key is named, so an
    account short on both reads one refusal that says the whole price.
    """
    named = mapping if isinstance(mapping, dict) else {}
    wanted = (
        (
            create_missing_categories,
            'category',
            SystemPermission.CATEGORIES_WRITE,
            'categories:write',
        ),
        (
            create_missing_locations,
            'location',
            SystemPermission.STORAGES_WRITE,
            'locations:write',
        ),
    )
    missing = [
        key
        for asked, field, permission, key in wanted
        if asked and named.get(field) and not user.has_permission(permission)
    ]
    if missing:
        raise ForbiddenException(
            message=get_plural_error_message(
                'import_create_forbidden',
                len(missing),
                get_current_lang(),
                permissions=', '.join(missing),
            )
        )


#: What the application itself puts between the steps of a location's path.
#: The breadcrumb on every screen uses it, so it is what somebody copying a
#: location out of the interface will paste into a spreadsheet. ``>`` is
#: accepted beside it because the typographic character does not survive
#: every keyboard.
_PATH_SEPARATORS = ('\u203a', '>')

#: How many candidates a refusal spells out before it starts counting.
_CANDIDATES_SHOWN = 5


def _split_location_path(text: str) -> list[str]:
    """``"Home > Garage > Rack A"`` into its steps, outermost first."""
    for separator in _PATH_SEPARATORS:
        text = text.replace(separator, '\x00')
    return [part.strip() for part in text.split('\x00') if part.strip()]


def _full_path(location: Any, by_id: dict[UUID, Any]) -> str:
    """The location as the interface writes it, root first."""
    names: list[str] = []
    seen: set[UUID] = set()
    current = location
    while current is not None and current.id not in seen:
        seen.add(current.id)
        names.append(current.name)
        current = by_id.get(current.parent_id) if current.parent_id else None
    return join_location_path(reversed(names))


def _path_ends_at(location: Any, segments: list[str], by_id: dict[UUID, Any]) -> bool:
    """Whether *segments* name this location and its parents, innermost last.

    A partial path is enough: ``Rack A > Shelf 1`` picks out one shelf
    without anybody having to write the site and the building above it.
    """
    current = location
    for name in reversed(segments):
        if current is None or current.name.casefold() != name.casefold():
            return False
        current = by_id.get(current.parent_id) if current.parent_id else None
    return True


async def resolve_storage_location_async(
    db: AsyncSession,
    org_id: UUID,
    row: pd.Series,
    mapping: dict[str, str],
    default_id: str | None,
    cache: dict[str, str],
    *,
    founder: UserContextDTO | None = None,
    founded: list[str] | None = None,
    context_tag: str | None = None,
) -> str | None:
    """Async: look up a storage location by name or path from an import row.

    A bare name is not an address. Names are unique among siblings and
    nowhere else, so "Shelf 1" may sit under every rack in the building —
    and since the depth limit was lifted, naming places that way is the
    ordinary thing to do. The location is read from every row, so no first row can file a whole
    delivery onto the wrong shelf without a word to anybody.

    A path resolves as far as it is given: the last step names the location,
    the ones before it name its parents, and a partial path is enough as
    long as it picks out one place. A name that picks out several is
    refused, with the candidates spelled out — the caller shows the refusal
    beside the row it came from, which is the one place a person can act on
    it. Choosing for them is the one thing this must not do.

    With a *founder*, a place the organization has not got is created in
    their name: the steps that name an existing place are kept, the ones
    after them are founded inside it, and each new place's path is appended
    to *founded*. A founded place carries *context_tag*, the module's own.
    Without a founder an unknown place resolves to ``None``.
    """
    from app.core.public_api import core_api

    text = row_text(row, mapping.get('location'))
    if not text and default_id:
        return default_id
    if not text:
        return None
    if text in cache:
        return cache[text]

    # Every location, not the first page of them: the default page size is
    # 200 and an organization with more places than that would have had its
    # later ones read as "no such location".
    locations = await core_api.locations.list_async(db, org_id, limit=100_000)
    by_id = {loc.id: loc for loc in locations}
    segments = _split_location_path(text)
    if not segments:
        return None

    place = _one_place(segments, locations, by_id, text)
    if place is not None:
        cache[text] = str(place.id)
        return cache[text]
    if founder is None:
        return None

    # The longest leading part of the path that names a place is where the
    # rest is founded; none at all founds the whole path at the top.
    kept = len(segments) - 1
    parent = None
    while kept and parent is None:
        leading = segments[:kept]
        parent = _one_place(leading, locations, by_id, join_location_path(leading))
        if parent is None:
            kept -= 1
    parent_id: UUID | None = parent.id if parent else None
    for name in segments[kept:]:
        place = await core_api.locations.create_async(
            db,
            org_id,
            name=name,
            user_id=founder.id,
            parent_id=parent_id,
            context_tag=context_tag,
        )
        by_id[place.id] = place
        parent_id = place.id
        if founded is not None:
            founded.append(_full_path(place, by_id))

    cache[text] = str(parent_id)
    return cache[text]


def _one_place(
    segments: list[str], locations: list[Any], by_id: dict[UUID, Any], text: str
) -> Any | None:
    """The one location *segments* name, ``None`` for none; several are refused."""
    candidates = [loc for loc in locations if _path_ends_at(loc, segments, by_id)]
    if len(candidates) > 1:
        paths = sorted(_full_path(loc, by_id) for loc in candidates)
        shown = ', '.join(paths[:_CANDIDATES_SHOWN])
        if len(paths) > _CANDIDATES_SHOWN:
            shown += ', …'
        raise ServiceRejectionError(
            'storage_location_ambiguous',
            text=text,
            count=len(paths),
            shown=shown,
            example=paths[0],
        )
    return candidates[0] if candidates else None


async def resolve_category_async(
    db: AsyncSession,
    org_id: UUID,
    row: pd.Series,
    mapping: dict[str, str],
    default_id: str | None,
    cache: dict[str, str],
    *,
    founder: UserContextDTO | None = None,
    founded: list[str] | None = None,
    context_tag: str | None = None,
) -> str | None:
    """Async: look up a category by code or name from an import row.

    A seeded category answers to its code, its stored name and the names the
    screens show for it; a stored name wins over a shown one.

    ``None`` means the row names no category. One the organization has not got
    is created in *founder*'s name (under *context_tag*, its name appended to
    *founded*), and without a founder the row is refused by name: a record
    filed under no category would count as imported while its category was
    dropped.
    """
    from app.core.public_api import core_api

    column = mapping.get('category')
    name = row_text(row, column)
    if not name:
        return default_id or None
    key = name.casefold()
    if key in cache:
        return cache[key]

    categories = await core_api.categories.list_async(db, org_id)
    match = next(
        (
            cat
            for cat in categories
            if (cat.code and cat.code.casefold() == key)
            or (cat.name and cat.name.casefold() == key)
        ),
        None,
    ) or next(
        (
            cat
            for cat in categories
            if key in (label.casefold() for label in category_labels(cat.code))
        ),
        None,
    )
    if match:
        cache[key] = str(match.id)
        return cache[key]
    if founder is None:
        raise ServiceRejectionError(
            'import_column_category_not_found', column=column, value=name
        )
    created = await core_api.categories.create_async(
        db, CategoryCreateDTO(name=name, context_tag=context_tag), founder
    )
    if founded is not None:
        founded.append(name)
    cache[key] = str(created.id)
    return cache[key]
