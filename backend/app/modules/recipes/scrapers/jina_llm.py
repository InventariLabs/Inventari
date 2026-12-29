"""Recipe scraper: the Jina Reader proxy (``https://r.jina.ai/``) turns a page into
markdown, and an LLM extracts the recipe from it.

Works for any page in any language.
"""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any
from uuid import UUID

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.public_api.llm import (
    LlmContractError,
    LlmProviderRefusalError,
    LlmPurposeUnboundError,
    extract_json,
)

from .._llm_client import call_llm_async
from .._types import UsageContext
from .base import ScrapedRecipe

log = get_logger(__name__)

_JINA_BASE_URL = 'https://r.jina.ai/'
# Allows long navigation before the recipe while bounding untrusted responses.
_JINA_MAX_BYTES = 1024 * 1024

# A site's menus: six or more lines in a row that are a link and nothing else, blank
# lines allowed between them. On a recipe site navigation can fill the whole prompt
# bound before the recipe begins (56,000 characters on one measured page). A recipe
# line usually carries more than a link ("2 [eggs](…)"), and the few that do not come
# in shorter runs.
_BOILERPLATE_RE = re.compile(
    r'(?:^[ \t]*(?:[*+-][ \t]+)?\[[^\]\n]*\]\([^)\n]*\)[ \t]*(?:\n|\Z)(?:[ \t]*\n)*){6,}',
    re.MULTILINE,
)

_RECIPE_EXTRACTION_PROMPT = """\
You are a structured data extractor. Extract the recipe from the following webpage content.

Return a JSON object with exactly these fields:
- "title": recipe name (string) — translate to {target_language} if needed
- "servings": number of servings as a plain integer (e.g. 4), NOT a weight or volume (integer, default 1)
- "prep_time_minutes": total time (prep + cook) in minutes (integer or null)
- "ingredients": array of objects in page order, one per ingredient line, each with
  * "text": the line exactly as written on the page (keep original language)
  * "group": when the page splits its ingredients under headings (e.g. "Dough",
    "Filling"), the heading of this line, translated to {target_language}; otherwise
    null. A heading is never an ingredient line of its own.
- "instructions": cooking instructions formatted in Markdown (string or null) — translate to {target_language} if needed.
  Structure the instructions with:
  * `##` headers for logical sections (e.g. `## Preparation`, `## Cooking`, `## Tips`) where appropriate
  * Numbered lists (`1.`, `2.`, ...) for sequential steps
  * Short paragraphs — never one wall of text
  * When the ingredients have groups, head the steps that belong to a group with a
    `##` header whose text is exactly that group's name
  If the original is already a numbered list, preserve the numbers and add section headers.
- "image_url": absolute URL of the main recipe image if present in the text (string or null)

Webpage content:
{content}

Return ONLY valid JSON. No explanation."""

# The field names :func:`_build_scraped_recipe` reads back.
_RECIPE_EXTRACTION_SCHEMA: dict[str, Any] = {
    'type': 'object',
    'properties': {
        'title': {'type': 'string'},
        'servings': {'type': 'integer'},
        'prep_time_minutes': {'type': ['integer', 'null']},
        'ingredients': {
            'type': 'array',
            'items': {
                'type': 'object',
                'properties': {
                    'text': {'type': 'string'},
                    'group': {'type': ['string', 'null']},
                },
                'required': ['text', 'group'],
            },
        },
        'instructions': {'type': ['string', 'null']},
        'image_url': {'type': ['string', 'null']},
    },
    'required': [
        'title',
        'servings',
        'prep_time_minutes',
        'ingredients',
        'instructions',
        'image_url',
    ],
}


def _fetch_via_jina(url: str, jina_api_key: str | None = None) -> str:
    """Fetch *url* via Jina Reader and return the clean markdown content.

    Raises ``ValueError`` on network errors or empty response.
    """
    jina_url = f'{_JINA_BASE_URL}{url}'
    headers: dict[str, str] = {
        'Accept': 'text/plain',
        'User-Agent': 'Inventari/1.0',
        'X-Return-Format': 'markdown',
        'Accept-Encoding': 'identity',
    }
    if jina_api_key:
        headers['Authorization'] = f'Bearer {jina_api_key}'
    try:
        with httpx.stream(
            'GET',
            jina_url,
            headers=headers,
            timeout=30,
            follow_redirects=False,
        ) as resp:
            resp.raise_for_status()
            if resp.headers.get('content-encoding', 'identity').lower() != 'identity':
                raise ServiceRejectionError('recipe_scrape_encoding_unsupported')
            data = bytearray()
            for chunk in resp.iter_raw(chunk_size=16384):
                data.extend(chunk[: _JINA_MAX_BYTES - len(data)])
                if len(data) >= _JINA_MAX_BYTES:
                    break
            try:
                content = bytes(data).decode(resp.encoding or 'utf-8', errors='replace')
            except LookupError:
                content = bytes(data).decode('utf-8', errors='replace')
    except httpx.HTTPError as exc:
        raise ServiceRejectionError(
            'recipe_scrape_fetch_failed', url=url, error=exc
        ) from exc

    if not content.strip():
        raise ServiceRejectionError('recipe_scrape_empty', url=url)
    return content


async def scrape_with_jina_llm_async(
    db: AsyncSession,
    org_id: UUID,
    url: str,
    *,
    jina_api_key: str | None = None,
    usage_ctx: UsageContext | None = None,
) -> ScrapedRecipe:
    """Fetch a page through the Jina Reader and extract its recipe with the LLM bound
    to ``recipes.text_parse``.

    The fetch runs on a worker thread: the client is synchronous, and calling it here
    would stall every request the worker is serving for up to its 30 s timeout. A
    failed fetch or extraction, or a page with no ingredients, raises
    ``ServiceRejectionError``, which is a ``ValueError``.
    """
    markdown_content = await asyncio.to_thread(_fetch_via_jina, url, jina_api_key)

    markdown_clean = _BOILERPLATE_RE.sub('\n', markdown_content)
    content_trimmed = markdown_clean[:24000]

    from ..ingredient_parser_llm import target_language_name

    prompt = _RECIPE_EXTRACTION_PROMPT.format(
        content=content_trimmed, target_language=target_language_name()
    )
    try:
        raw_content = await call_llm_async(
            db,
            org_id,
            prompt,
            usage_ctx=usage_ctx,
            action_type='recipe_import',
            json_schema=_RECIPE_EXTRACTION_SCHEMA,
        )
        data = extract_json(raw_content)
    except (LlmPurposeUnboundError, LlmProviderRefusalError):
        # A finished answer: an unbound purpose, or a provider refusing the key,
        # budget or model, keeps its own error.
        raise
    except (
        httpx.HTTPError,
        json.JSONDecodeError,
        ValueError,
        KeyError,
        TypeError,
        RuntimeError,
    ) as exc:
        log.warning('LLM recipe extraction failed: %s', exc)
        raise ServiceRejectionError('recipe_extraction_failed') from exc

    if not isinstance(data, dict):
        raise LlmContractError(
            f'LLM returned unexpected type {type(data).__name__}, expected dict'
        )

    return _build_scraped_recipe(data)


def _ingredient_lines(raw: list[object]) -> tuple[list[str], list[str | None]]:
    """The ingredient lines and each one's group heading. A provider that ignores
    the schema answers with bare strings, which have no heading.
    """
    lines: list[str] = []
    sections: list[str | None] = []
    for entry in raw:
        text, group = (
            (entry.get('text'), entry.get('group'))
            if isinstance(entry, dict)
            else (entry, None)
        )
        line = str(text or '').strip()
        if not line:
            continue
        lines.append(line)
        # Cut to what ``recipe_ingredients.section_name`` holds.
        sections.append(str(group or '').strip()[:100].strip() or None)
    return lines, sections


def _build_scraped_recipe(data: dict[str, Any]) -> ScrapedRecipe:
    """Convert the LLM's JSON dict into a :class:`ScrapedRecipe`."""
    raw_ingredients = data.get('ingredients')
    ingredients, sections = _ingredient_lines(
        raw_ingredients if isinstance(raw_ingredients, list) else []
    )

    if not ingredients:
        raise ServiceRejectionError('recipe_scrape_no_ingredients')

    servings = 1
    raw_servings = data.get('servings')
    if raw_servings:
        try:
            parsed = max(1, int(raw_servings))
            # Sanity cap: above 200 the LLM has almost certainly read a weight.
            servings = parsed if parsed <= 200 else 1
        except (ValueError, TypeError):
            pass

    prep_time: int | None = None
    raw_pt = data.get('prep_time_minutes')
    if raw_pt:
        try:
            prep_time = int(raw_pt)
        except (ValueError, TypeError):
            pass

    return ScrapedRecipe(
        title=str(data.get('title') or 'Imported recipe').strip(),
        ingredients=ingredients,
        ingredient_sections=sections,
        instructions=data.get('instructions') or None,
        servings=servings,
        image_url=data.get('image_url') or None,
        prep_time_minutes=prep_time,
        translated=True,  # LLM already translated title + instructions
    )
