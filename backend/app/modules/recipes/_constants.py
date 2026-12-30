"""Constants the recipe module writes down once.

There is no quantization step here: a quantity is rounded to the step of its own unit,
which ``core_api.uoms`` answers per unit (``app.services.uom_service.quantity_step``).
"""

from __future__ import annotations

#: The largest servings count an integer column holds.
INTEGER_COLUMN_MAX = 2**31 - 1


def localized(pattern: dict[str, str], lang: str, **kwargs: object) -> str:
    """One of a phrase's translations, filled in; English when the language has none."""
    return pattern.get(lang, pattern['en']).format(**kwargs)
