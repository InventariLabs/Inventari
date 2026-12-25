"""BOM tree + move operations for the multi-level editor."""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction
from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.money import quantise
from app.core.public_api import core_api

from . import bom_service
from .models import BoMLine


async def get_tree(
    db: AsyncSession,
    organization_id: UUID,
    parent_template_id: UUID,
    *,
    recipe_id: UUID | None = None,
    _visited: set[UUID] | None = None,
    _depth: int = 0,
) -> dict[str, Any]:
    """Return a recursive tree dict: ``{line, children: [...]}``.

    The root is *recipe_id* (the default recipe without it); every
    sub-assembly below it is its default recipe, as the explosion walks it.
    A graph deeper than ``bom_service._MAX_DEPTH`` or with a cycle is refused.
    ``_visited`` is per branch, so a template may stand on two branches.
    """
    visited = _visited if _visited is not None else set()
    if _depth > bom_service._MAX_DEPTH:
        raise ServiceRejectionError(
            'bom_depth_exceeded', max_depth=bom_service._MAX_DEPTH
        )
    if parent_template_id in visited:
        raise ServiceRejectionError(
            'bom_cycle_detected', template_id=parent_template_id
        )

    visited = visited | {parent_template_id}
    lines = await bom_service.list_lines(
        db, organization_id, parent_template_id, recipe_id=recipe_id
    )

    children = []
    for line in lines:
        sub_tree = await get_tree(
            db,
            organization_id,
            line.child_template_id,
            _visited=visited,
            _depth=_depth + 1,
        )
        sub_tree['line'] = line
        children.append(sub_tree)

    return {'line': None, 'children': children}


async def amounts_taken(
    db: AsyncSession, organization_id: UUID, tree: dict[str, Any]
) -> dict[UUID, Decimal]:
    """Each line's quantity as one batch at the root takes it, by line id.

    A sub-assembly's lines are scaled to what the line above takes of it
    (yield loss included, in the sub-recipe's yield unit), as the explosion
    scales them. Each quantity stays in its own line's unit.
    """
    sub_ids: set[UUID] = set()
    stack = list(tree['children'])
    while stack:
        node = stack.pop()
        if node['children']:
            sub_ids.add(node['line'].child_template_id)
            stack += node['children']
    if not sub_ids:
        return {
            node['line'].id: node['line'].qty_per_batch for node in tree['children']
        }
    recipes = await bom_service._find_default_recipes_batch(
        db, organization_id, sorted(sub_ids)
    )
    units = await bom_service._ExplosionUnits.over(db, organization_id, recipes)
    taken: dict[UUID, Decimal] = {}

    async def walk(node: dict[str, Any], made: Decimal, per: Decimal) -> None:
        for child in node['children']:
            line = child['line']
            qty = line.qty_per_batch * made / per
            taken[line.id] = quantise(qty, 4)
            if not child['children']:
                continue
            recipe = recipes[line.child_template_id]
            drawn = qty * (Decimal('1') + line.yield_loss_pct / Decimal('100'))
            line_uom_id = await bom_service.line_unit_id(line.uom_id, line.unit, units)
            await walk(
                child,
                await units.in_yield_unit(recipe, drawn, line_uom_id),
                recipe.batch_yield_qty,
            )

    await walk(tree, Decimal('1'), Decimal('1'))
    return taken


async def move_line(
    db: AsyncSession,
    organization_id: UUID,
    line_id: UUID,
    new_parent_template_id: UUID,
    user: Any | None = None,
) -> BoMLine:
    """Reparent an existing BOM line under a new parent's default recipe.

    Refuses a line onto its own ingredient, a move that closes a cycle, and an
    ingredient the target recipe already lists. A parent without a recipe gets
    one (yield=1). ``recipe_id`` and ``parent_template_id`` change together, to
    hold ``parent_template_id == recipe.output_template_id``.
    """
    line = (
        await db.execute(
            select(BoMLine).where(
                BoMLine.id == line_id,
                BoMLine.organization_id == organization_id,
            )
        )
    ).scalar_one_or_none()
    if line is None:
        raise ServiceRejectionError('bom_line_not_found')

    source_recipe_id = line.recipe_id

    if new_parent_template_id == line.child_template_id:
        # Reachable from the screen: a line can be dragged onto its own ingredient.
        raise ServiceRejectionError('bom_line_self_reference')
    if not await core_api.product_templates.exists_for_org_async(
        db, organization_id, new_parent_template_id
    ):
        raise EntityNotFoundError('product_template')

    await bom_service.ensure_no_cycle(
        db,
        organization_id,
        new_parent_template_id,
        line.child_template_id,
    )

    await db.flush()

    target_recipe = await bom_service.get_or_create_default_recipe(
        db, organization_id, new_parent_template_id
    )
    bom_service._validate_line_parent(target_recipe, new_parent_template_id)

    # Check UNIQUE(recipe_id, child_template_id) before mutating the line: the
    # autoflush before a later SELECT would hit the collision, and asyncpg's
    # UniqueViolationError is not always wrapped into IntegrityError.
    existing = (
        await db.execute(
            select(BoMLine.id)
            .where(
                BoMLine.organization_id == organization_id,
                BoMLine.recipe_id == target_recipe.id,
                BoMLine.child_template_id == line.child_template_id,
                BoMLine.id != line_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise ServiceRejectionError('bom_line_already_exists')

    # Both, or the line would keep exploding under the old recipe.
    line.recipe_id = target_recipe.id
    line.parent_template_id = new_parent_template_id
    db.add(line)
    await db.flush()

    # Both formulas change what a run consumes, so both recipes get an entry.
    from . import recipe_service

    ingredient = await recipe_service.ingredient_name(
        db, organization_id, line.child_template_id
    )
    source = await recipe_service.get_recipe(db, organization_id, source_recipe_id)
    if source is not None and source.id != target_recipe.id:
        await recipe_service.log_recipe_change(
            db,
            organization_id,
            user,
            source,
            AuditAction.UPDATE,
            {'ingredient_moved_out': ingredient, 'to_recipe': target_recipe.name},
        )
    await recipe_service.log_recipe_change(
        db,
        organization_id,
        user,
        target_recipe,
        AuditAction.UPDATE,
        {
            'ingredient_moved_in': ingredient,
            'from_recipe': source.name if source is not None else None,
        },
    )
    return line
