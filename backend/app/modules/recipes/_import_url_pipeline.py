"""URL import of a recipe: scrape, translate, parse ingredients, match products.

``_parse_import_url`` returns the recipe to save, ``_preview_import_url`` the review
data. The two must share the same scraping, translation and parsing stages, so a
change to one of those belongs in both.
"""

import re
from dataclasses import replace
from typing import TYPE_CHECKING
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import LimitReachedError, ServiceRejectionError
from app.core.logging import get_logger
from app.core.public_api import core_api
from app.core.public_api.llm import LlmProviderRefusalError, LlmPurposeUnboundError

from ._allergens import ALLERGEN_KEYS, infer_allergens
from ._types import PreviewData, UsageContext

if TYPE_CHECKING:
    from app.core.contracts import UomDTO

    from .ingredient_parser_basic import ParsedIngredient
    from .schemas import RecipeCreate
    from .scrapers.base import ScrapedRecipe
    from .template_matcher import TemplateMatchResult

log = get_logger(__name__)


async def _find_uom(
    db: AsyncSession, org_id: UUID, symbol: str | None
) -> UomDTO | None:
    if not symbol:
        return None
    return await core_api.uoms.get_by_symbol_async(db, symbol, org_id)


def _allergens_of(parsed: ParsedIngredient) -> list[str]:
    """Allergens from the displayed name and from its English one: the keywords are
    Polish and English, so a name in another language alone matches none.
    """
    found = {*infer_allergens(parsed.name), *infer_allergens(parsed.name_en or '')}
    return [key for key in ALLERGEN_KEYS if key in found]


def _with_sections(
    parsed: list[ParsedIngredient], scraped: ScrapedRecipe
) -> list[ParsedIngredient]:
    """Each parsed row under the heading of the line it was read from.

    The parser may split one line into several rows; then the counts differ and a
    row is placed by its original text, or with the row before it.
    """
    lines, sections = scraped.ingredients, scraped.ingredient_sections
    if not any(sections):
        return parsed
    placed: list[ParsedIngredient] = []
    at = 0
    for index, row in enumerate(parsed):
        if len(parsed) == len(lines):
            at = index
        elif text := row.original_text:
            at = next((i for i in range(at, len(lines)) if text in lines[i]), at)
        placed.append(replace(row, section_name=sections[at]))
    return placed


def _without_misleading_groups(
    parsed: list[ParsedIngredient], matches: list[TemplateMatchResult]
) -> list[ParsedIngredient]:
    """The rows without a group name that would claim a product the matcher refused.

    Stock is then looked up by the row's own name.
    """
    misleading = {m.ingredient_index for m in matches if m.group_misleads}
    return [
        replace(row, group_name=None) if index in misleading else row
        for index, row in enumerate(parsed)
    ]


async def _check_ai_limit(db: AsyncSession, org_id: UUID) -> None:
    """Refuse the import when the organization has spent its monthly AI budget.

    An outage of the core counter does not block the import; a real overage does, with
    the same 429 and numbers as every other AI feature.
    """
    await core_api.ai_usage.enforce_limit_async(db, org_id, 'recipe_import')


async def _scrape_recipe(
    url: str,
    db: AsyncSession,
    org_id: UUID,
    jina_api_key: str | None,
    usage_ctx: UsageContext | None,
) -> ScrapedRecipe:
    """Fetch and structure a recipe from *url*.

    A failure of the scraping itself becomes ``recipe_scrape_failed``.
    """
    from .scrapers.base import ScrapedRecipe
    from .scrapers.jina_llm import scrape_with_jina_llm_async

    try:
        scraped: ScrapedRecipe = await scrape_with_jina_llm_async(
            db,
            org_id,
            url,
            jina_api_key=jina_api_key,
            usage_ctx=usage_ctx,
        )
    except (
        HTTPException,
        LimitReachedError,
        LlmPurposeUnboundError,
        LlmProviderRefusalError,
    ):
        # Finished answers keep their own error: the quota's 429 carries its numbers,
        # an unbound purpose its "set it up in Settings". Wrapped as a scrape failure,
        # a 429 would become a 400.
        raise
    except Exception as exc:  # any scraper failure is a scrape failure
        # The exception's text is English and for operators, so it goes to the log and
        # not into the reader's sentence.
        log.warning('Recipe scrape failed: %s', exc)
        raise ServiceRejectionError('recipe_scrape_failed') from exc
    return scraped


async def _parse_import_url(
    url: str,
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    organization_settings: dict[str, object] | None = None,
) -> RecipeCreate:
    """Scrape a recipe from *url* into the schema that saves it.

    Raises ``ValueError`` on scraping failure or invalid URL.
    """
    from .schemas import RecipeIngredientCreate

    if not re.match(r'^https?://', url):
        raise ServiceRejectionError('invalid_url_scheme')

    from app.core.module_settings import resolve_jina_api_key_async

    # Before the fetch, so an organization out of budget spends no Jina request.
    # Always asked, whether or not an AI connection is bound; ``call_llm_async``
    # checks again per call.
    await _check_ai_limit(db, org_id)

    jina_api_key = await resolve_jina_api_key_async(db, org_id)

    usage_ctx: UsageContext | None = {
        'db': db,
        'user_id': user_id,
        'organization_id': org_id,
    }

    scraped = await _scrape_recipe(url, db, org_id, jina_api_key, usage_ctx)

    from .ingredient_parser_llm import parse_ingredients_llm_async
    from .ingredient_parser_translation import translate_recipe_metadata_async
    from .template_matcher import IngredientWords, match_templates

    scraped_title = scraped.title
    scraped_instructions = scraped.instructions
    if not scraped.translated:
        from app.i18n.service import get_current_lang

        ui_lang = str(get_current_lang())
        source_lang = scraped.source_language
        needs_translation = source_lang is None or source_lang != ui_lang
        if needs_translation:
            log.info(
                'Translating recipe metadata: source_lang=%r ui_lang=%r',
                source_lang,
                ui_lang,
            )
            scraped_title, scraped_instructions = await translate_recipe_metadata_async(
                db,
                org_id,
                scraped.title,
                scraped.instructions,
                usage_ctx=usage_ctx,
            )
        else:
            log.info(
                'Skipping translation: source_lang=%r matches ui_lang=%r',
                source_lang,
                ui_lang,
            )

    from app.i18n.service import get_current_lang

    from .unit_conversion_service import list_conversions, render_conversion_table

    ui_lang = str(get_current_lang())
    conversions = await list_conversions(db, org_id, lang=ui_lang)
    conversion_table = render_conversion_table(conversions)

    parsed_list = await parse_ingredients_llm_async(
        db,
        org_id,
        scraped.ingredients,
        usage_ctx=usage_ctx,
        conversion_table=conversion_table,
    )
    parsed_list = _with_sections(parsed_list, scraped)

    template_matches: dict[int, UUID | None] = {}
    if parsed_list:
        words = [IngredientWords(p.name, p.group_name) for p in parsed_list]
        match_results = await match_templates(db, org_id, words, usage_ctx=usage_ctx)
        template_matches = {r.ingredient_index: r.template_id for r in match_results}
        parsed_list = _without_misleading_groups(parsed_list, match_results)

    units = [await _find_uom(db, org_id, parsed.unit_symbol) for parsed in parsed_list]
    ingredients = [
        RecipeIngredientCreate(
            name=parsed.name,
            ingredient_group_name=parsed.group_name,
            section_name=parsed.section_name,
            template_id=template_matches.get(idx),
            quantity=parsed.quantity,
            uom_id=uom.id if (uom := units[idx]) else None,
            is_optional=parsed.is_optional,
            sort_order=idx,
            allergens=_allergens_of(parsed),
        )
        for idx, parsed in enumerate(parsed_list)
    ]

    from .schemas import RecipeCreate

    return RecipeCreate(
        name=scraped_title,
        instructions=scraped_instructions,
        servings=scraped.servings,
        image_source_url=scraped.image_url,
        source_url=url,
        prep_time_minutes=scraped.prep_time_minutes,
        ingredients=ingredients,
    )


async def _preview_import_url(
    url: str,
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    organization_settings: dict[str, object] | None = None,
) -> PreviewData:
    """Scrape and parse *url* into review data, without persisting."""
    if not re.match(r'^https?://', url):
        raise ServiceRejectionError('invalid_url_scheme')

    from app.core.module_settings import resolve_jina_api_key_async

    from .schemas import PreviewIngredient

    await _check_ai_limit(db, org_id)

    jina_api_key = await resolve_jina_api_key_async(db, org_id)

    usage_ctx: UsageContext | None = {
        'db': db,
        'user_id': user_id,
        'organization_id': org_id,
    }

    scraped = await _scrape_recipe(url, db, org_id, jina_api_key, usage_ctx)

    from .ingredient_parser_llm import parse_ingredients_llm_with_status_async
    from .ingredient_parser_translation import translate_recipe_metadata_async
    from .template_matcher import IngredientWords, match_templates

    scraped_title = scraped.title
    scraped_instructions = scraped.instructions
    if not scraped.translated:
        from app.i18n.service import get_current_lang

        ui_lang = str(get_current_lang())
        source_lang = scraped.source_language
        needs_translation = source_lang is None or source_lang != ui_lang
        if needs_translation:
            log.info(
                'Translating recipe metadata: source_lang=%r ui_lang=%r',
                source_lang,
                ui_lang,
            )
            scraped_title, scraped_instructions = await translate_recipe_metadata_async(
                db,
                org_id,
                scraped.title,
                scraped.instructions,
                usage_ctx=usage_ctx,
            )
        else:
            log.info(
                'Skipping translation: source_lang=%r matches ui_lang=%r',
                source_lang,
                ui_lang,
            )

    from app.i18n.service import get_current_lang

    from .unit_conversion_service import list_conversions, render_conversion_table

    ui_lang = str(get_current_lang())
    conversions = await list_conversions(db, org_id, lang=ui_lang)
    conversion_table = render_conversion_table(conversions)

    parse_outcome = await parse_ingredients_llm_with_status_async(
        db,
        org_id,
        scraped.ingredients,
        usage_ctx=usage_ctx,
        conversion_table=conversion_table,
    )
    parsed_list = _with_sections(parse_outcome.items, scraped)

    template_matches: dict[int, UUID | None] = {}
    template_names: dict[int, str | None] = {}
    if parsed_list:
        from app.core.public_api import core_api

        words = [IngredientWords(p.name, p.group_name) for p in parsed_list]
        match_results = await match_templates(db, org_id, words, usage_ctx=usage_ctx)
        template_matches = {r.ingredient_index: r.template_id for r in match_results}
        parsed_list = _without_misleading_groups(parsed_list, match_results)
        templates = (
            await core_api.product_templates.list_for_org_with_recipe_usage_async(
                db, org_id
            )
        )
        id_to_name: dict[UUID, str] = {t.id: t.name for t in templates}
        template_names = {
            idx: id_to_name.get(tid) if tid else None
            for idx, tid in template_matches.items()
        }

    preview_ingredients: list[dict[str, object]] = []
    for idx, parsed in enumerate(parsed_list):
        uom = await _find_uom(db, org_id, parsed.unit_symbol)
        preview_ingredients.append(
            PreviewIngredient(
                name=parsed.name,
                quantity=float(parsed.quantity),
                uom_symbol=parsed.unit_symbol,
                uom_id=str(uom.id) if uom else None,
                original_text=parsed.original_text,
                group_name=parsed.group_name,
                section_name=parsed.section_name,
                template_id=str(template_matches[idx])
                if template_matches.get(idx)
                else None,
                template_name=template_names.get(idx),
                is_optional=parsed.is_optional,
                allergens=_allergens_of(parsed),
                original_quantity=float(parsed.original_quantity)
                if parsed.original_quantity is not None
                else None,
                original_unit_text=parsed.original_unit_text,
                unit_display=parsed.unit_display,
            ).model_dump()
        )

    return {
        'name': scraped_title,
        'description': None,
        'instructions': scraped_instructions,
        'servings': scraped.servings,
        'prep_time_minutes': scraped.prep_time_minutes,
        'image_source_url': scraped.image_url,
        'source_url': url,
        'tags': [],
        'ingredients': preview_ingredients,
        'parse_warning': 'llm_fallback' if parse_outcome.used_fallback else None,
    }
