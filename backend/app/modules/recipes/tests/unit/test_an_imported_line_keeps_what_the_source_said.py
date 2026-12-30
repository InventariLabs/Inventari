"""An imported ingredient line keeps what its source said about it: that it can
be left out, how it is cut, and a measure the recipe page can word.
"""

from __future__ import annotations

import json
import uuid
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.modules.recipes._import_url_pipeline import (
    _parse_import_url,
    _preview_import_url,
)
from app.modules.recipes._uom_helpers import original_unit_symbol
from app.modules.recipes.ingredient_parser_basic import parse_ingredients_basic
from app.modules.recipes.ingredient_parser_llm import parse_ingredients_llm_async
from app.modules.recipes.scrapers.base import ScrapedRecipe

_LLM = 'app.modules.recipes.ingredient_parser_llm.call_llm_async'
_PIPELINE = 'app.modules.recipes._import_url_pipeline'


def _row(**values: Any) -> dict[str, Any]:
    return {
        'name': 'parsley, chopped',
        'group_name': 'parsley',
        'quantity': 2,
        'unit_text': 'tbsp',
        'unit_display': 'łyżka',
        'metric_quantity': 8,
        'metric_unit': 'g',
        'original': '2 tbsp parsley, chopped (optional)',
        **values,
    }


def _answer(monkeypatch: pytest.MonkeyPatch, *rows: dict[str, Any]) -> AsyncMock:
    mock = AsyncMock(return_value=json.dumps(list(rows)))
    monkeypatch.setattr(_LLM, mock)
    return mock


def _stub_import(monkeypatch: pytest.MonkeyPatch) -> None:
    """Everything around the ingredient parser."""
    scraped = ScrapedRecipe(
        title='Rice',
        ingredients=['2 tbsp parsley, chopped (optional)'],
        instructions='Cook.',
        servings=4,
        image_url=None,
        prep_time_minutes=None,
        translated=True,
        source_language=None,
    )
    for target, value in (
        (f'{_PIPELINE}._check_ai_limit', None),
        (f'{_PIPELINE}._scrape_recipe', scraped),
        (f'{_PIPELINE}._find_uom', None),
        ('app.core.module_settings.resolve_jina_api_key_async', None),
        ('app.modules.recipes.template_matcher.match_templates', []),
        ('app.modules.recipes.unit_conversion_service.list_conversions', []),
    ):
        monkeypatch.setattr(target, AsyncMock(return_value=value))
    monkeypatch.setattr(
        'app.core.public_api.core_api.product_templates.'
        'list_for_org_with_recipe_usage_async',
        AsyncMock(return_value=[]),
    )


@pytest.mark.parametrize('optional', [True, False])
async def test_both_url_paths_keep_the_optional_mark(
    monkeypatch: pytest.MonkeyPatch, optional: bool
) -> None:
    _stub_import(monkeypatch)
    _answer(monkeypatch, _row(is_optional=optional))
    args = ('https://example.com/r', MagicMock(), uuid.uuid4(), uuid.uuid4())

    saved = await _parse_import_url(*args)
    preview = await _preview_import_url(*args)

    assert saved.ingredients[0].is_optional is optional
    assert preview['ingredients'][0]['is_optional'] is optional


async def test_the_parser_is_asked_for_the_mark_and_the_cut_size(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm = _answer(monkeypatch, _row())

    await parse_ingredients_llm_async(AsyncMock(), uuid.uuid4(), ['2 tbsp parsley'])

    prompt = llm.await_args_list[0].args[2]
    schema = llm.await_args_list[0].kwargs['json_schema']
    fields = schema['properties']['ingredients']['items']['properties']
    # A field the schema reads and the prompt never lists is one a model leaves out.
    assert [name for name in fields if f'- "{name}":' not in prompt] == []
    assert 'is_optional' in fields
    assert 'Keep every cut size or thickness' in prompt


@pytest.mark.parametrize(
    ('line', 'optional'),
    [
        ('2 tbsp parsley, chopped (optional)', True),
        ('1 cup peas, optional', True),
        ('2 łyżki natki - opcjonalnie', True),
        ('Petersilie (optional)', True),
        ('persil (facultatif)', True),
        ('perejil, opcional', True),
        ('200 g flour', False),
        ('1 onion, optionally fried', False),
    ],
)
def test_the_basic_parser_reads_the_optional_mark(line: str, optional: bool) -> None:
    [parsed] = parse_ingredients_basic([line])
    assert parsed.is_optional is optional


@pytest.mark.parametrize(
    ('source', 'translated', 'stored'),
    [
        ('tbsp', 'łyżka', 'tbsp'),
        ('EL', 'łyżka', 'EL'),
        ('cucchiai', 'łyżka', 'tbsp'),
        ('stalks', 'łodyga', 'stalks'),
    ],
)
async def test_a_source_word_without_a_unit_gives_way_to_the_translated_one(
    monkeypatch: pytest.MonkeyPatch, source: str, translated: str, stored: str
) -> None:
    _answer(monkeypatch, _row(unit_text=source, unit_display=translated))

    [parsed] = await parse_ingredients_llm_async(AsyncMock(), uuid.uuid4(), ['x'])

    assert parsed.original_unit_text == stored


@pytest.mark.parametrize(
    ('word', 'symbol'),
    [
        ('tbsp.', 'tbsp'),
        ('Cloves', 'clove'),
        ('EL', 'tbsp'),
        ('TL', 'tsp'),
        ('cuillères à soupe', 'tbsp'),
        ('tazas', 'cup'),
        ('dentes', 'clove'),
        ('stalks', 'stalks'),
        (None, None),
    ],
)
def test_a_source_word_names_its_unit(word: str | None, symbol: str | None) -> None:
    assert original_unit_symbol(word) == symbol
