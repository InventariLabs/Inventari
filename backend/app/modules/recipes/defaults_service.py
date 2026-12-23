"""Service for ingredient nutrition defaults.

Handles system defaults (seeded from JSON, organization_id=NULL)
and per-organisation overrides (organization_id=UUID).

Lookup hierarchy (``lookup_default``): the name is matched in every language,
because nutrition data depends on the ingredient, not on the interface
language. Among the matches an org override beats a system default, and
within each of those the entry in the current language beats the others.
"""

from __future__ import annotations

import json
import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import acquire_advisory_lock, escape_ilike, paginate_async
from app.core.exceptions import AppException
from app.core.logging import get_logger
from app.core.module_sdk import (
    SheetColumns,
    cell_text,
    read_sheet,
    rows_to_csv,
)
from app.i18n.service import get_current_lang, get_error_message

from ._name_matching import normalize_name
from ._schemas_admin import IngredientDefaultCreate
from .models import IngredientNutritionDefault

log = get_logger(__name__)


# ---------------------------------------------------------------------------
# Lookup
# ---------------------------------------------------------------------------


async def lookup_default(
    db: AsyncSession,
    name: str,
    lang: str = 'en',
    org_id: uuid.UUID | None = None,
) -> IngredientNutritionDefault | None:
    """Return the best matching default for *name*.

       Priority: org override > system default; within each group the current
    language wins and other languages act as a fallback — nutrition
       data must not depend on the UI language, only on the ingredient name.
       Returns None when no match is found.
    """
    return (await lookup_defaults(db, [name], lang, org_id)).get(name)


async def lookup_defaults(
    db: AsyncSession,
    names: list[str],
    lang: str = 'en',
    org_id: uuid.UUID | None = None,
) -> dict[str, IngredientNutritionDefault]:
    """:func:`lookup_default` for many names in one read.

    Keyed by the name as given; a name nothing matches is left out.
    """
    normalized = {name: normalize_name(name) for name in names}
    if not normalized:
        return {}

    result = await db.execute(
        select(IngredientNutritionDefault).where(
            IngredientNutritionDefault.name_normalized.in_(set(normalized.values())),
            or_(
                IngredientNutritionDefault.organization_id == org_id,
                IngredientNutritionDefault.organization_id.is_(None),
            ),
        )
    )

    # Org overrides first; within each group prefer the current language.
    # A single-language user is unaffected (their language still wins), the
    # lookup simply stops going dark after a UI language switch.
    rows = sorted(
        result.scalars().all(),
        key=lambda row: (row.organization_id != org_id, row.lang != lang),
    )
    best: dict[str, IngredientNutritionDefault] = {}
    for row in rows:
        best.setdefault(row.name_normalized, row)
    return {name: best[key] for name, key in normalized.items() if key in best}


# ---------------------------------------------------------------------------
# List / search
# ---------------------------------------------------------------------------


async def list_defaults(
    db: AsyncSession,
    org_id: uuid.UUID,
    lang: str = 'en',
    q: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[IngredientNutritionDefault], int]:
    """Return paginated defaults visible to *org_id* (system + org overrides)."""
    stmt = select(IngredientNutritionDefault).where(
        IngredientNutritionDefault.lang == lang,
        or_(
            IngredientNutritionDefault.organization_id == org_id,
            IngredientNutritionDefault.organization_id.is_(None),
        ),
    )
    if q:
        # normalize_name only lowercases, transliterates to ASCII and strips
        # the outer whitespace — `%` and `_` pass through untouched.
        pattern = f'%{escape_ilike(normalize_name(q))}%'
        stmt = stmt.where(IngredientNutritionDefault.name_normalized.like(pattern))

    return await paginate_async(
        db,
        stmt.order_by(IngredientNutritionDefault.name_normalized),
        limit=limit,
        offset=offset,
    )


# ---------------------------------------------------------------------------
# Upsert / delete
# ---------------------------------------------------------------------------


async def upsert_org_default(
    db: AsyncSession,
    org_id: uuid.UUID,
    data: dict[str, Any],
) -> IngredientNutritionDefault:
    """Create or update an org-level override for a given ingredient + lang."""
    lang = data.get('lang', 'en')
    normalized = normalize_name(data['name'])

    # TOCTOU guard: lock the (org, lang, name) slot so concurrent requests
    # don't both see "no existing" and double-insert.
    await acquire_advisory_lock(db, f'recipes.defaults:{org_id}:{lang}:{normalized}')

    result = await db.execute(
        select(IngredientNutritionDefault).where(
            IngredientNutritionDefault.organization_id == org_id,
            IngredientNutritionDefault.lang == lang,
            IngredientNutritionDefault.name_normalized == normalized,
        )
    )
    existing = result.scalars().first()

    if existing:
        for field in (
            'name',
            'calories_kcal',
            'protein_g',
            'fat_g',
            'carbs_g',
            'fiber_g',
            'sugar_g',
            'salt_g',
        ):
            if field in data:
                setattr(existing, field, data[field])
        existing.source = 'manual'
        await db.flush()
        await db.refresh(existing)
        return existing

    obj = IngredientNutritionDefault(
        id=uuid.uuid4(),
        organization_id=org_id,
        lang=lang,
        name=data['name'],
        name_normalized=normalized,
        calories_kcal=Decimal(str(data['calories_kcal'])),
        protein_g=_opt_decimal(data.get('protein_g')),
        fat_g=_opt_decimal(data.get('fat_g')),
        carbs_g=_opt_decimal(data.get('carbs_g')),
        fiber_g=_opt_decimal(data.get('fiber_g')),
        sugar_g=_opt_decimal(data.get('sugar_g')),
        salt_g=_opt_decimal(data.get('salt_g')),
        source='manual',
        is_system=False,
    )
    db.add(obj)
    await db.flush()
    await db.refresh(obj)
    return obj


async def delete_org_default(
    db: AsyncSession,
    org_id: uuid.UUID,
    default_id: uuid.UUID,
) -> None:
    """Delete an org override.

    Raises AppException(404) if not found, PermissionError if system-owned.
    """
    result = await db.execute(
        select(IngredientNutritionDefault).where(
            IngredientNutritionDefault.id == default_id,
            IngredientNutritionDefault.organization_id == org_id,
        )
    )
    row = result.scalars().first()
    if not row:
        raise AppException(
            status_code=404,
            code='NOT_FOUND',
            message=get_error_message('not_found', get_current_lang()),
        )
    if row.is_system or row.organization_id is None:
        raise PermissionError('cannot_delete_system_default')
    await db.delete(row)
    await db.flush()


# ---------------------------------------------------------------------------
# Import / export
# ---------------------------------------------------------------------------


_NUTRIENT_FIELDS = (
    'calories_kcal',
    'protein_g',
    'fat_g',
    'carbs_g',
    'fiber_g',
    'sugar_g',
    'salt_g',
)


def _says_system(item: dict[str, Any]) -> bool:
    flag = item.get('is_system')
    return flag is True or str(flag).strip().lower() in ('true', '1')


def _same_numbers(row: IngredientNutritionDefault, item: dict[str, Any]) -> bool:
    return all(
        _opt_decimal(item.get(field)) == getattr(row, field)
        for field in _NUTRIENT_FIELDS
    )


def read_defaults_csv(content: bytes, filename: str) -> list[dict[str, Any]]:
    """A CSV sheet as the row dicts :func:`import_defaults` validates.

    Read through the shared reader, the one place that knows how the file a
    user actually has writes itself — a BOM, the local codepage, and the
    semicolon most European locales put between columns. A door with a
    reader of its own took a semicolon sheet for one unreadable column, and
    decoded cp1250 with ``errors='replace'``: the Polish letters reached the
    column as '�' under a 200.

    A nutrient cell is read as the number it names by the same reader every
    other import door uses (:class:`SheetColumns`): "1 289,5" is 1289.5 and
    "1.234,5" is 1234.5, and a lone dot is read by what the rest of its
    column says. A cell the reader cannot read stays as it came, and the
    row's validation counts it as an error.
    """
    frame = read_sheet(content, filename)
    sheet = SheetColumns(frame)
    items: list[dict[str, Any]] = []
    for record in frame.to_dict(orient='records'):
        row: dict[str, Any] = {
            str(column): cell_text(value) for column, value in record.items()
        }
        for field in _NUTRIENT_FIELDS:
            value = row.get(field)
            if not value:
                continue
            try:
                row[field] = sheet.number(value, field)
            except ValueError:
                # Left as it came: the row's validation refuses it and the
                # import counts the row as an error.
                pass
        items.append(row)
    return items


async def import_defaults(
    db: AsyncSession,
    org_id: uuid.UUID,
    lang: str,
    items: list[dict[str, Any]],
) -> dict[str, int]:
    """Read a sheet of ingredients back into the organization's overrides.

    The sheet is the organization's own export more often than not: system
    rows and overrides side by side. A row that says what already applies
    (the override if there is one, else the system row) changes nothing —
    writing an override for every system row doubled the dictionary. A row
    that differs updates its override, or founds one over the system row, or
    is a new ingredient when no row carries the name.

    Returns a summary: created / overridden / updated / unchanged / errors.
    """
    summary = {
        'created': 0,
        'overridden': 0,
        'updated': 0,
        'unchanged': 0,
        'errors': 0,
    }
    for item in items:
        try:
            item['lang'] = lang
            for field in _NUTRIENT_FIELDS:
                # A CSV cell left empty is "no value", not the number ''.
                if item.get(field) == '':
                    item[field] = None
            # The import is the form's second door and writes what the form
            # writes, so it validates through the same schema: a blank or an
            # over-long name is a counted row error, not an INSERT the
            # database refuses after the rest of the file is in the session.
            validated = IngredientDefaultCreate.model_validate(item)
            item.update(validated.model_dump(exclude_unset=True))
            normalized = normalize_name(item['name'])
            result = await db.execute(
                select(IngredientNutritionDefault).where(
                    IngredientNutritionDefault.lang == lang,
                    IngredientNutritionDefault.name_normalized == normalized,
                    or_(
                        IngredientNutritionDefault.organization_id == org_id,
                        IngredientNutritionDefault.organization_id.is_(None),
                    ),
                )
            )
            rows = list(result.scalars().all())
            override = next((r for r in rows if r.organization_id == org_id), None)
            system = next((r for r in rows if r.organization_id is None), None)
            # The export flags the system's copy; measured against the system
            # row it is either untouched or an edit the reader made on it. A
            # row without the flag is measured against what applies.
            reference = system if _says_system(item) else (override or system)
            if reference is not None and _same_numbers(reference, item):
                summary['unchanged'] += 1
                continue
            # A row the database still refuses (a number wider than its
            # column, a constraint) rolls back alone: without the savepoint
            # the failed INSERT left the session rolled back, and the commit
            # of the good rows raised 500.
            async with db.begin_nested():
                await upsert_org_default(db, org_id, item)
            if override is not None:
                summary['updated'] += 1
            elif system is not None:
                summary['overridden'] += 1
            else:
                summary['created'] += 1
        except Exception as exc:  # noqa: BLE001 — one bad item must not abort the import
            log.warning('import_defaults: skipped item %s — %s', item, exc)
            summary['errors'] += 1
    return summary


async def export_defaults(
    db: AsyncSession,
    org_id: uuid.UUID,
    lang: str = 'en',
    fmt: str = 'json',
) -> str:
    """Export all defaults visible to *org_id* as JSON or CSV string."""
    items, _ = await list_defaults(db, org_id, lang=lang, limit=10_000)
    fields = [
        'name',
        'lang',
        'calories_kcal',
        'protein_g',
        'fat_g',
        'carbs_g',
        'fiber_g',
        'sugar_g',
        'salt_g',
        'source',
        'is_system',
    ]

    if fmt == 'csv':
        # Names and sources are user text; rows_to_csv defuses a leading '='.
        return rows_to_csv(
            fields, ([getattr(row, f, None) for f in fields] for row in items)
        )

    return json.dumps(
        [{f: _serialise(getattr(row, f, None)) for f in fields} for row in items],
        ensure_ascii=False,
        indent=2,
    )


# ---------------------------------------------------------------------------
# Private helpers
# ---------------------------------------------------------------------------


def _opt_decimal(value: object) -> Decimal | None:
    if value is None:
        return None
    return Decimal(str(value))


def _serialise(value: object) -> object:
    if isinstance(value, Decimal):
        return float(value)
    return value
