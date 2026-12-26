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

    Over the whole frame, not the preview: a warning must speak about the file.
    """
    counts: dict[str, int] = {}
    for column in df.columns:
        values = df[column].astype('string').str.strip()
        counts[column] = int(values.ne('').sum())
    return counts


def _not_numbers(full_df: pd.DataFrame, preview: pd.DataFrame) -> dict[str, list[int]]:
    """Per column, the preview rows whose filled cell does not read as a number.

    Read as a price, the most accepting reading: a currency is not marked.
    """
    sheet = SheetColumns(full_df)
    marked: dict[str, list[int]] = {}
    for column in full_df.columns:
        for row, value in enumerate(preview[column]):
            if cell_text(value) is None:
                continue
            try:
                sheet.number(value, column, money=True)
            # ``ArithmeticError``: "1,2.3,4" adds up to no number.
            except (ValueError, ArithmeticError):
                marked.setdefault(column, []).append(row)
    return marked


def dates_as_stored(full_df: pd.DataFrame, preview: pd.DataFrame) -> pd.DataFrame:
    """The preview with every date column written as the import will store it.

    A column whose filled cells are all numeric dates is read day- or
    month-first from the whole column, and shown in words in the reader's
    language ("5 lis 2026"), so a swapped day is seen before writing. Only a
    date field should show this; the cells as written travel beside it
    (:func:`analyze_import_file`) for a batch or serial number.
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

    The file is parsed once: an xlsx is a ZIP, and a failed second read would
    leave a wrong total the reader acts on.

    ``preview_rows`` shows a date column as the day it will be stored,
    ``preview_rows_as_written`` every cell as written: the mapping step shows the
    first for a date field, the second for everything else.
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

    The import asks only for items:write and both create switches default to on,
    so without this it would grant what ``POST /categories`` and
    ``POST /locations`` gate. Refused, not silently downgraded, and only when the
    mapping names the column; every missing key is named.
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


#: Separators between the steps of a location path: the breadcrumb's, which
#: people paste, and ``>`` for keyboards without it.
_PATH_SEPARATORS = ('\u203a', '>')

#: Candidates a refusal spells out before it cuts the list.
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

    A partial path is enough.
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
    """Look up a storage location by name or path from an import row.

    A bare name is not an address: names are unique only among siblings, so the
    location is read from every row, never carried over from the first. A partial
    path is enough if it picks out one place; a name picking out several is
    refused with the candidates, never chosen for the caller.

    With a *founder*, the missing steps are created in their name inside the
    longest leading part that exists, carrying *context_tag*, and each new path
    is appended to *founded*. Without one an unknown place resolves to ``None``.
    """
    from app.core.public_api import core_api

    text = row_text(row, mapping.get('location'))
    if not text and default_id:
        return default_id
    if not text:
        return None
    if text in cache:
        return cache[text]

    # Every location: the default page of 200 would hide the later ones.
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

    # Found the rest under the longest leading part that names a place; if
    # none does, the whole path goes at the top.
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
    """Look up a category by code or name from an import row.

    A seeded category answers to its code, stored name and shown names; a stored
    name wins over a shown one.

    *default_id* (or ``None``) when the row names no category. An unknown one is
    created in *founder*'s name (under *context_tag*, appended to *founded*);
    without a founder the row is refused, so no category is silently dropped.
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
