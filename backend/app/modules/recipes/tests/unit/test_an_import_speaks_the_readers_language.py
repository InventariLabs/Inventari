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

from app.core.exceptions import LimitReachedError, ServiceRejectionError
from app.core.public_api.llm import LlmPurposeUnboundError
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


_LINES = ['250 g farina', '2 cucchiai latte', '1 uovo']
_NAMES = [
    {'index': 0, 'name': 'farinha', 'name_en': 'flour'},
    {'index': 1, 'name': 'colheres de leite', 'name_en': 'tablespoons of milk'},
    {'index': 2, 'name': 'ovo', 'name_en': 'egg'},
]


async def _parse(
    monkeypatch: pytest.MonkeyPatch, *answers: str | Exception
) -> tuple[ingredient_parser_llm.IngredientParseOutcome, AsyncMock]:
    _speak(monkeypatch, 'pt')
    mock = AsyncMock(side_effect=answers)
    monkeypatch.setattr(ingredient_parser_llm, 'call_llm_async', mock)
    outcome = await ingredient_parser_llm.parse_ingredients_llm_with_status_async(
        MagicMock(), uuid4(), _LINES
    )
    return outcome, mock


def _limit_reached() -> LimitReachedError:
    return LimitReachedError(ServiceRejectionError('recipe_scrape_failed'))


@pytest.mark.parametrize('unusable', ['not json', '', '"text"', '{"ingredients": []}'])
async def test_names_are_translated_when_the_ingredient_answer_is_unusable(
    monkeypatch: pytest.MonkeyPatch, unusable: str
) -> None:
    outcome, mock = await _parse(monkeypatch, unusable, json.dumps({'names': _NAMES}))

    assert mock.await_count == 2
    assert 'Brazilian Portuguese' in mock.call_args.args[2]
    assert '1: cucchiai latte' in mock.call_args.args[2]
    assert outcome.used_fallback is True
    assert [
        (i.name, int(i.quantity), _import_url_pipeline._allergens_of(i))
        for i in outcome.items
    ] == [
        ('farinha', 250, ['gluten']),
        ('colheres de leite', 2, ['milk']),
        ('ovo', 1, ['eggs']),
    ]


@pytest.mark.parametrize(
    'second',
    [
        'not json',
        '[]',
        '{"names": null}',
        RuntimeError('provider down'),
        _limit_reached(),
    ],
)
async def test_the_original_names_stay_when_translating_them_fails_too(
    monkeypatch: pytest.MonkeyPatch, second: str | Exception
) -> None:
    outcome, _ = await _parse(monkeypatch, 'not json', second)

    assert outcome.used_fallback is True
    assert [i.name for i in outcome.items] == ['farina', 'cucchiai latte', 'uovo']


@pytest.mark.parametrize(
    'row',
    [
        'ovo',
        {'index': 2, 'name': 'ovo'},
        {'index': 2, 'name': ' ', 'name_en': 'egg'},
        {'index': 3, 'name': 'ovo', 'name_en': 'egg'},
        {'index': -1, 'name': 'ovo', 'name_en': 'egg'},
        {'index': True, 'name': 'ovo', 'name_en': 'egg'},
    ],
)
async def test_a_row_without_a_full_translation_keeps_its_original_name(
    monkeypatch: pytest.MonkeyPatch, row: object
) -> None:
    outcome, _ = await _parse(
        monkeypatch, 'not json', json.dumps({'names': [_NAMES[0], row]})
    )

    assert [i.name for i in outcome.items] == ['farinha', 'cucchiai latte', 'uovo']


@pytest.mark.parametrize(
    'failure',
    [
        RuntimeError('provider down'),
        LlmPurposeUnboundError('recipes.text_parse'),
        ServiceRejectionError('recipe_scrape_failed'),
    ],
)
async def test_a_model_that_did_not_answer_is_not_asked_again(
    monkeypatch: pytest.MonkeyPatch, failure: Exception
) -> None:
    outcome, mock = await _parse(monkeypatch, failure)

    assert mock.await_count == 1
    assert outcome.used_fallback is True
    assert [i.name for i in outcome.items] == ['farina', 'cucchiai latte', 'uovo']


async def test_a_spent_budget_still_refuses_the_ingredient_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with pytest.raises(LimitReachedError):
        await _parse(monkeypatch, _limit_reached())
