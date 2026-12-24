"""The contract probe for ``recipes.text_parse``.

The connection test sends the recipe import's own prompt, schema and sampling and
reads the answer with the import's parser. A model that fails here is one whose import
would quietly drop to the basic parser, without translation or original units.
"""

from __future__ import annotations

from app.core.public_api.llm import AiContractProbe, LlmRequest, extract_json

from ._llm_client import build_text_request
from .ingredient_parser_basic import ParsedIngredient
from .ingredient_parser_llm import (
    _FALLBACK_CONVERSION_TABLE,
    _INGREDIENT_PROMPT,
    _INGREDIENT_SCHEMA,
    _parse_ingredients_payload,
)

# The shapes the parser meets most: a metric weight, a bare count and a volume to
# convert.
_LINES = [
    '200 g wheat flour',
    '2 eggs',
    '1 cup milk',
]


def build_probe_request() -> LlmRequest:
    prompt = _INGREDIENT_PROMPT.format(
        lines='\n'.join(_LINES),
        target_language='English',
        conversion_table=_FALLBACK_CONVERSION_TABLE,
    )
    return build_text_request(prompt, json_schema=_INGREDIENT_SCHEMA)


def validate(content: str) -> list[ParsedIngredient]:
    """The import's reading of the answer.

    An answer with no ingredient in it fails here, because the import would replace it
    with the basic parser's. The connection test catches the ``ValueError``, asks once
    more, and reports the verdict with the model's answer beside it.
    """
    items = _parse_ingredients_payload(extract_json(content))
    if not items:
        raise ValueError('NO_INGREDIENTS')
    return items


probe = AiContractProbe(build_request=build_probe_request, validate=validate)
