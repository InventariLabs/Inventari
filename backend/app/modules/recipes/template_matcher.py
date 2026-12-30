"""LLM matching of recipe ingredients to products, one call per batch of names."""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, NamedTuple
from uuid import UUID

from app.core.llm.errors import LlmContractError, LlmPurposeUnboundError
from app.core.logging import get_logger
from app.core.public_api import core_api
from app.core.public_api.llm import extract_json

from ._ingredient_matching import match_templates as match_by_rules
from ._llm_client import call_llm_async
from ._name_matching import match_key
from ._types import UsageContext

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.core.contracts import ProductTemplateCandidateDTO

log = get_logger(__name__)

_MAX_TEMPLATES = 200

_MATCH_PROMPT = """\
You are a product matching assistant for a home inventory system.

Match each recipe ingredient to the most appropriate product from the inventory list.
Return a JSON object with a single "matches" key whose value is an array. Each array
entry is an object with two fields:
- "index": the 0-based integer index of the ingredient (from the list above)
- "template_id": the product ID (UUID string), or null if no suitable match exists

MATCHING RULES:
- The product must BE the ingredient or a narrower kind of it. Declension, number,
  brand, packaging, cut, grade, fat content and preparation don't matter.
- A shared noun is not enough: the same word made from something else is another food.
  A product a cook would have to substitute is no match.
- The word in square brackets is only the family the ingredient belongs to. The full
  name before it decides.
- "onion" matches "White Onion 1kg" ✓
- "beef" matches "Minced Beef Class I 500g" ✓  
- "pickled cucumber" matches "Pickled Cucumbers Krakus 900g" ✓
- "chopped onion [onion]" matches "White Onion 1kg" ✓
- "vegetable oil [oil]" matches "Rapeseed Oil" ✓ (a kind of vegetable oil)
- "shirataki noodles (konjac) [noodles]" ≠ "Rice Noodles" (made from something else) ✗
- "dashi stock [stock]" ≠ "Chicken Stock" ✗
- "red pepper" (fresh pepper) ≠ "Ground Sweet Paprika Kamis 20g" (spice) ✗
- "sweet paprika" (spice) matches "Ground Sweet Paprika Kamis 20g" ✓
- If the ingredient is a generic commodity (water, salt, oil) and multiple products match,
  pick the one that is most general or first in the list.
- If NO product fits, set "template_id" to null for that entry.

Recipe ingredients (index: full name [family]):
{ingredients_list}

Available inventory products (ID: name):
{products_list}

Return ONLY valid JSON, e.g.: {{"matches": [{{"index": 0, "template_id": "uuid-here"}}, {{"index": 1, "template_id": null}}]}}
No explanation."""

# A list of entries, not an object keyed by index: ``additionalProperties`` and
# ``patternProperties`` are outside Google's OpenAPI subset.
_MATCH_SCHEMA: dict[str, Any] = {
    'type': 'object',
    'properties': {
        'matches': {
            'type': 'array',
            'items': {
                'type': 'object',
                'properties': {
                    'index': {'type': 'integer'},
                    'template_id': {'type': ['string', 'null']},
                },
                'required': ['index', 'template_id'],
            },
        },
    },
    'required': ['matches'],
}


async def match_identical_names_async(
    db: AsyncSession, org_id: UUID, names: list[str]
) -> dict[str, ProductTemplateCandidateDTO]:
    """The products whose name *is* the ingredient's name, keyed by that name.

    Needs no AI connection. Compared after folding case, diacritics and word order
    (:func:`match_key`). A name two visible products share is ambiguous and stays
    unmatched: the reader picks.
    """
    wanted = [name for name in names if name and name.strip()]
    if not wanted:
        return {}
    candidates = await core_api.product_templates.search_fuzzy_many_async(
        db, org_id, wanted
    )
    found: dict[str, ProductTemplateCandidateDTO] = {}
    for name in wanted:
        key = match_key(name)
        same = {
            candidate.id: candidate
            for candidate in candidates.get(name.strip().lower(), [])
            if match_key(candidate.name) == key
        }
        if len(same) == 1:
            found[name] = next(iter(same.values()))
    return found


class IngredientWords(NamedTuple):
    """What a recipe line calls its goods."""

    name: str
    #: The generic word the parser filed it under: "noodles" for shirataki noodles.
    group_name: str | None = None

    def for_prompt(self) -> str:
        if not self.group_name or self.group_name == self.name:
            return self.name
        return f'{self.name} [{self.group_name}]'


@dataclass
class TemplateMatchResult:
    ingredient_index: int
    template_id: UUID | None
    #: The model answered that no product fits, yet the group name alone would name
    #: one ("noodles" and "Rice noodles"). Stored, it would bring that product back
    #: as stock for the line.
    group_misleads: bool = False


async def match_templates(
    db: AsyncSession,
    org_id: UUID,
    ingredients: list[IngredientWords],
    usage_ctx: UsageContext | None = None,
) -> list[TemplateMatchResult]:
    """Match *ingredients* to ProductTemplate IDs using a single LLM call.

    Returns one result per ingredient, in the same order. An LLM failure leaves every
    ``template_id`` None, and the import falls back to fuzzy name matching. The
    exception is :class:`LlmPurposeUnboundError`, which is raised.
    """
    null_result = [TemplateMatchResult(i, None) for i in range(len(ingredients))]

    if not ingredients:
        return null_result

    templates = await core_api.product_templates.list_for_org_with_recipe_usage_async(
        db, org_id, limit=_MAX_TEMPLATES
    )
    if not templates:
        log.info('template_matcher: no templates found for org %s — skipping', org_id)
        return null_result

    template_pairs: list[tuple[UUID, str]] = [(t.id, t.name) for t in templates]
    ingredients_list = '\n'.join(
        f'{i}: {words.for_prompt()}' for i, words in enumerate(ingredients)
    )
    products_list = '\n'.join(f'{tid}: {tname}' for tid, tname in template_pairs)

    prompt = _MATCH_PROMPT.format(
        ingredients_list=ingredients_list,
        products_list=products_list,
    )

    try:
        raw = await call_llm_async(
            db,
            org_id,
            prompt,
            usage_ctx=usage_ctx,
            action_type='recipe_import',
            json_schema=_MATCH_SCHEMA,
        )
        data: Any = extract_json(raw)

        entries: list[Any] = []
        if isinstance(data, dict):
            matches = data.get('matches')
            if isinstance(matches, list):
                entries = matches
        elif isinstance(data, list):
            # Prompt-only clients may drop the wrapper and answer with a bare list.
            entries = data
        else:
            raise LlmContractError(f'Expected JSON object, got {type(data).__name__}')

        valid_ids: set[str] = {str(tid) for tid, _ in template_pairs}

        by_index: dict[int, UUID | None] = {}
        refused: set[int] = set()
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            raw_index = entry.get('index')
            if type(raw_index) is not int or not 0 <= raw_index < len(ingredients):
                continue
            raw_val = entry.get('template_id')
            tid: UUID | None = None
            if raw_val and isinstance(raw_val, str):
                raw_val = raw_val.strip()
                if raw_val in valid_ids:
                    try:
                        tid = uuid.UUID(raw_val)
                    except ValueError:
                        log.warning(
                            'template_matcher: invalid UUID from LLM: %r', raw_val
                        )
            by_index[raw_index] = tid
            # Only a stated null is a verdict; an unknown id or a missing key is not.
            if 'template_id' in entry and raw_val is None:
                refused.add(raw_index)

        results = [
            TemplateMatchResult(
                ingredient_index=i,
                template_id=by_index.get(i),
                group_misleads=i in refused
                and bool(match_by_rules(words.group_name or '', templates)),
            )
            for i, words in enumerate(ingredients)
        ]

        matched = sum(1 for r in results if r.template_id is not None)
        log.info(
            'template_matcher: matched %d/%d ingredients for org %s',
            matched,
            len(ingredients),
            org_id,
        )
        return results

    except LlmPurposeUnboundError:
        # A configuration gap must not read as "the model found no product": the
        # exception mapper turns it into a 503 that says to set a connection up.
        raise
    except (
        json.JSONDecodeError,
        ValueError,
        KeyError,
        TypeError,
        AttributeError,
        RuntimeError,
    ) as exc:
        log.warning(
            'template_matcher: LLM matching failed, falling back to ILIKE: %s', exc
        )
        return null_result
