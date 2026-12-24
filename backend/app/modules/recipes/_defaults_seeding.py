"""Seeding and deduplication for ingredient nutrition defaults."""

from __future__ import annotations

import json
import uuid
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger

from ._name_matching import normalize_name
from .defaults_service import _opt_decimal
from .models import IngredientNutritionDefault

log = get_logger(__name__)

_DATA_DIR = Path(__file__).parent / 'data'

#: Every file the module ships, keyed by its language: a language gets its defaults by
#: having a ``defaults_<lang>.json``.
_SEED_FILES: dict[str, Path] = {
    path.stem.removeprefix('defaults_'): path
    for path in sorted(_DATA_DIR.glob('defaults_*.json'))
}


async def seed_system_defaults(db: AsyncSession) -> int:
    """Insert the system defaults that are missing, matched by lang and
    name_normalized; safe to repeat.

    Returns the number of inserted rows.
    """
    new_objects: list[IngredientNutritionDefault] = []
    for lang, path in _SEED_FILES.items():
        with path.open(encoding='utf-8') as fh:
            entries: list[dict[str, Any]] = json.load(fh)

        result = await db.execute(
            select(IngredientNutritionDefault.name_normalized).where(
                IngredientNutritionDefault.organization_id.is_(None),
                IngredientNutritionDefault.lang == lang,
            )
        )
        existing_names: set[str] = {row[0] for row in result.all()}

        for entry in entries:
            normalized = normalize_name(entry['name'])
            if normalized in existing_names:
                continue

            new_objects.append(
                IngredientNutritionDefault(
                    id=uuid.uuid4(),
                    organization_id=None,
                    lang=lang,
                    name=entry['name'],
                    name_normalized=normalized,
                    calories_kcal=Decimal(str(entry['calories_kcal'])),
                    protein_g=_opt_decimal(entry.get('protein_g')),
                    fat_g=_opt_decimal(entry.get('fat_g')),
                    carbs_g=_opt_decimal(entry.get('carbs_g')),
                    fiber_g=_opt_decimal(entry.get('fiber_g')),
                    sugar_g=_opt_decimal(entry.get('sugar_g')),
                    salt_g=_opt_decimal(entry.get('salt_g')),
                    source='system',
                    is_system=True,
                )
            )
            existing_names.add(normalized)

    if new_objects:
        db.add_all(new_objects)
    await db.flush()
    log.info('seed_system_defaults: inserted %d rows', len(new_objects))
    return len(new_objects)


async def deduplicate_defaults(db: AsyncSession) -> int:
    """Fix stale ``name_normalized`` values and remove duplicate rows.

    Repairs rows stored with diacritics (``bakłażan`` beside ``baklazan``), and any
    left stale if the transliteration table shifts under a dependency upgrade. Within
    one ``(organization_id, lang, name_normalized)`` the row that already has the
    right key is kept; when all are stale, the first one read is kept and gets it.
    Only the kept row's nutrition values survive.

    Returns the number of deleted rows.
    """
    result = await db.execute(select(IngredientNutritionDefault))
    all_rows = list(result.scalars().all())

    groups: dict[tuple[str, str, str], list[IngredientNutritionDefault]] = defaultdict(
        list
    )
    for row in all_rows:
        correct = normalize_name(row.name)
        key = (str(row.organization_id), row.lang, correct)
        groups[key].append(row)

    deleted = 0
    for (_, _, correct_normalized), rows in groups.items():
        rows.sort(key=lambda r: r.name_normalized != correct_normalized)
        keeper = rows[0]

        if keeper.name_normalized != correct_normalized:
            keeper.name_normalized = correct_normalized

        for dup in rows[1:]:
            await db.delete(dup)
            deleted += 1

    await db.flush()
    if deleted:
        log.info('deduplicate_defaults: removed %d duplicate rows', deleted)
    return deleted
