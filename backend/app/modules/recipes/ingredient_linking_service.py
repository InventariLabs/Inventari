"""Bulk linking of ingredients to products across all recipes.

Availability, cost and picking work best for linked ingredients, and a recipe book
imported before the catalogue has none.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundException
from app.core.public_api import core_api
from app.core.public_api.llm import LlmPurposeUnboundError
from app.i18n.service import get_current_lang

from ._schemas_linking import (
    BulkLinkIngredientsRequest,
    IngredientMatchProposal,
    IngredientTemplateLink,
    UnlinkedIngredient,
)
from ._types import UsageContext
from .models import Recipe, RecipeIngredient
from .template_matcher import (
    IngredientWords,
    match_identical_names_async,
    match_templates,
)

#: Distinct names per LLM call, so a large backlog goes out in several calls rather
#: than one oversized prompt.
_MATCH_BATCH_SIZE = 100


async def list_unlinked_ingredients(
    db: AsyncSession, org_id: UUID
) -> list[UnlinkedIngredient]:
    """Every unlinked ingredient across the organization's recipes, in a stable order."""
    rows = (
        await db.execute(
            select(RecipeIngredient, Recipe.name)
            .join(Recipe, Recipe.id == RecipeIngredient.recipe_id)
            .where(
                Recipe.organization_id == org_id,
                RecipeIngredient.template_id.is_(None),
            )
            .order_by(
                Recipe.name,
                RecipeIngredient.sort_order,
                RecipeIngredient.id,
            )
        )
    ).all()
    return [
        UnlinkedIngredient(
            id=ingredient.id,
            recipe_id=ingredient.recipe_id,
            recipe_name=recipe_name,
            name=ingredient.name,
            match_name=(ingredient.ingredient_group_name or ingredient.name),
            quantity=ingredient.quantity,
            uom_symbol=ingredient.uom.symbol if ingredient.uom else None,
        )
        for ingredient, recipe_name in rows
    ]


async def count_ingredients(db: AsyncSession, org_id: UUID) -> int:
    """Every ingredient across the organization's recipes, linked or not."""
    return (
        await db.scalar(
            select(func.count())
            .select_from(RecipeIngredient)
            .join(Recipe, Recipe.id == RecipeIngredient.recipe_id)
            .where(Recipe.organization_id == org_id)
        )
        or 0
    )


def _words_of(item: UnlinkedIngredient) -> IngredientWords:
    return IngredientWords(item.name.strip(), item.match_name.strip())


async def suggest_matches(
    db: AsyncSession,
    org_id: UUID,
    usage_ctx: UsageContext | None = None,
) -> tuple[list[IngredientMatchProposal], int]:
    """Match every unlinked ingredient to a product, without writing.

    Returns ``(proposals, considered)``. A line repeated under the same name and
    group is matched once and the answer goes to every row carrying it. A failed LLM
    call proposes only what matched by identical name.
    """
    unlinked = await list_unlinked_ingredients(db, org_id)
    if not unlinked:
        return [], 0

    lines = list(
        dict.fromkeys(_words_of(item) for item in unlinked if item.match_name.strip())
    )

    # A name that is a product's own name needs no model, so it is matched even with
    # no AI connection.
    same_name = await match_identical_names_async(
        db, org_id, list({line.group_name or line.name for line in lines})
    )
    template_id_by_line: dict[IngredientWords, UUID] = {
        line: product.id
        for line in lines
        if (product := same_name.get(line.group_name or line.name))
    }
    rest = [line for line in lines if line not in template_id_by_line]
    try:
        for start in range(0, len(rest), _MATCH_BATCH_SIZE):
            batch = rest[start : start + _MATCH_BATCH_SIZE]
            results = await match_templates(db, org_id, batch, usage_ctx=usage_ctx)
            for result in results:
                if result.template_id is not None:
                    template_id_by_line[batch[result.ingredient_index]] = (
                        result.template_id
                    )
    except LlmPurposeUnboundError:
        # No AI connection: the identical names still stand as proposals. Without any,
        # the refusal tells the reader to set one up.
        if not template_id_by_line:
            raise

    if not template_id_by_line:
        return [], len(unlinked)

    templates = await core_api.product_templates.get_many_async(
        db, org_id, list(set(template_id_by_line.values()))
    )
    proposals: list[IngredientMatchProposal] = []
    for item in unlinked:
        template_id = template_id_by_line.get(_words_of(item))
        template = templates.get(template_id) if template_id else None
        if template is None:
            continue
        proposals.append(
            IngredientMatchProposal(
                ingredient_id=item.id,
                template_id=template.id,
                template_name=template.name,
            )
        )
    return proposals, len(unlinked)


async def apply_links(
    db: AsyncSession, org_id: UUID, request: BulkLinkIngredientsRequest
) -> tuple[int, list[UUID]]:
    """Link the approved ingredients in one write.

    An unknown template or an ingredient outside the organization refuses with 404
    before anything is written. Returns ``(linked, recipe_ids)``. Flushes; the caller
    commits.
    """
    # The last one wins for a duplicated ingredient.
    by_ingredient: dict[UUID, IngredientTemplateLink] = {
        link.ingredient_id: link for link in request.links
    }

    templates = await core_api.product_templates.get_many_async(
        db, org_id, list({link.template_id for link in by_ingredient.values()})
    )
    if len(templates) != len({link.template_id for link in by_ingredient.values()}):
        raise NotFoundException('template', get_current_lang())

    ingredient_ids = list(by_ingredient)
    rows = {
        row.id: row
        for row in (
            await db.scalars(
                select(RecipeIngredient)
                .join(Recipe, Recipe.id == RecipeIngredient.recipe_id)
                .where(
                    RecipeIngredient.id.in_(ingredient_ids),
                    Recipe.organization_id == org_id,
                )
            )
        ).all()
    }
    if len(rows) != len(ingredient_ids):
        raise NotFoundException('ingredient', get_current_lang())

    touched: set[UUID] = set()
    for ingredient_id, link in by_ingredient.items():
        row = rows[ingredient_id]
        row.template_id = link.template_id
        touched.add(row.recipe_id)
    await db.flush()
    return len(by_ingredient), sorted(touched)
