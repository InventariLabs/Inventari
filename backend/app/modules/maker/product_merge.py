"""What two products becoming one means for recipes, runs and labels.

Core moves this module's rows with the others. Settled here is what moving
them would break: a recipe that would name a product twice or itself, two
standard recipes of one product, the products a run keeps by id in its stated
ingredients, and an allergen list somebody confirmed.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import ProductMerge

from . import bom_service
from .models import BoMLine, MakerLabelFacts, MakerRecipe, ProductionOrder

_OPEN = ('DRAFT', 'IN_PROGRESS')
_NAME_MAX = 200


async def settle_product_merge_async(db: AsyncSession, merge: ProductMerge) -> None:
    """Settle the maker's rows for *merge*, or refuse it."""
    await _refuse_a_recipe_naming_both_async(db, merge)
    await _refuse_a_product_made_of_itself_async(db, merge)
    await _settle_recipes_async(db, merge)
    await _settle_runs_async(db, merge)
    await _settle_label_facts_async(db, merge)


async def _refuse_a_recipe_naming_both_async(
    db: AsyncSession, merge: ProductMerge
) -> None:
    """Two lines of one product have no right sum: losses and notes differ."""
    name = await db.scalar(
        select(MakerRecipe.name)
        .join(BoMLine, BoMLine.recipe_id == MakerRecipe.id)
        .where(
            MakerRecipe.organization_id == merge.organization_id,
            BoMLine.child_template_id.in_([merge.kept_id, merge.merged_id]),
        )
        .group_by(MakerRecipe.id, MakerRecipe.name)
        .having(func.count(BoMLine.id) > 1)
        .order_by(MakerRecipe.name)
        .limit(1)
    )
    if name is not None:
        raise ServiceRejectionError('product_merge_recipe_has_both', recipe=name)


async def _refuse_a_product_made_of_itself_async(
    db: AsyncSession, merge: ProductMerge
) -> None:
    """Neither product may be made from the other, however many steps between."""
    both = (merge.kept_id, merge.merged_id)
    children = (
        await db.scalars(
            select(BoMLine.child_template_id)
            .where(
                BoMLine.organization_id == merge.organization_id,
                BoMLine.parent_template_id.in_(both),
            )
            .distinct()
        )
    ).all()
    for child_id in children:
        for product_id in both:
            try:
                await bom_service.ensure_no_cycle(
                    db, merge.organization_id, product_id, child_id
                )
            except ServiceRejectionError as exc:
                raise ServiceRejectionError('product_merge_made_from_other') from exc


async def _settle_recipes_async(db: AsyncSession, merge: ProductMerge) -> None:
    """Keep every recipe: a repeated name gets the merged product's beside it.

    The kept product's standard recipe stays the standard one.
    """
    recipes = (
        await db.scalars(
            select(MakerRecipe)
            .where(
                MakerRecipe.organization_id == merge.organization_id,
                MakerRecipe.output_template_id.in_([merge.kept_id, merge.merged_id]),
            )
            .order_by(MakerRecipe.created_at, MakerRecipe.id)
        )
    ).all()
    kept = [r for r in recipes if r.output_template_id == merge.kept_id]
    incoming = [r for r in recipes if r.output_template_id == merge.merged_id]
    taken = {recipe.name for recipe in recipes}
    kept_names = {recipe.name for recipe in kept}
    for recipe in incoming:
        if any(other.is_default for other in kept):
            recipe.is_default = False
        if recipe.name in kept_names:
            recipe.name = _free_name(recipe.name, merge.merged_name, taken)
            taken.add(recipe.name)
    await db.flush()


def _free_name(name: str, product: str, taken: set[str]) -> str:
    number = 1
    while True:
        suffix = f' ({product[:80]})' if number == 1 else f' ({product[:80]} {number})'
        candidate = name[: _NAME_MAX - len(suffix)] + suffix
        if candidate not in taken:
            return candidate
        number += 1


async def _settle_runs_async(db: AsyncSession, merge: ProductMerge) -> None:
    """Rewrite the product ids a run keeps in its stated ingredients."""
    old, new = str(merge.merged_id), str(merge.kept_id)
    runs = await db.scalars(
        select(ProductionOrder)
        .where(
            ProductionOrder.organization_id == merge.organization_id,
            ProductionOrder.ingredient_inputs.contains([{'template_id': old}])
            | ProductionOrder.ingredient_inputs.contains([{'fills': old}]),
        )
        .execution_options(populate_existing=True)
        .with_for_update(of=ProductionOrder)
    )
    for run in runs:
        rows = run.ingredient_inputs or []
        if run.status in _OPEN and any(
            new in (row['template_id'], row.get('fills')) for row in rows
        ):
            raise ServiceRejectionError(
                'product_merge_run_has_both', number=run.number or str(run.id)[:8]
            )
        run.ingredient_inputs = [_renamed(row, old, new) for row in rows]
    await db.flush()


def _renamed(row: dict[str, Any], old: str, new: str) -> dict[str, Any]:
    """*row* with *new* for *old*; a product does not stand in for itself."""
    used = new if row['template_id'] == old else row['template_id']
    fills = new if row.get('fills') == old else row.get('fills')
    return {**row, 'template_id': used, 'fills': None if fills == used else fills}


async def _facts_async(
    db: AsyncSession, organization_id: UUID, product_id: UUID
) -> MakerLabelFacts | None:
    facts: MakerLabelFacts | None = await db.scalar(
        select(MakerLabelFacts).where(
            MakerLabelFacts.organization_id == organization_id,
            MakerLabelFacts.product_template_id == product_id,
        )
    )
    return facts


async def _settle_label_facts_async(db: AsyncSession, merge: ProductMerge) -> None:
    """Carry what the merged product's label facts say to the kept product's.

    An allergen list nobody has checked gives way to a confirmed one, and two
    confirmed lists that differ are for a person to settle.
    """
    kept = await _facts_async(db, merge.organization_id, merge.kept_id)
    merged = await _facts_async(db, merge.organization_id, merge.merged_id)
    if kept is None or merged is None:
        return
    if kept.allergens is None:
        kept.allergens = merged.allergens
    elif merged.allergens is not None and set(kept.allergens) != set(merged.allergens):
        raise ServiceRejectionError('product_merge_allergens_differ')
    kept.label_name = kept.label_name or merged.label_name
    kept.may_contain = list(dict.fromkeys([*kept.may_contain, *merged.may_contain]))
    await db.flush()
