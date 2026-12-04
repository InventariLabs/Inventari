"""Every ingredient-defaults file the module ships is seeded, one per language.

The files under ``recipes/data`` are the generic nutrition values a recipe
falls back to when an ingredient is not linked to a product. A file that is
shipped and never loaded leaves its language with an empty dictionary while
the release notes call it complete.
"""

import json
from pathlib import Path

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.i18n._types import MAINTAINED_LANGUAGES
from app.modules.recipes import _defaults_seeding
from app.modules.recipes._defaults_seeding import seed_system_defaults
from app.modules.recipes._name_matching import normalize_name
from app.modules.recipes.models import IngredientNutritionDefault

_DATA_DIR = Path(_defaults_seeding.__file__).parent / 'data'


def _shipped() -> dict[str, int]:
    """Each shipped file's language and the number of distinct names it holds."""
    shipped = {}
    for path in sorted(_DATA_DIR.glob('defaults_*.json')):
        entries = json.loads(path.read_text(encoding='utf-8'))
        lang = path.stem.removeprefix('defaults_')
        shipped[lang] = len({normalize_name(entry['name']) for entry in entries})
    return shipped


def test_every_maintained_language_ships_a_defaults_file() -> None:
    assert set(MAINTAINED_LANGUAGES) <= set(_shipped())


@pytest.mark.integration
@pytest.mark.asyncio
async def test_every_shipped_file_is_seeded_whole(
    real_async_db_session: AsyncSession,
) -> None:
    db = real_async_db_session

    await seed_system_defaults(db)
    await db.commit()

    rows = await db.execute(
        select(IngredientNutritionDefault.lang, func.count())
        .where(IngredientNutritionDefault.organization_id.is_(None))
        .group_by(IngredientNutritionDefault.lang)
    )
    seeded = dict(rows.tuples().all())
    assert seeded == _shipped()
