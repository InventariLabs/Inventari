"""A URL import keeps the page's ingredient groups on the lines it reads."""

from __future__ import annotations

import json
import uuid
from decimal import Decimal
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.modules.recipes._import_url_pipeline import (
    _parse_import_url,
    _preview_import_url,
)
from app.modules.recipes.ingredient_parser_basic import ParsedIngredient
from app.modules.recipes.ingredient_parser_llm import IngredientParseOutcome
from app.modules.recipes.scrapers.jina_llm import _build_scraped_recipe

_PIPELINE = 'app.modules.recipes._import_url_pipeline'


def _row(name: str, original: str | None = None) -> ParsedIngredient:
    return ParsedIngredient(
        name=name,
        group_name=name,
        quantity=Decimal('1'),
        unit_symbol=None,
        original_text=original,
    )


def _page(*lines: object) -> Any:
    return _build_scraped_recipe(
        {'title': 'Pierogi', 'ingredients': list(lines), 'instructions': 'Mix.'}
    )


async def _imported(
    scraped: Any, parsed: list[ParsedIngredient]
) -> list[list[tuple[Any, Any]]]:
    """What both URL doors, the direct import and the preview, make of a page."""
    outcome = IngredientParseOutcome(parsed, used_fallback=False)
    with (
        patch(f'{_PIPELINE}._check_ai_limit', new_callable=AsyncMock),
        patch(
            'app.core.module_settings.resolve_jina_api_key_async',
            new_callable=AsyncMock,
            return_value=None,
        ),
        patch(
            f'{_PIPELINE}._scrape_recipe',
            new_callable=AsyncMock,
            return_value=scraped,
        ),
        patch(f'{_PIPELINE}._find_uom', new_callable=AsyncMock, return_value=None),
        patch(
            f'{_PIPELINE}.core_api.product_templates.'
            'list_for_org_with_recipe_usage_async',
            new_callable=AsyncMock,
            return_value=[],
        ),
        patch(
            'app.modules.recipes.ingredient_parser_llm.parse_ingredients_llm_async',
            new_callable=AsyncMock,
            return_value=parsed,
        ),
        patch(
            'app.modules.recipes.ingredient_parser_llm.'
            'parse_ingredients_llm_with_status_async',
            new_callable=AsyncMock,
            return_value=outcome,
        ),
        patch(
            'app.modules.recipes.template_matcher.match_templates',
            new_callable=AsyncMock,
            return_value=[],
        ),
        patch(
            'app.modules.recipes.unit_conversion_service.list_conversions',
            new_callable=AsyncMock,
            return_value=[],
        ),
        patch(
            'app.modules.recipes.unit_conversion_service.render_conversion_table',
            return_value='',
        ),
    ):
        url = 'https://example.com/r'
        created = await _parse_import_url(url, MagicMock(), uuid.uuid4(), uuid.uuid4())
        preview = await _preview_import_url(
            url, MagicMock(), uuid.uuid4(), uuid.uuid4()
        )
    return [
        [(line.name, line.section_name) for line in created.ingredients],
        [(line['name'], line['section_name']) for line in preview['ingredients']],
    ]


def test_the_pages_groups_stay_beside_their_lines() -> None:
    scraped = _page(
        {'text': '1 egg', 'group': None},
        {'text': '  ', 'group': 'Dough'},
        {'text': 'flour', 'group': ' Dough '},
        'a bare line',
        {'text': 'curd', 'group': 'x' * 150},
    )

    assert scraped.ingredients == ['1 egg', 'flour', 'a bare line', 'curd']
    assert scraped.ingredient_sections == [None, 'Dough', None, 'x' * 100]


@pytest.mark.asyncio
async def test_a_line_each_takes_its_own_group() -> None:
    scraped = _page(
        {'text': '1 egg', 'group': None},
        {'text': 'flour', 'group': 'Dough'},
        {'text': 'curd', 'group': 'Filling'},
    )

    doors = await _imported(scraped, [_row('egg'), _row('flour'), _row('curd')])

    expected = [('egg', None), ('flour', 'Dough'), ('curd', 'Filling')]
    assert doors == [expected, expected]


@pytest.mark.asyncio
async def test_a_split_line_keeps_both_halves_in_its_group() -> None:
    scraped = _page(
        {'text': 'salt and pepper', 'group': 'Dough'},
        {'text': '2 eggs', 'group': 'Filling'},
        {'text': 'curd', 'group': 'Filling'},
    )
    parsed = [
        _row('salt', 'salt and pepper'),
        _row('pepper'),
        _row('egg', '2 eggs'),
        _row('curd', 'curd'),
    ]

    doors = await _imported(scraped, parsed)

    expected = [
        ('salt', 'Dough'),
        ('pepper', 'Dough'),
        ('egg', 'Filling'),
        ('curd', 'Filling'),
    ]
    assert doors == [expected, expected]


@pytest.mark.asyncio
async def test_a_page_without_groups_has_none() -> None:
    scraped = _page(*json.loads('["1 egg", "flour"]'))

    doors = await _imported(scraped, [_row('egg'), _row('flour')])

    assert doors == [[('egg', None), ('flour', None)]] * 2
