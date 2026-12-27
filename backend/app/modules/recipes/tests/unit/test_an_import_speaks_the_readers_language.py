"""An imported recipe is asked for in the reader's language by every prompt, and an
ingredient keeps its allergens whatever language its name is in. The AI answer is
canned: these tests cover what is asked and what is read back, not a model's work.
"""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.i18n import SUPPORTED_LANGUAGES
from app.modules.recipes import (
    _import_url_pipeline,
    _llm_client,
    ingredient_parser_llm,
    ingredient_parser_translation,
    template_matcher,
    unit_conversion_service,
)
from app.modules.recipes.scrapers import jina_llm

pytestmark = pytest.mark.unit

_RECIPE = json.dumps(
    {'title': 'Bolo', 'ingredients': ['250 g farina'], 'instructions': 'Asse.'}
)


def _speak(monkeypatch: pytest.MonkeyPatch, lang: str) -> None:
    monkeypatch.setattr('app.i18n.service.get_current_lang', lambda: lang)


def _answers(monkeypatch: pytest.MonkeyPatch, target: Any, answer: str) -> AsyncMock:
    mock = AsyncMock(return_value=answer)
    monkeypatch.setattr(target, 'call_llm_async', mock)
    return mock


@pytest.mark.parametrize('lang', SUPPORTED_LANGUAGES)
def test_every_supported_language_has_a_name_of_its_own(
    monkeypatch: pytest.MonkeyPatch, lang: str
) -> None:
    _speak(monkeypatch, lang)

    name = ingredient_parser_llm.target_language_name()

    assert (name == 'English') is (lang == 'en')


async def test_all_three_prompts_ask_for_brazilian_portuguese(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _speak(monkeypatch, 'pt')
    monkeypatch.setattr(jina_llm, '_fetch_via_jina', lambda *_: '# Torta')
    page = _answers(monkeypatch, jina_llm, _RECIPE)
    lines = _answers(monkeypatch, ingredient_parser_llm, '[{"name": "farinha"}]')
    metadata = _answers(monkeypatch, _llm_client, _RECIPE)

    await jina_llm.scrape_with_jina_llm_async(MagicMock(), uuid4(), 'https://x.test/r')
    await ingredient_parser_llm.parse_ingredients_llm_async(
        MagicMock(), uuid4(), ['250 g farina']
    )
    await ingredient_parser_translation.translate_recipe_metadata_async(
        MagicMock(), uuid4(), 'Torta', 'Cuocere.'
    )

    for mock in (page, lines, metadata):
        assert 'Brazilian Portuguese' in mock.call_args.args[2]


@pytest.mark.parametrize('door', ['preview', 'direct'])
@pytest.mark.parametrize(
    ('name', 'name_en', 'expected'),
    [
        ('farinha de trigo', 'wheat flour', ['gluten']),
        ('leite de coco', 'coconut milk', []),
        ('mąka pszenna', None, ['gluten']),
        # The two names are read apart, and the answer keeps the list's order.
        ('masło', 'butter with egg', ['eggs', 'milk']),
    ],
)
async def test_an_imported_ingredient_carries_its_allergens(
    monkeypatch: pytest.MonkeyPatch,
    door: str,
    name: str,
    name_en: str | None,
    expected: list[str],
) -> None:
    ingredient: dict[str, object] = {
        'name': name,
        'quantity': 250,
        'metric_quantity': 250,
        'metric_unit': 'g',
    }
    if name_en is not None:
        ingredient['name_en'] = name_en
    monkeypatch.setattr(jina_llm, '_fetch_via_jina', lambda *_: '# Torta')
    _answers(monkeypatch, jina_llm, _RECIPE)
    _answers(
        monkeypatch, ingredient_parser_llm, json.dumps({'ingredients': [ingredient]})
    )
    monkeypatch.setattr(template_matcher, 'match_templates', AsyncMock(return_value=[]))
    monkeypatch.setattr(
        unit_conversion_service, 'list_conversions', AsyncMock(return_value=[])
    )
    monkeypatch.setattr(_import_url_pipeline, '_check_ai_limit', AsyncMock())
    monkeypatch.setattr(_import_url_pipeline, '_find_uom', AsyncMock(return_value=None))
    monkeypatch.setattr(
        'app.core.module_settings.resolve_jina_api_key_async',
        AsyncMock(return_value=None),
    )
    core = MagicMock()
    core.product_templates.list_for_org_with_recipe_usage_async = AsyncMock(
        return_value=[]
    )
    monkeypatch.setattr('app.core.public_api.core_api', core)

    args = ('https://x.test/r', MagicMock(), uuid4(), uuid4())
    if door == 'preview':
        preview = await _import_url_pipeline._preview_import_url(*args)
        allergens = preview['ingredients'][0]['allergens']
    else:
        recipe = await _import_url_pipeline._parse_import_url(*args)
        allergens = recipe.ingredients[0].allergens

    assert allergens == expected
