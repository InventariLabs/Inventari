"""Outside English, one word never means both a making and a lot of goods.

The refusals about a making use the word of ``docs/MODULE_NAMES.md``; only those
about the lots an ingredient is taken from use the warehouse's word.
"""

from __future__ import annotations

import re

import pytest

from app.i18n import ERRORS, Language

pytestmark = pytest.mark.unit

_LOT: dict[Language, str] = {
    'pl': r'\bparti(a|e|ę|i|ą|om|ami|ach)\b',
    'de': r'charge',
    'fr': r'\blots?\b',
    'es': r'\blotes?\b',
    'pt': r'\blotes?\b',
}

#: Refusals about a lot of an ingredient the reader chose.
_ABOUT_INGREDIENT_LOTS = {
    'production_batch_of_another_product',
    'production_batch_choice_mismatch',
    'production_batch_short',
}


@pytest.mark.parametrize('language', _LOT)
def test_a_making_is_not_called_a_lot(language: Language) -> None:
    production = {
        key: text
        for key, text in ERRORS[language].items()
        if key.startswith(('production_', 'bridge_', 'recipe_'))
        or key
        in ('product_merge_run_has_both', 'storage_delete_blocked_by_production_orders')
    }
    called_a_lot = {
        key for key, text in production.items() if re.search(_LOT[language], text, re.I)
    }

    assert called_a_lot == _ABOUT_INGREDIENT_LOTS
