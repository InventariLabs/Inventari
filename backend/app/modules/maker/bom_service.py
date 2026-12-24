"""BOM (Bill of Materials) service: queries, multi-level explosion, cycle checks.

A line belongs to a recipe. Its ``parent_template_id`` is a denormalised copy of
``recipe.output_template_id`` kept for the endpoints addressed by product.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Iterable, Mapping
from dataclasses import dataclass, replace
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts import ProductTemplateDTO, UomDTO
from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import UomResolverAsync
from app.core.public_api import core_api

from .models import BoMLine, MakerRecipe
from .stock_first import StockPool

_MAX_DEPTH = 10

#: ``maker_recipes.name`` is ``String(200)``; a product template's name holds 255.
_RECIPE_NAME_MAX = 200


def unit_reads_as_stock(
    line_uom_id: UUID | None,
    line_uom: UomDTO | None,
    line_text: str | None,
    stock_uom: UomDTO | None,
    *,
    product: ProductTemplateDTO | None,
    uoms: Mapping[UUID, UomDTO],
) -> bool:
    """Whether a line's number can be read as its ingredient's stock unit.

    The save guard, the availability check and the composition tab all ask this.
    A line naming a unit reads when it converts to the stock unit, directly or
    through what one stock unit of *product* weighs or holds (*uoms* holds the
    units those are stated in). A line naming none is a bare number counted in
    the stock unit. Text that names no unit the catalogue knows is refused, not
    taken for the stock unit.

    *line_uom* is the catalogue row of *line_uom_id*; ``None`` with an id means
    the catalogue does not know it. With no stock unit there is nothing to
    compare with, and the answer is yes.
    """
    if stock_uom is None:
        return True
    if line_uom_id is None:
        return not (line_text or '').strip()
    if line_uom is None:
        return False
    if line_uom.id == stock_uom.id:
        return True
    _, convertible = core_api.uoms.convert_for_product(
        Decimal('1'), line_uom, stock_uom, product, uoms
    )
    return convertible


async def line_unit_id(
    uom_id: UUID | None,
    unit: str | None,
    resolver: UomResolverAsync,
) -> UUID | None:
    """The catalogue unit a line is written in.

    Its own ``uom_id``, else the unit its free text names, so a line that
    carries only the symbol keeps its meaning. ``None`` when it names neither: a
    bare number counts in the ingredient's stock unit.
    """
    if uom_id is not None:
        return uom_id
    return await resolver.resolve(unit)


# ---------------------------------------------------------------------------
# Recipe helpers
# ---------------------------------------------------------------------------


def first_default_lock_key(organization_id: UUID, output_template_id: UUID) -> str:
    """The advisory lock under which "first recipe → default" is decided.

    Every path that inserts a recipe whose default-ness depends on what already
    exists holds this lock per (org, template). Otherwise two concurrent first
    recipes could both claim default, which the partial unique index answers
    with a 500, and a default-less template could not stay default-less behind
    the caller's back.
    """
    return f'maker-recipe:{organization_id}:{output_template_id}'


async def find_default_recipe(
    db: AsyncSession,
    organization_id: UUID,
    output_template_id: UUID,
) -> MakerRecipe | None:
    """Return the default recipe for *output_template_id*, or ``None``."""
    result = await db.execute(
        select(MakerRecipe).where(
            MakerRecipe.organization_id == organization_id,
            MakerRecipe.output_template_id == output_template_id,
            MakerRecipe.is_default.is_(True),
        )
    )
    return result.scalar_one_or_none()


async def _find_default_recipes_batch(
    db: AsyncSession,
    organization_id: UUID,
    output_template_ids: Iterable[UUID],
) -> dict[UUID, MakerRecipe]:
    """Return ``{output_template_id: default recipe}``, lines loaded, in one round.

    So an explosion pays per level, not per sibling line.
    """
    ids = list(dict.fromkeys(output_template_ids))
    if not ids:
        return {}
    stmt = (
        select(MakerRecipe)
        .options(selectinload(MakerRecipe.lines))
        .where(
            MakerRecipe.organization_id == organization_id,
            MakerRecipe.output_template_id.in_(ids),
            MakerRecipe.is_default.is_(True),
        )
    )
    rows = (await db.scalars(stmt)).all()
    return {row.output_template_id: row for row in rows}


async def get_or_create_default_recipe(
    db: AsyncSession,
    organization_id: UUID,
    output_template_id: UUID,
) -> MakerRecipe:
    """Return the default recipe for a template, auto-creating if absent.

    The new recipe yields 1 per batch and is the default even when the product
    has other recipes and none is default.

    The find and the insert run under the lock ``POST /recipes`` holds
    (:func:`first_default_lock_key`). Without it two concurrent inserts, both
    carrying the template's name, would die on ``uq_recipe_org_template_name``:
    the partial default index cannot reject them while no default exists. The
    template's name is cut to what a recipe name holds, since the reader can
    rename it and refusing over it would be worse.
    """
    from app.core.db_utils import acquire_advisory_lock

    await acquire_advisory_lock(
        db, first_default_lock_key(organization_id, output_template_id)
    )

    recipe = await find_default_recipe(db, organization_id, output_template_id)
    if recipe is not None:
        return recipe

    template = await core_api.product_templates.get_async(
        db, organization_id, output_template_id
    )
    name = (template.name if template else 'Unnamed')[:_RECIPE_NAME_MAX]

    recipe = MakerRecipe(
        organization_id=organization_id,
        output_template_id=output_template_id,
        name=name,
        batch_yield_qty=Decimal('1'),
        is_default=True,
    )
    db.add(recipe)
    await db.flush()
    return recipe


# ---------------------------------------------------------------------------
# BOM line queries (legacy API compat — keyed by parent_template_id)
# ---------------------------------------------------------------------------


async def list_lines(
    db: AsyncSession,
    organization_id: UUID,
    parent_template_id: UUID,
    *,
    recipe_id: UUID | None = None,
) -> list[BoMLine]:
    """The BOM lines of one recipe of *parent_template_id*, organization-scoped.

    Without *recipe_id*, the product's default recipe, which the explosion walks
    for a sub-assembly: a product may have several, and their lines must not
    mix. A *recipe_id* of another product answers nothing.
    """
    stmt = select(BoMLine).where(
        BoMLine.organization_id == organization_id,
        BoMLine.parent_template_id == parent_template_id,
    )
    if recipe_id is not None:
        stmt = stmt.where(BoMLine.recipe_id == recipe_id)
    else:
        stmt = stmt.join(MakerRecipe, MakerRecipe.id == BoMLine.recipe_id).where(
            MakerRecipe.is_default.is_(True)
        )
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def summarize_lines(
    db: AsyncSession,
    organization_id: UUID,
    parent_template_ids: list[UUID],
) -> dict[UUID, int]:
    """Return {parent_template_id: line_count}, omitting templates with no lines."""
    if not parent_template_ids:
        return {}
    stmt = (
        select(BoMLine.parent_template_id, func.count(BoMLine.id))
        .where(
            BoMLine.organization_id == organization_id,
            BoMLine.parent_template_id.in_(parent_template_ids),
        )
        .group_by(BoMLine.parent_template_id)
    )
    rows = (await db.execute(stmt)).all()
    return {row.parent_template_id: row[1] for row in rows}


async def list_parents(
    db: AsyncSession,
    organization_id: UUID,
) -> list[tuple[UUID, int]]:
    """List (parent_template_id, line_count) per product that has a BOM."""
    stmt = (
        select(BoMLine.parent_template_id, func.count(BoMLine.id))
        .where(BoMLine.organization_id == organization_id)
        .group_by(BoMLine.parent_template_id)
    )
    rows = (await db.execute(stmt)).all()
    return [(row.parent_template_id, row[1]) for row in rows]


async def list_where_used(
    db: AsyncSession,
    organization_id: UUID,
    child_template_id: UUID,
) -> list[tuple[UUID, str, UUID, Decimal, str]]:
    """The recipes that use ``child_template_id`` directly, sorted by name.

    Returns ``(recipe_id, recipe_name, output_template_id, qty_per_batch,
    unit)``, one row per line.
    """
    stmt = (
        select(
            BoMLine.recipe_id,
            MakerRecipe.name,
            MakerRecipe.output_template_id,
            BoMLine.qty_per_batch,
            BoMLine.unit,
        )
        .join(MakerRecipe, MakerRecipe.id == BoMLine.recipe_id)
        .where(
            BoMLine.organization_id == organization_id,
            MakerRecipe.organization_id == organization_id,
            BoMLine.child_template_id == child_template_id,
        )
        .order_by(MakerRecipe.name.asc(), BoMLine.qty_per_batch.asc())
    )
    rows = (await db.execute(stmt)).all()
    return [
        (row.recipe_id, row.name, row.output_template_id, row.qty_per_batch, row.unit)
        for row in rows
    ]


def _validate_line_parent(recipe: MakerRecipe, parent_template_id: UUID) -> None:
    """Enforce the line-parent invariant: a line's parent is its recipe's output.

    The endpoints addressed by product and the explosion trust the denormalised
    ``parent_template_id``, so a line write validates the pair before flush.
    Defensive: ``bom_tree.move_line`` passes the recipe just resolved for that
    parent, so no reader reaches this.
    """
    if recipe.output_template_id != parent_template_id:
        raise ServiceRejectionError('bom_line_parent_mismatch')


# ---------------------------------------------------------------------------
# Cycle detection
# ---------------------------------------------------------------------------


async def ensure_no_cycle(
    db: AsyncSession,
    organization_id: UUID,
    parent_id: UUID,
    child_id: UUID,
) -> None:
    """Raise if ``parent_id`` is reachable from ``child_id``.

    Descendants are resolved through default recipes.
    """
    visited: set[UUID] = set()
    stack: list[UUID] = [child_id]
    while stack:
        cur = stack.pop()
        if cur in visited:
            continue
        if cur == parent_id:
            raise ServiceRejectionError('bom_line_cycle')
        visited.add(cur)
        recipe = await find_default_recipe(db, organization_id, cur)
        if recipe is not None:
            for line in recipe.lines:
                stack.append(line.child_template_id)


# ---------------------------------------------------------------------------
# Explode (recipe-aware, batch math)
# ---------------------------------------------------------------------------


class _ExplosionUnits(UomResolverAsync):
    """The units one explosion reads, loaded once however many recipes it walks.

    A line naming a sub-assembly has its own unit, and the child recipe counts
    its yield in another: 2 kg of a starter whose batch is 1000 g is two
    batches.
    """

    def __init__(self, db: AsyncSession, organization_id: UUID) -> None:
        super().__init__(db, organization_id)
        self._products: dict[UUID, ProductTemplateDTO | None] = {}
        self._catalogue: dict[UUID, UomDTO] | None = None

    @classmethod
    async def over(
        cls,
        db: AsyncSession,
        organization_id: UUID,
        child_cache: Mapping[UUID, MakerRecipe | None],
    ) -> _ExplosionUnits:
        """The units of a walk over a warmed cache, every sub-assembly read at once."""
        units = cls(db, organization_id)
        await units.load(tid for tid, recipe in child_cache.items() if recipe)
        return units

    async def load(self, template_ids: Iterable[UUID]) -> None:
        """Read the stock units of the templates not read yet, in one round."""
        missing = sorted({tid for tid in template_ids if tid not in self._products})
        if not missing:
            return
        templates = await core_api.product_templates.get_many_async(
            self.db, self.organization_id, missing
        )
        for tid in missing:
            self._products[tid] = templates.get(tid)

    async def in_yield_unit(
        self, child: MakerRecipe, qty: Decimal, line_uom_id: UUID | None
    ) -> Decimal:
        """*qty* of a line, restated in the unit *child* counts its yield in.

        A line naming no unit counts in the ingredient's stock unit, and so does
        a yield that names none. A pair with no bridge passes as written.
        """
        if line_uom_id is None and child.batch_yield_uom_id is None:
            return qty
        if line_uom_id is not None and line_uom_id == child.batch_yield_uom_id:
            return qty
        await self.load([child.output_template_id])
        product = self._products[child.output_template_id]
        stock_uom_id = product.uom_id if product else None
        source = line_uom_id or stock_uom_id
        target = child.batch_yield_uom_id or stock_uom_id
        if source is None or target is None or source == target:
            return qty
        if self._catalogue is None:
            self._catalogue = {
                uom.id: uom
                for uom in await core_api.uoms.list_for_org_async(
                    self.db, self.organization_id
                )
            }
        source_uom = self._catalogue.get(source)
        target_uom = self._catalogue.get(target)
        if source_uom is None or target_uom is None:
            return qty
        converted, ok = core_api.uoms.convert_for_product(
            qty, source_uom, target_uom, product, self._catalogue
        )
        return converted if ok else qty


async def explode(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
    qty: Decimal,
) -> list[tuple[UUID, Decimal, str]]:
    """Resolve a multi-level BOM into a flat list of (child, qty, unit).

    Uses the default recipe for *template_id*. A cycle, or more than
    ``_MAX_DEPTH`` levels, is refused.

    Per line
    ``qty * qty_per_batch * (1 + yield_loss_pct/100) / recipe.batch_yield_qty``,
    the division last so a need that is exact stays exact.
    """
    detailed = await explode_with_uom(db, organization_id, template_id, qty)
    return [(child_id, child_qty, unit) for child_id, child_qty, unit, _ in detailed]


async def explode_with_uom(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
    qty: Decimal,
    *,
    pool: StockPool | None = None,
) -> list[tuple[UUID, Decimal, str, UUID | None]]:
    """Like :func:`explode` but keeps each leaf's line ``uom_id``.

    A caller that sets a line against stock needs it: 500 g against stock kept
    in kilograms is 0.5, and consuming the bare 500 would take half a tonne.
    """
    recipe = await find_default_recipe(db, organization_id, template_id)
    if recipe is None:
        return []
    return await _explode_recipe(
        db,
        organization_id,
        recipe,
        Decimal(str(qty)),
        depth=0,
        _seen=None,
        pool=pool,
    )


async def resolve_recipe(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
) -> MakerRecipe:
    """Resolve a recipe id the caller named, or refuse in the reader's language.

    The cost-breakdown endpoint takes the id straight from the query string, so
    a reader can reach the refusal by editing a URL.
    """
    result = await db.execute(
        select(MakerRecipe).where(
            MakerRecipe.id == recipe_id,
            MakerRecipe.organization_id == organization_id,
        )
    )
    recipe = result.scalar_one_or_none()
    if recipe is None:
        raise ServiceRejectionError('production_recipe_not_found')
    return recipe


async def explode_by_recipe_with_uom(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    qty: Decimal,
    *,
    pool: StockPool | None = None,
    formula: MakerRecipe | None = None,
) -> list[tuple[UUID, Decimal, str, UUID | None]]:
    """Explode the recipe named, keeping each leaf's line ``uom_id``.

    *formula* is exploded in the recipe's place: what a run from ingredients
    takes (``ingredient_run.entered_formula``).
    """
    recipe = formula or await resolve_recipe(db, organization_id, recipe_id)
    return await _explode_recipe(
        db,
        organization_id,
        recipe,
        Decimal(str(qty)),
        depth=0,
        _seen=None,
        pool=pool,
    )


async def exploder_for(
    db: AsyncSession, organization_id: UUID, recipe: MakerRecipe
) -> Callable[
    [Decimal, StockPool | None], Awaitable[list[tuple[UUID, Decimal, str, UUID | None]]]
]:
    """An explosion of one recipe that can be asked again without the database.

    The child recipes are resolved once, for a caller that asks for many
    quantities, such as the search for how many batches the shelf supports.
    """
    child_cache = await _warm_child_cache(db, organization_id, [recipe])
    units = await _ExplosionUnits.over(db, organization_id, child_cache)

    async def explode(
        qty: Decimal, pool: StockPool | None
    ) -> list[tuple[UUID, Decimal, str, UUID | None]]:
        return await _explode_recipe(
            db,
            organization_id,
            recipe,
            qty,
            depth=0,
            _seen=None,
            _child_cache=child_cache,
            pool=pool,
            _units=units,
        )

    return explode


async def explode_by_recipes_with_uom(
    db: AsyncSession,
    organization_id: UUID,
    plans: Iterable[tuple[UUID, Decimal, UUID | None]],
    *,
    pools: dict[UUID | None, StockPool] | None = None,
    formulas: Mapping[UUID, MakerRecipe] | None = None,
) -> dict[
    tuple[UUID, Decimal, UUID | None], list[tuple[UUID, Decimal, str, UUID | None]]
]:
    """Explode many ``(recipe, output quantity)`` plans in one round of queries.

    The recipes arrive in one select and their children a level at a time, so
    the cost grows with the depth, not the number of plans. Each plan is
    exploded at its own quantity: a sub-assembly's per-batch need is not exact
    when its yield does not divide it, and scaling would carry that noise. A
    plan whose recipe this organization does not have gets no entry.

    A plan is ``(recipe, output quantity, stock scope)``. *pools* maps a scope to
    the stock an intermediate is taken from, and each plan spends its own fork,
    since the plans are independent questions. *formulas* are plans that name no
    stored recipe, by the id the plan uses (``ingredient_run.entered_formula``).
    """
    wanted = list(dict.fromkeys(plans))
    if not wanted:
        return {}
    stmt = select(MakerRecipe).where(
        MakerRecipe.id.in_({recipe_id for recipe_id, _qty, _scope in wanted}),
        MakerRecipe.organization_id == organization_id,
    )
    tops = {recipe.id: recipe for recipe in (await db.scalars(stmt)).all()}
    tops.update(formulas or {})

    child_cache = await _warm_child_cache(db, organization_id, tops.values())
    units = await _ExplosionUnits.over(db, organization_id, child_cache)

    return {
        (recipe_id, qty, scope): await _explode_recipe(
            db,
            organization_id,
            tops[recipe_id],
            qty,
            depth=0,
            _seen=None,
            _child_cache=child_cache,
            pool=pools[scope].fork() if pools is not None and scope in pools else None,
            _units=units,
        )
        for recipe_id, qty, scope in wanted
        if recipe_id in tops
    }


@dataclass(frozen=True)
class DirectNeed:
    """One formula line scaled to a plan: what the run asks of an ingredient.

    ``has_recipe`` says the ingredient is itself made by a recipe, so the run
    takes it from the shelf or from a run of its own.
    """

    child_template_id: UUID
    qty: Decimal
    uom_id: UUID | None
    unit: str
    has_recipe: bool


async def plan_needs(
    db: AsyncSession,
    organization_id: UUID,
    plans: list[tuple[UUID, Decimal]],
    *,
    formulas: Mapping[UUID, MakerRecipe] | None = None,
) -> list[list[DirectNeed] | None]:
    """What each ``(recipe, output quantity)`` plan asks for, as a planner reads it.

    Unlike an explosion this stops at a sub-assembly: a planner wants "dough",
    and its flour is a question for the run that makes the dough. A line marked
    make-fresh is the exception. The run makes it itself and never takes it from
    the shelf, so its own ingredients stand in its place, by the same rule one
    level down. The scaling is the explosion's. A plan whose recipe the
    organization does not have answers ``None`` in its place. *formulas* are
    plans that name no stored recipe, by the id the plan uses.
    """
    if not plans:
        return []
    stmt = select(MakerRecipe).where(
        MakerRecipe.id.in_({recipe_id for recipe_id, _qty in plans}),
        MakerRecipe.organization_id == organization_id,
    )
    tops = {recipe.id: recipe for recipe in (await db.scalars(stmt)).all()}
    tops.update(formulas or {})
    child_cache = await _warm_child_cache(db, organization_id, tops.values())
    units = await _ExplosionUnits.over(db, organization_id, child_cache)
    walked = [
        await _plan_lines(
            tops[recipe_id], Decimal(str(qty)), child_cache, frozenset(), units
        )
        if recipe_id in tops
        else None
        for recipe_id, qty in plans
    ]
    return await _in_whole_needs(db, organization_id, walked)


async def _in_whole_needs(
    db: AsyncSession, organization_id: UUID, walked: list[list[DirectNeed] | None]
) -> list[list[DirectNeed] | None]:
    """Each plan's needs as its run takes them: :func:`whole_pieces` per plan."""
    children = sorted(
        {need.child_template_id for needs in walked for need in needs or []}
    )
    if not children:
        return walked
    uoms = {
        uom.id: uom
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, children
    )
    taken: list[list[DirectNeed] | None] = []
    for needs in walked:
        if needs is None:
            taken.append(None)
            continue
        leaves = whole_pieces(
            [(n.child_template_id, n.qty, n.unit, n.uom_id) for n in needs],
            uoms,
            templates,
        )
        taken.append(
            [replace(n, qty=leaf[1]) for n, leaf in zip(needs, leaves, strict=True)]
        )
    return taken


async def _plan_lines(
    recipe: MakerRecipe,
    qty: Decimal,
    child_cache: dict[UUID, MakerRecipe | None],
    seen: frozenset[UUID],
    units: _ExplosionUnits,
) -> list[DirectNeed]:
    """One recipe's lines at *qty*, a make-fresh sub-assembly replaced by its own."""
    if len(seen) > _MAX_DEPTH:
        raise ServiceRejectionError('bom_depth_exceeded', max_depth=_MAX_DEPTH)
    if recipe.output_template_id in seen:
        raise ServiceRejectionError(
            'bom_cycle_detected', template_id=recipe.output_template_id
        )
    needs: list[DirectNeed] = []
    for line in recipe.lines:
        effective_qty = (
            qty
            * line.qty_per_batch
            * (Decimal('1') + line.yield_loss_pct / Decimal('100'))
            / recipe.batch_yield_qty
        )
        line_uom_id = await line_unit_id(line.uom_id, line.unit, units)
        child = child_cache.get(line.child_template_id)
        if child is not None and line.make_fresh and child.lines:
            needs += await _plan_lines(
                child,
                await units.in_yield_unit(child, effective_qty, line_uom_id),
                child_cache,
                seen | {recipe.output_template_id},
                units,
            )
        else:
            needs.append(
                DirectNeed(
                    child_template_id=line.child_template_id,
                    qty=effective_qty,
                    uom_id=line_uom_id,
                    unit=line.unit,
                    has_recipe=child is not None,
                )
            )
    return needs


async def _explode_recipe(
    db: AsyncSession,
    organization_id: UUID,
    recipe: MakerRecipe,
    qty: Decimal,
    *,
    depth: int,
    _seen: set[UUID] | None,
    _child_cache: dict[UUID, MakerRecipe | None] | None = None,
    pool: StockPool | None = None,
    _units: _ExplosionUnits | None = None,
) -> list[tuple[UUID, Decimal, str, UUID | None]]:
    """Flatten one recipe at *qty* of its output.

    With a *pool*, an ingredient that has a recipe of its own is taken from its
    stock first: what the shelf covers is a leaf, and only the rest is exploded.
    A line marked ``make_fresh`` never asks the pool. Without a pool every
    sub-assembly is exploded whole, as the catalogue's formula cost reads it.

    Each leaf carries the unit its line is written in (``line_unit_id``).
    """
    # A reader can reach this: nothing bounds nesting on the write side.
    if depth > _MAX_DEPTH:
        raise ServiceRejectionError('bom_depth_exceeded', max_depth=_MAX_DEPTH)
    units = _units if _units is not None else _ExplosionUnits(db, organization_id)
    seen = _seen if _seen is not None else set()
    if recipe.output_template_id in seen:
        # Defensive: no write path can create a cycle.
        raise ServiceRejectionError(
            'bom_cycle_detected', template_id=recipe.output_template_id
        )
    seen_with_self = seen | {recipe.output_template_id}

    # One query per level, not per sibling line. A batch caller's shared cache
    # resolves a child once for all recipes that name it.
    child_recipes: dict[UUID, MakerRecipe | None]
    if _child_cache is not None:
        child_recipes = await _child_recipes_through_cache(
            db, organization_id, recipe.lines, _child_cache
        )
    else:
        found = await _find_default_recipes_batch(
            db,
            organization_id,
            (line.child_template_id for line in recipe.lines),
        )
        child_recipes = dict(found)

    await units.load(
        line.child_template_id
        for line in recipe.lines
        if child_recipes.get(line.child_template_id) is not None
    )
    if pool is not None:
        await pool.ensure(
            line.child_template_id
            for line in recipe.lines
            if child_recipes.get(line.child_template_id) is not None
            and not line.make_fresh
        )

    flat: list[tuple[UUID, Decimal, str, UUID | None]] = []
    for line in recipe.lines:
        # The division comes last: 5 * 3 / 3 is 5, where 5 / 3 * 3 is
        # 5.000000000000000000000000001 and reads as a shortage against exactly
        # five on the shelf.
        effective_qty = (
            qty
            * line.qty_per_batch
            * (Decimal('1') + line.yield_loss_pct / Decimal('100'))
            / recipe.batch_yield_qty
        )
        line_uom_id = await line_unit_id(line.uom_id, line.unit, units)
        child_recipe = child_recipes.get(line.child_template_id)
        if child_recipe is not None:
            if pool is not None and not line.make_fresh:
                taken = pool.take(line.child_template_id, effective_qty, line_uom_id)
                if taken > 0:
                    flat.append((line.child_template_id, taken, line.unit, line_uom_id))
                effective_qty -= taken
                if effective_qty <= 0:
                    continue
            sub = await _explode_recipe(
                db,
                organization_id,
                child_recipe,
                await units.in_yield_unit(child_recipe, effective_qty, line_uom_id),
                depth=depth + 1,
                _seen=seen_with_self,
                _child_cache=_child_cache,
                pool=pool,
                _units=units,
            )
            if sub:
                flat.extend(sub)
            else:
                # A sub-assembly with no ingredients is a leaf.
                flat.append(
                    (line.child_template_id, effective_qty, line.unit, line_uom_id)
                )
        else:
            flat.append((line.child_template_id, effective_qty, line.unit, line_uom_id))
    return flat


async def _in_stock_units(
    db: AsyncSession,
    organization_id: UUID,
    flat: list[tuple[UUID, Decimal, str, UUID | None]],
) -> list[tuple[UUID, Decimal, str]]:
    """Re-express each exploded line in the ingredient's own stock unit.

    A line with no unit id and no text is a bare number counted in its
    ingredient's unit, and a product whose card names no unit passes through as
    it stands.

    A pair that cannot be converted (grams against pieces, with nothing saying
    what a piece weighs) passes through too, since converting would invent a
    ratio: the availability check and the save guard refuse it. Text naming no
    known unit stays with its number, so no reader shows it as the stock unit.
    """
    uoms = {
        uom.id: uom
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, [child_id for child_id, _q, _u, _l in flat]
    )
    return _convert_flat_to_stock_units(flat, uoms, templates)


Leaf = tuple[UUID, Decimal, str, UUID | None]


def whole_pieces(
    flat: list[Leaf],
    uoms: Mapping[UUID, UomDTO],
    templates: Mapping[UUID, ProductTemplateDTO | None],
) -> list[Leaf]:
    """*flat* with the lines written in pieces taken as whole pieces.

    A run that scales to a part of a piece takes the piece. The step is the
    ingredient's stock unit's, asked of everything the run takes of it in
    pieces, so two halves on two lines are one; what is added goes on the last
    of them, in that line's unit.

    A line written in a measure (grams, millilitres) is a share of the pack,
    read through what the product says one pack weighs or holds. The recipe
    divides that pack, so the share is taken and not rounded to a whole one.
    An ingredient with a line that cannot be read in its stock
    unit is left as written: the availability check refuses it. *uoms* must hold
    the stock units and the lines' own.

    This is what a run takes. The catalogue's cost of a formula is not rounded:
    a unit's share of a sachet is a share of its price.
    """
    totals: dict[UUID, Decimal] = {}
    last: dict[UUID, int] = {}
    stocks: dict[UUID, UomDTO] = {}
    unread: set[UUID] = set()
    for index, (child_id, qty, unit, line_uom_id) in enumerate(flat):
        template = templates.get(child_id)
        stock = uoms.get(template.uom_id) if template and template.uom_id else None
        if stock is None or core_api.uoms.quantity_step(stock) < 1:
            continue
        line = uoms.get(line_uom_id) if line_uom_id is not None else None
        if line is not None and line.category_id != stock.category_id:
            # A share of the pack, not a piece.
            continue
        in_stock, readable = qty, True
        if line_uom_id is None:
            readable = not (unit or '').strip()
        elif line_uom_id != stock.id:
            in_stock, readable = core_api.uoms.convert_for_product(
                qty, uoms.get(line_uom_id), stock, template, uoms
            )
        if not readable:
            unread.add(child_id)
            continue
        totals[child_id] = totals.get(child_id, Decimal('0')) + in_stock
        last[child_id] = index
        stocks[child_id] = stock

    whole = list(flat)
    for child_id, total in totals.items():
        stock = stocks[child_id]
        if child_id in unread or core_api.uoms.is_on_step(total, stock):
            continue
        more = core_api.uoms.round_up(total, stock) - total
        _child, qty, unit, line_uom_id = whole[last[child_id]]
        if line_uom_id is not None and line_uom_id != stock.id:
            # The pair has just converted one way, so it converts back.
            more, _ = core_api.uoms.convert_for_product(
                more, stock, uoms.get(line_uom_id), templates.get(child_id), uoms
            )
        whole[last[child_id]] = (child_id, qty + more, unit, line_uom_id)
    return whole


async def in_whole_pieces(
    db: AsyncSession, organization_id: UUID, flat: list[Leaf]
) -> list[Leaf]:
    """:func:`whole_pieces` over one explosion, reading what it needs."""
    if not flat:
        return flat
    uoms = {
        uom.id: uom
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, [leaf[0] for leaf in flat]
    )
    return whole_pieces(flat, uoms, templates)


def _convert_flat_to_stock_units(
    flat: list[tuple[UUID, Decimal, str, UUID | None]],
    uoms: dict[UUID, Any],
    templates: dict[UUID, Any],
) -> list[tuple[UUID, Decimal, str]]:
    """The unit conversion ``_in_stock_units`` performs, over loaded catalogues."""
    converted: list[tuple[UUID, Decimal, str]] = []
    for child_id, qty, unit, line_uom_id in flat:
        template = templates.get(child_id)
        stock_uom_id = template.uom_id if template else None
        if line_uom_id is None and stock_uom_id is not None:
            if (unit or '').strip():
                # Text naming no known unit: the number keeps its label, and the
                # availability check refuses the run.
                converted.append((child_id, qty, unit))
                continue
            # A bare number is taken off the shelf in the ingredient's unit, so
            # it is labelled with that unit.
            stock_uom = uoms.get(stock_uom_id)
            converted.append((child_id, qty, stock_uom.symbol if stock_uom else unit))
            continue
        if line_uom_id is None or stock_uom_id is None or line_uom_id == stock_uom_id:
            converted.append((child_id, qty, unit))
            continue
        stock_uom = uoms.get(stock_uom_id)
        qty_in_stock, ok = core_api.uoms.convert_for_product(
            qty, uoms.get(line_uom_id), stock_uom, template, uoms
        )
        # The unit travels with the number: 0.5 must not stand under "g".
        converted.append(
            (
                child_id,
                qty_in_stock,
                stock_uom.symbol if ok and stock_uom else unit,
            )
        )
    return converted


async def explode_recipes_in_stock_units(
    db: AsyncSession,
    organization_id: UUID,
    requests: list[tuple[MakerRecipe, Decimal]],
) -> dict[UUID, list[tuple[UUID, Decimal, str]]]:
    """Explode many recipes in one pass, sharing every cache across the batch.

    The child recipes load a level at a time and the unit and template
    catalogues once, so a page's query count does not grow with its size.
    """
    child_cache = await _warm_child_cache(
        db, organization_id, (recipe for recipe, _qty in requests)
    )
    units = await _ExplosionUnits.over(db, organization_id, child_cache)

    flats: dict[UUID, list[tuple[UUID, Decimal, str, UUID | None]]] = {}
    for recipe, qty in requests:
        if not recipe.batch_yield_qty:
            flats[recipe.id] = []
            continue
        flats[recipe.id] = await _explode_recipe(
            db,
            organization_id,
            recipe,
            Decimal(str(qty)),
            depth=0,
            _seen=None,
            _child_cache=child_cache,
            _units=units,
        )

    uoms = {
        uom.id: uom
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    leaf_ids = sorted({cid for flat in flats.values() for (cid, *_rest) in flat})
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, leaf_ids
    )
    return {
        recipe_id: _convert_flat_to_stock_units(flat, uoms, templates)
        for recipe_id, flat in flats.items()
    }


async def _warm_child_cache(
    db: AsyncSession,
    organization_id: UUID,
    recipes: Iterable[MakerRecipe],
) -> dict[UUID, MakerRecipe | None]:
    """Resolve every sub-recipe under *recipes*, one query per BoM level.

    The walk that follows then never reaches the database. A resolved absence is
    recorded too, so a leaf is not asked about again. Resolved children are
    skipped, so a persisted cycle ends the loop here and is refused by the walk.
    The levels stop where the walk refuses, one past ``_MAX_DEPTH``, so a deeper
    chain is not fetched to its end.
    """
    cache: dict[UUID, MakerRecipe | None] = {}
    frontier = list(recipes)
    for _level in range(_MAX_DEPTH + 1):
        missing = sorted(
            {
                line.child_template_id
                for recipe in frontier
                for line in recipe.lines
                if line.child_template_id not in cache
            }
        )
        if not missing:
            break
        found = await _find_default_recipes_batch(db, organization_id, missing)
        for child_id in missing:
            cache[child_id] = found.get(child_id)
        frontier = list(found.values())
    return cache


async def _child_recipes_through_cache(
    db: AsyncSession,
    organization_id: UUID,
    lines: Iterable[BoMLine],
    cache: dict[UUID, MakerRecipe | None],
) -> dict[UUID, MakerRecipe | None]:
    """Resolve the lines' default recipes through a batch-wide cache.

    A cached ``None`` is an answer: that child has no recipe.
    """
    missing = [
        line.child_template_id for line in lines if line.child_template_id not in cache
    ]
    if missing:
        found = await _find_default_recipes_batch(db, organization_id, missing)
        for child_id in missing:
            cache[child_id] = found.get(child_id)
    return {line.child_template_id: cache[line.child_template_id] for line in lines}


async def explode_in_stock_units(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
    qty: Decimal,
    recipe_id: UUID | None = None,
    *,
    pool: StockPool | None = None,
    formula: MakerRecipe | None = None,
    whole: bool = False,
) -> list[tuple[UUID, Decimal, str]]:
    """Explode a bill of materials and answer in each ingredient's stock unit.

    Every reader of a run (the cost preview, the breakdown, consumption) goes
    through this, so they agree on the unit of a number.

    *whole* answers for a run: an ingredient counted in whole pieces is taken
    whole (:func:`whole_pieces`).
    """
    named = formula.id if formula is not None else recipe_id
    flat = (
        await explode_by_recipe_with_uom(
            db, organization_id, named, qty, pool=pool, formula=formula
        )
        if named is not None
        else await explode_with_uom(db, organization_id, template_id, qty, pool=pool)
    )
    if whole:
        flat = await in_whole_pieces(db, organization_id, flat)
    return await _in_stock_units(db, organization_id, flat)
