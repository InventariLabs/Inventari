"""Public API of the recipes module: the only way other modules read recipes data.

Read-only and scoped by ``org_id``. Changes are additive only, and callers handle
``None`` / ``[]``.
"""
# architecture: allow_direct_db_access
# reason: Cross-module JOIN of recipes-owned RecipeIngredient with Core ProductTemplate cannot be expressed through CoreAPI

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.public_api import core_api
from app.models.product_template import ProductTemplate

from ._allergens import ALLERGEN_KEYS, infer_allergens
from ._ingredient_matching import match_templates, narrowing_fragment
from .models.recipe import Recipe, RecipeIngredient
from .template_matcher import match_identical_names_async


@dataclass(frozen=True)
class RecipeSnapshotIngredient:
    """One culinary ingredient mapped to a product (maker bridge).

    ``quantity`` is in the unit ``uom_id`` names. ``template_id`` is ``None`` for an
    unlinked ingredient, which maker skips.
    """

    template_id: UUID | None
    name: str
    quantity: Decimal
    uom_id: UUID | None = None
    uom_symbol: str | None = None
    #: The ingredient's own id, the same in every snapshot of the recipe.
    id: UUID = field(kw_only=True)


@dataclass(frozen=True)
class RecipeSnapshot:
    """The recipe as maker's ``from-recipe`` bridge reads it: only the fields it
    needs, so the recipes module can evolve freely.
    """

    id: UUID
    name: str
    servings: int
    ingredients: list[RecipeSnapshotIngredient] = field(default_factory=list)


class RecipesAPI:
    #: The 14 allergens of EU Regulation 1169/2011, Annex II, by the stable
    #: keys every screen and export of this module uses.
    ALLERGEN_KEYS: tuple[str, ...] = ALLERGEN_KEYS

    async def match_product_names_async(
        self, db: AsyncSession, org_id: UUID, names: list[str]
    ) -> dict[str, UUID]:
        """The product each name means, for a caller that turns free text into lines.

        A product of exactly that name, else the only product the name fits. A name
        that fits several or none is absent, so that the caller asks its reader. Reads
        only the Core catalogue, so it works with this module off.
        """
        same = await match_identical_names_async(db, org_id, names)
        found = {name: product.id for name, product in same.items()}
        rest = {
            name: fragment
            for name in names
            if name not in found and (fragment := narrowing_fragment(name))
        }
        candidates = await core_api.product_templates.search_fuzzy_many_async(
            db, org_id, list(rest.values())
        )
        for name, fragment in rest.items():
            fitting = match_templates(name, candidates.get(fragment.strip(), []))
            if len(fitting) == 1:
                found[name] = fitting[0].template_id
        return found

    @staticmethod
    def infer_allergens(name: str) -> list[str]:
        """The allergens an ingredient's name suggests (Polish and English).

        A suggestion for a person to confirm, never a fact: the name does not say what
        a supplier put in. Reads no table, so it works with this module off.
        """
        return infer_allergens(name)

    @staticmethod
    async def list_templates_with_recipe_usage_async(
        db: AsyncSession,
        org_id: UUID,
        limit: int = 200,
    ) -> list[ProductTemplate]:
        """List org and global templates, those used most in this org's recipes first,
        then by name.

        Puts the likeliest matches first in a catalogue sent to an LLM. Also served as
        ``core_api.product_templates.list_for_org_with_recipe_usage_async``.
        """
        usage = (
            select(
                RecipeIngredient.template_id,
                func.count().label('ref_count'),
            )
            .join(Recipe, RecipeIngredient.recipe_id == Recipe.id)
            .where(
                RecipeIngredient.template_id.isnot(None),
                Recipe.organization_id == org_id,
            )
            .group_by(RecipeIngredient.template_id)
            .subquery()
        )
        result = await db.execute(
            select(ProductTemplate)
            .outerjoin(usage, usage.c.template_id == ProductTemplate.id)
            .where(
                or_(
                    ProductTemplate.organization_id == org_id,
                    ProductTemplate.organization_id.is_(None),
                )
            )
            .order_by(
                func.coalesce(usage.c.ref_count, 0).desc(),
                ProductTemplate.name,
            )
            .limit(limit)
        )
        return list(result.scalars().all())

    @staticmethod
    async def get_recipe_snapshot_async(
        db: AsyncSession,
        org_id: UUID,
        recipe_id: UUID,
    ) -> RecipeSnapshot | None:
        """Return the recipe as a maker-bridge snapshot, or ``None`` when the
        organization has no such recipe.
        """
        result = await db.execute(
            select(Recipe)
            .where(
                Recipe.id == recipe_id,
                Recipe.organization_id == org_id,
            )
            .options(
                selectinload(Recipe.ingredients).selectinload(RecipeIngredient.uom)
            )
        )
        recipe = result.scalar_one_or_none()
        if recipe is None:
            return None
        return RecipeSnapshot(
            id=recipe.id,
            name=recipe.name,
            servings=recipe.servings,
            ingredients=[
                RecipeSnapshotIngredient(
                    id=ing.id,
                    template_id=ing.template_id,
                    name=ing.name,
                    quantity=ing.quantity,
                    uom_id=ing.uom_id,
                    uom_symbol=ing.uom.symbol if ing.uom is not None else None,
                )
                for ing in recipe.ingredients
            ],
        )


recipes_api = RecipesAPI()


async def rank_templates_by_recipe_usage(
    db: AsyncSession, org_id: UUID, limit: int = 200
) -> list[ProductTemplate]:
    """Order product templates by how often this org's recipes use them."""
    return await recipes_api.list_templates_with_recipe_usage_async(
        db, org_id, limit=limit
    )


__all__ = ['RecipesAPI', 'recipes_api']
