"""LLM batch parser for ingredient lines, bound to the ``recipes.text_parse`` purpose."""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from decimal import Decimal, InvalidOperation
from typing import Any
from uuid import UUID

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import LimitReachedError
from app.core.logging import get_logger
from app.core.public_api.llm import (
    LlmContractError,
    extract_json,
    extract_json_object,
)
from app.i18n import Language

from ._llm_client import call_llm_async
from ._types import UsageContext
from ._uom_helpers import names_known_unit, original_unit_symbol
from .ingredient_parser_basic import (
    _VALID_UNITS,
    ParsedIngredient,
    parse_ingredients_basic,
)

log = get_logger(__name__)

# What the prompts call each interface language; one entry per supported language.
_LANG_NAMES: dict[Language, str] = {
    'en': 'English',
    'pl': 'Polish',
    'de': 'German',
    'fr': 'French',
    'es': 'Spanish',
    'pt': 'Brazilian Portuguese',
    'ru': 'Russian',
}


def target_language_name() -> str:
    """The reader's language as a prompt names it."""
    from app.i18n.service import get_current_lang

    return _LANG_NAMES[get_current_lang()]


_FALLBACK_CONVERSION_TABLE = """\
    1 cup:
      Flour (wheat) ≈ 125 g
      Sugar (granulated) ≈ 200 g
      Breadcrumbs ≈ 110 g
      Oats (rolled) ≈ 90 g
      Rice (raw) ≈ 185 g
      Water / Milk / Broth ≈ 250 ml
      Oil (cooking) ≈ 220 ml
    1 tablespoon:
      Flour / dry powder ≈ 10 g
      Sugar ≈ 13 g
      Liquid ≈ 15 ml
      Oil ≈ 14 ml
      Honey ≈ 21 g
      Butter ≈ 14 g
    1 teaspoon:
      Sugar ≈ 4 g
      Salt ≈ 6 g
      Dry spice ≈ 3 g
      Liquid ≈ 5 ml
    1 clove (garlic) ≈ 3 g
    1 pinch ≈ 1 g"""

_INGREDIENT_PROMPT = """\
Parse the following recipe ingredient lines into a JSON array.
Output language: {target_language}. Translate ingredient names from any source language into {target_language}.

For each ingredient line return an object with these fields:

- "name": descriptive display name in {target_language}, nominative form.
  Include useful qualifiers such as preparation style, fat content, or variety
  (e.g. "sweet ground paprika", "heavy cream 30%", "extra-virgin olive oil").
  Keep every cut size or thickness the line gives, with its unit
  (e.g. "red pepper, diced into 1.5 cm squares", "sausage, sliced 0.5 cm thick").
  Do NOT include the ingredient's quantity or its unit here.

- "name_en": "name" in plain English. Keep every word that says what the food is
  made of (e.g. "coconut milk", "peanut butter", "wheat flour").

- "group_name": short canonical product name for inventory matching, 1-3 words,
  lowercase, nominative form in {target_language}.
  Keep it generic enough to match stock items
  (e.g. "beef", "onion", "bell pepper", "oil", "salt", "cream", "garlic"):
  drop brand, cut, grade, fat content and preparation, and write "oil" for
  "vegetable oil". But keep the word without which it would be a different food
  that cannot stand in for this one: "shirataki noodles" and "dashi stock",
  never just "noodles" or "stock".

- "quantity": the ORIGINAL numeric value from the recipe text, unchanged.
  Examples: "1 cup flour" → 1, "2 tbsp sugar" → 2, "200g butter" → 200.
  Default to 1 if no quantity is given.

- "unit_text": the ORIGINAL unit name from the recipe text, as-is, in the source
  language. Examples: "cup", "tablespoon", "teaspoon", "pinch", "g", "ml",
  "pcs", "pack". If no unit is given write null.

- "unit_display": the unit from "unit_text" translated into {target_language},
  using common short culinary forms (e.g. "tsp", "tbsp", "pinch", "cup",
  "clove", "pc", "slice", "pack"). If "unit_text" is null, return null.
  If the unit is already a standard metric/inventory unit (g, kg, ml, l,
  pcs, pack), return it unchanged.

- "metric_quantity": numeric decimal — the quantity converted to metric units
  for inventory stock matching. Use the CONVERSION TABLE below for known
  ingredient+unit combinations. For unlisted ingredients, estimate a
  reasonable metric equivalent.
  If the original unit is ALREADY metric (g, kg, ml, l) or countable (pcs, pack),
  set metric_quantity to the SAME value as quantity (no conversion needed).

CONVERSION TABLE (ingredient — 1 unit ≈ metric):
{conversion_table}

- "metric_unit": REQUIRED — one of [g, kg, ml, l, pcs, pack].
  Use "g" for solids/powders, "ml" for liquids, "pcs" for countable items.
  NEVER return null.

- "is_optional": true when the line says the ingredient can be left out
  ("optional", "if you like", in any language), otherwise false.

- "original": the exact original line text, unchanged.

SPLITTING RULE: If a single line contains multiple distinct ingredients separated
by ";" or "," (e.g. "marinade: 2 tbsp oil; 1 tsp salt; 2 cloves garlic"), output
each as a SEPARATE entry. Drop any group prefix ("marinade:", "sauce:", etc.).

ALTERNATIVE RULE: If a line describes alternatives with "or" / "lub" / "oder" / "ou"
(e.g. "1 red pepper OR ⅓ each of red, yellow and green pepper"), output ONLY ONE
entry for the first / most straightforward option. A choice between alternatives
does not make the ingredient optional.

Ingredient lines:
{lines}

Return ONLY a valid JSON array. No explanation, no markdown fences."""

# The field names :func:`_parse_ingredients_payload` reads back. Kept flat (no
# ``anyOf`` / ``additionalProperties``) so Google's OpenAPI subset accepts it.
_INGREDIENT_SCHEMA: dict[str, Any] = {
    'type': 'object',
    'properties': {
        'ingredients': {
            'type': 'array',
            'items': {
                'type': 'object',
                'properties': {
                    'name': {'type': 'string'},
                    'name_en': {'type': ['string', 'null']},
                    'group_name': {'type': ['string', 'null']},
                    'quantity': {'type': 'number'},
                    'unit_text': {'type': ['string', 'null']},
                    'unit_display': {'type': ['string', 'null']},
                    'metric_quantity': {'type': 'number'},
                    'metric_unit': {'type': 'string'},
                    'is_optional': {'type': 'boolean'},
                    'original': {'type': 'string'},
                },
            },
        },
    },
    'required': ['ingredients'],
}

_NAMES_PROMPT = """\
Translate each numbered recipe ingredient below from any source language.

Return a JSON object {{"names": [...]}} with one entry per line:
- "index": the number of the line.
- "name": the whole text in {target_language}. Keep measure words such as "cup".
- "name_en": the same in plain English. Keep every word that says what the food is
  made of (e.g. "coconut milk", "peanut butter", "wheat flour").

Ingredients:
{names}

Return ONLY valid JSON. No explanation."""

_NAMES_SCHEMA: dict[str, Any] = {
    'type': 'object',
    'properties': {
        'names': {
            'type': 'array',
            'items': {
                'type': 'object',
                'properties': {
                    'index': {'type': 'integer'},
                    'name': {'type': 'string'},
                    'name_en': {'type': 'string'},
                },
                'required': ['index', 'name', 'name_en'],
            },
        },
    },
    'required': ['names'],
}


def _parse_ingredients_payload(parsed: Any) -> list[ParsedIngredient]:
    """Convert the LLM's JSON payload into ParsedIngredient rows."""
    if isinstance(parsed, dict):
        for key in ('ingredients', 'items', 'data'):
            if isinstance(parsed.get(key), list):
                parsed = parsed[key]
                break
        else:
            for v in parsed.values():
                if isinstance(v, list):
                    parsed = v
                    break

    if not isinstance(parsed, list):
        raise LlmContractError(f'Expected JSON array, got {type(parsed).__name__}')

    result: list[ParsedIngredient] = []
    for item in parsed:
        if not isinstance(item, dict):
            continue
        metric_unit = item.get('metric_unit') or item.get('unit')
        unit_symbol = (
            metric_unit
            if isinstance(metric_unit, str) and metric_unit in _VALID_UNITS
            else None
        )
        try:
            metric_qty = Decimal(
                str(item.get('metric_quantity') or item.get('quantity') or 1)
            )
        except InvalidOperation:
            metric_qty = Decimal('1')
        try:
            orig_qty = Decimal(str(item.get('quantity') or 1))
        except InvalidOperation:
            orig_qty = Decimal('1')
        raw_unit_text = item.get('unit_text')
        orig_unit_text = str(raw_unit_text).strip() if raw_unit_text else None
        raw_unit_display = item.get('unit_display')
        unit_display = str(raw_unit_display).strip() if raw_unit_display else None
        if orig_qty == metric_qty and (
            orig_unit_text is None or orig_unit_text in _VALID_UNITS
        ):
            orig_qty_final = None
            orig_unit_text = None
            unit_display = None
        else:
            orig_qty_final = orig_qty
            # A source word the recipe page cannot name ("cucchiai") gives way to
            # the unit the model read it as, so the page can still word the amount.
            if not names_known_unit(orig_unit_text) and names_known_unit(unit_display):
                orig_unit_text = original_unit_symbol(unit_display)

        name = str(item.get('name') or item.get('original') or '').strip()
        if not name:
            continue
        raw_name_en = item.get('name_en')
        name_en = str(raw_name_en).strip() if raw_name_en else None
        raw_group = item.get('group_name')
        group_name = str(raw_group).strip().lower() if raw_group else None
        original_text = str(item.get('original', '')).strip() or None
        result.append(
            ParsedIngredient(
                name=name,
                quantity=metric_qty,
                unit_symbol=unit_symbol,
                group_name=group_name,
                original_text=original_text,
                original_quantity=orig_qty_final,
                original_unit_text=orig_unit_text,
                unit_display=unit_display,
                name_en=name_en,
                is_optional=item.get('is_optional') is True,
            )
        )

    return result


@dataclass
class IngredientParseOutcome:
    """The parsed ingredients, and whether the basic parser had to stand in."""

    items: list[ParsedIngredient] = field(default_factory=list)
    used_fallback: bool = False
    fallback_reason: str | None = None


def _with_translated_names(
    items: list[ParsedIngredient], rows: object
) -> list[ParsedIngredient]:
    """*items* renamed from the model's *rows*.

    A row counts only with both names: a translated name without its English one could
    lose an allergen the original name gives.
    """
    translated = list(items)
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        index, name, name_en = (row.get(key) for key in ('index', 'name', 'name_en'))
        if type(index) is not int or not 0 <= index < len(items):
            continue
        if not isinstance(name, str) or not isinstance(name_en, str):
            continue
        if name.strip() and name_en.strip():
            translated[index] = replace(
                items[index], name=name.strip(), name_en=name_en.strip()
            )
    return translated


async def _translate_names_async(
    db: AsyncSession,
    org_id: UUID,
    items: list[ParsedIngredient],
    usage_ctx: UsageContext | None,
) -> list[ParsedIngredient]:
    """The basic parser's rows with their names translated, or unchanged when that
    fails too: a degraded import is better than none.
    """
    prompt = _NAMES_PROMPT.format(
        target_language=target_language_name(),
        names='\n'.join(f'{index}: {item.name}' for index, item in enumerate(items)),
    )
    try:
        raw_content = await call_llm_async(
            db,
            org_id,
            prompt,
            usage_ctx=usage_ctx,
            action_type='recipe_import',
            json_schema=_NAMES_SCHEMA,
        )
        rows = extract_json_object(raw_content).get('names')
    except (
        httpx.HTTPError,
        ValueError,
        KeyError,
        TypeError,
        RuntimeError,
        LimitReachedError,
    ) as exc:
        log.warning('Ingredient names stay untranslated: %s', exc)
        return items
    return _with_translated_names(items, rows)


async def parse_ingredients_llm_with_status_async(
    db: AsyncSession,
    org_id: UUID,
    lines: list[str],
    usage_ctx: UsageContext | None = None,
    conversion_table: str | None = None,
) -> IngredientParseOutcome:
    """Parse ingredient lines, saying whether the basic regex parser stood in.

    The fallback covers any failure (no AI connection, provider error, malformed
    JSON). Its rows have no original units, and translated names only when the model
    answered, so callers warn the user that the preview is degraded.
    *conversion_table* replaces the built-in English one.
    """
    if not lines:
        return IngredientParseOutcome()

    target_language = target_language_name()
    log.info('Ingredient parsing → target_language=%s', target_language)
    ct = conversion_table or _FALLBACK_CONVERSION_TABLE
    prompt = _INGREDIENT_PROMPT.format(
        lines='\n'.join(lines),
        target_language=target_language,
        conversion_table=ct,
    )
    try:
        raw_content = await call_llm_async(
            db,
            org_id,
            prompt,
            usage_ctx=usage_ctx,
            action_type='recipe_import',
            json_schema=_INGREDIENT_SCHEMA,
        )
    except (httpx.HTTPError, ValueError, KeyError, TypeError, RuntimeError) as exc:
        log.warning('LLM ingredient parsing failed, falling back to basic: %s', exc)
        return IngredientParseOutcome(
            items=parse_ingredients_basic(lines),
            used_fallback=True,
            fallback_reason=str(exc),
        )

    try:
        result = _parse_ingredients_payload(extract_json(raw_content))
        reason = 'empty_result'
    except (ValueError, KeyError, TypeError, InvalidOperation) as exc:
        result = []
        reason = str(exc)
    if result:
        return IngredientParseOutcome(items=result)

    log.warning('LLM ingredient answer unusable, falling back to basic: %s', reason)
    # The model does answer, so it gets a different and much smaller question, even
    # after an empty answer: without English names a foreign recipe loses its allergens.
    return IngredientParseOutcome(
        items=await _translate_names_async(
            db, org_id, parse_ingredients_basic(lines), usage_ctx
        ),
        used_fallback=True,
        fallback_reason=reason,
    )


async def parse_ingredients_llm_async(
    db: AsyncSession,
    org_id: UUID,
    lines: list[str],
    usage_ctx: UsageContext | None = None,
    conversion_table: str | None = None,
) -> list[ParsedIngredient]:
    """:func:`parse_ingredients_llm_with_status_async` without the fallback
    diagnostics.
    """
    outcome = await parse_ingredients_llm_with_status_async(
        db,
        org_id,
        lines,
        usage_ctx=usage_ctx,
        conversion_table=conversion_table,
    )
    return outcome.items
