"""BOM (Bill of Materials) service — CRUD + multi-level expand + cycle detection.

All functions are async and operate on an ``AsyncSession``. Cross-location
consumption of ingredients is handled by ``stock_consumption.py``.

Since the recipe model, BOM lines belong to ``maker_recipes``.
The legacy ``parent_template_id`` column is kept as a denormalised copy of
``recipe.output_template_id`` for backward-compatible API endpoints.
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

    The one answer the save guard, the availability check and the composition
    tab ask. A line naming a unit is read in it when it converts to the stock
    unit, directly or through what one stock unit of *product* weighs or holds
    (*uoms* holding the units those are stated in); a line naming none is a bare number counted in the stock unit — the
    reading every record predating units has. Text that names no unit the
    catalogue knows is neither: its number means nothing the shelf can take,
    so it is refused instead of being taken for the stock unit.

    *line_uom_id* is the line's own id; *line_uom* its catalogue row, loaded by
    the caller that already holds the catalogue (``None`` with an id means the
    catalogue does not know it). *line_text* is the free text the line was
    written with. With no stock unit nothing says what the shelves hold, and
    the documented legacy silence answers yes.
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

    Its own ``uom_id`` when it names one; otherwise the unit its free text
    names, resolved through the catalogue so a line saved before units (by
    the maker bridge, or by a client that sent only the symbol) keeps its
    meaning. ``None`` when it names neither: a bare number counts in the
    ingredient's stock unit.
    """
    if uom_id is not None:
        return uom_id
    return await resolver.resolve(unit)


# ---------------------------------------------------------------------------
# Recipe helpers
# ---------------------------------------------------------------------------


def first_default_lock_key(organization_id: UUID, output_template_id: UUID) -> str:
    """The advisory lock under which "first recipe → default" is decided.

    Every path that inserts a maker recipe whose default-ness depends on
    what already exists holds this lock per (org, template): inside it the
    count-then-insert is serial, so two concurrent first-recipes cannot
    both claim default (the partial unique index would reject one with a
    500, not a clean answer) and a default-less template cannot stay
    default-less behind the caller's back.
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
    """Return ``{output_template_id: default recipe}`` in one query.

    Explosion walks a whole level at a time; asking for each child's
    default recipe one by one turns every sibling line into its own
    round-trip (plus a lazy ``lines`` load per hit). ``selectinload``
    hydrates the ``lines`` collections in the same round-trip batch.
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

    Used by the legacy ``/bom/*`` adapter endpoints (compatibility).
    The auto-created recipe has ``batch_yield_qty = 1`` (legacy semantics)
    and is the default — the function's name is its contract.

    The find-then-insert runs under the same advisory lock POST /recipes
    holds (``maker-recipe:{org}:{template}``), so a concurrent create
    cannot slip a default in between the lookup and the insert — without
    the lock two such inserts died on ``uq_recipe_org_template_name``
    (both rows carry the template's name, so the (org, template, name)
    unique constraint fires; the partial default index could not reject
    them while no default existed). The row is
    built directly, not through ``RecipeCreate``, because nothing in it is
    user input to validate: the name is the template's, the quantity is
    legacy-fixed at 1, and ``is_default=True`` is this function's contract.
    A template name may run to 255 characters and a recipe name holds 200,
    so the template's name is cut to fit: the recipe is a default label the
    reader can rename, and refusing a move over it would be the wrong
    trade. When recipes exist
    but none is default (a state the app cannot reach on its own), the
    insert becomes the default the template was missing — that is the
    guarantee, not a side effect.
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

    *recipe_id* names the recipe; without it, the product's default recipe —
    the one the explosion walks for a sub-assembly. A product with variants
    has a recipe for each, and keyed by the product alone the answer was all
    of them in one list: the tree on one variant's page showed the other
    variants' ingredients as its own. A *recipe_id* of another product
    answers nothing.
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
    """Return {parent_template_id: line_count} for templates that have a BOM.

    Templates with no lines are omitted. Used by the batched /bom/summary
    endpoint for product-list badges (no N+1 queries).
    """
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
    """List recipes: (parent_template_id, line_count) per parent with a BOM.

    Names are resolved by the caller via CoreAPI (services must not import
    Core models).
    """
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
    """Return recipes that consume ``child_template_id``.

    Reverse BOM edge via ``maker_bom_lines.child_template_id`` JOIN
    ``maker_recipes`` — direct usage only, no recursion (a cycle in the BOM
    graph therefore cannot confuse the result; each edge is reported once).
    Returns ``(recipe_id, recipe_name, output_template_id, qty_per_batch,
    unit)`` sorted by recipe name. Names of the outputs are resolved by the
    caller via CoreAPI (services must not import Core models).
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

    ``parent_template_id`` is a denormalised copy of
    ``recipe.output_template_id`` kept for legacy API compatibility. A
    divergence would silently corrupt the legacy ``/bom`` endpoints and the
    multi-level explode, so every line write validates the pair before
    flush.

    Defensive, not a refusal: its only caller (``bom_tree.move_line``) passes
    the recipe ``get_or_create_default_recipe`` just resolved *for* that
    parent, so the pair matches by construction and a reader cannot reach
    this raise. It therefore keeps a plain ``ValueError`` and speaks in the
    module's identifiers rather than in a reader's language.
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
    """Walk the descendant graph from ``child_id``; raise if ``parent_id`` is reachable.

    Descendants are resolved via default recipes (template-walk). Adding an
    edge parent → child must not make ``parent`` its own descendant.
    """
    visited: set[UUID] = set()
    stack: list[UUID] = [child_id]
    while stack:
        cur = stack.pop()
        if cur in visited:
            continue
        if cur == parent_id:
            # This refusal surfaces under the composition form's error slot,
            # like its self-reference sibling in the recipe service — the
            # keyed rejection carries the glossary's spelling of the module
            # noun (BOM, per docs/MODULE_NAMES.md) into every language.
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

    A line naming a sub-assembly is written in its own unit, and the child
    recipe counts what it yields in another: 2 kg of a starter whose batch is
    1000 g is two batches, not a five-hundredth of one.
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
        """The units of a walk over a warmed cache: every sub-assembly at once."""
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

        A line naming no unit is counted in the ingredient's stock unit, and so
        is a yield that names none. A pair with no bridge passes as written.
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

    Uses the default recipe for *template_id*. Cycles raise ``ValueError``.
    Depth is bounded to ``_MAX_DEPTH`` levels.

    Batch math: per-line
    ``effective_qty = qty * qty_per_batch * (1 + yield_loss_pct/100) / recipe.batch_yield_qty``,
    the division last so a need that is exact stays exact.
    For migrated recipes (yield=1) the result is identical to the legacy
    per-unit formula.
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

    The unit a line is written in is not decoration: a line saying 500 g
    against stock kept in kilograms is 0.5 of the stock's unit, and consuming
    the bare 500 takes half a tonne. Availability already reads it (through
    ``explode_by_recipe_with_uom``); consumption has to read it too, and only
    the by-recipe path offered it.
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

    The cost-breakdown endpoint takes ``recipe_id`` straight from the query
    string, so an id this organization does not have is a refusal a reader
    reaches by editing a URL — it answers with the module's own sentence for
    a missing recipe, the same one ``create_order`` uses.
    """
    result = await db.execute(
        select(MakerRecipe).where(
            MakerRecipe.id == recipe_id,
            MakerRecipe.organization_id == organization_id,
        )
    )
    recipe = result.scalar_one_or_none()
    if recipe is None:
        raise ServiceRejectionError('production_recipe_not_found', recipe_id=recipe_id)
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
    """Like ``explode_by_recipe`` but keeps each leaf's line ``uom_id``.

    Availability checks need the structural UoM of the line that produced a
    leaf — including leaves reached through nested sub-assemblies — to convert
    stock units correctly. *formula* is exploded in the recipe's place: what a
    run from ingredients takes (``ingredient_run.entered_formula``).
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

    The child recipes are resolved once, so a caller that asks for many
    quantities — the search for how many batches the shelf supports — pays
    for the walk only, not for a round of lookups per question.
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

    The per-recipe exploder pays a recipe read, a lines load and a
    child-recipe lookup per call — the price of one order's check, but a
    page of drafts with a recipe each turned it into a round-trip per row.
    Here the page's recipes arrive in one select and the shared child
    cache is warmed a level at a time for the whole set, so the cost grows
    with the page's depth, not its row count. Each plan is exploded at its
    own quantity, as ``explode_by_recipe_with_uom`` would: a sub-assembly's
    per-batch need is not exact when its yield does not divide it, so a
    need scaled from a one-batch explosion would carry that noise. A plan
    whose recipe this organization does not have gets no entry.

    A plan is ``(recipe, output quantity, stock scope)``; *pools* maps a scope
    to the stock an intermediate is taken from, and each plan spends its own
    fork of it — the plans of a page are independent questions, not one run.
    *formulas* are plans that name no stored recipe, by the id the plan names
    them by (``ingredient_run.entered_formula``).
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

    # A child resolved for one recipe serves every recipe that names it,
    # and a resolved absence is remembered too.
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

    ``has_recipe`` says the ingredient is itself made by a recipe — a
    sub-assembly the run takes from the shelf, or from a run of its own.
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

    Where an explosion walks a sub-assembly down to its raw materials, this
    stops at it: a planner asking what a week of runs needs wants "dough",
    and the dough's flour is the question of the run that makes the dough,
    planned or still to plan. A line marked make-fresh is the exception: the
    run makes that sub-assembly itself and never takes it from the shelf (as
    the explosion does), so its own ingredients stand in its place, by the
    same rule one level down. The scaling is the explosion's (yield loss and
    batch yield included). The recipes and the children's default recipes are
    read once for the whole list; a plan whose recipe the organization does
    not have answers ``None`` in its place. *formulas* are plans that name no
    stored recipe, by the id the plan names them by.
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

    With a *pool*, an ingredient that has a recipe of its own is taken from
    its stock first: what the shelf covers is a leaf at that ingredient, and
    only the rest is exploded through its recipe. A line marked ``make_fresh``
    never asks the pool. Without a pool every sub-assembly is exploded whole,
    as the catalogue's formula cost reads it.

    Each leaf carries the unit its line is written in — the line's own id, or
    the unit its free text names (``line_unit_id``) — so a shelf and a run
    read the same unit the check did.
    """
    # Depth is reachable: nothing bounds nesting on the write side (unlike
    # cycles, which ``ensure_no_cycle`` refuses at every door), so a chain
    # built past the limit refuses in the reader's language here and in
    # ``bom_tree.get_tree``.
    if depth > _MAX_DEPTH:
        raise ServiceRejectionError('bom_depth_exceeded', max_depth=_MAX_DEPTH)
    units = _units if _units is not None else _ExplosionUnits(db, organization_id)
    seen = _seen if _seen is not None else set()
    if recipe.output_template_id in seen:
        # Defensive: a persisted cycle (which no write path can create)
        # would land here, and no reader should ever see it — the literal
        # names the input data, not a person's action.
        raise ServiceRejectionError(
            'bom_cycle_detected', template_id=recipe.output_template_id
        )
    seen_with_self = seen | {recipe.output_template_id}

    # Fetch every child's default recipe for this level in one query —
    # a query per sibling line made explosion cost grow with the number
    # of lines instead of the number of levels. A batch caller passes a
    # shared cache instead, so the page resolves a child once for all
    # recipes that name it.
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
        # The division by the batch yield comes last: planned 5 of a recipe
        # yielding 3 at 3 per batch is 5 * 3 / 3 = 5, where 5 / 3 * 3 is
        # 5.000000000000000000000000001 and reads as a shortage against
        # exactly five on the shelf.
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
                # Sub-assembly with no ingredients — treat as leaf.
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

    A line is read in the unit ``_explode_recipe`` named for it: its own id,
    or the unit its free text names. A line with no unit id and no text is a
    bare number counted in its ingredient's unit — how every product predating
    units is written — and a product whose card names no unit passes through
    as it stands.

    A pair that cannot be converted (grams against pieces, with nothing saying
    what a piece weighs) passes through, because the availability check
    reaches that conclusion first and refuses the run; ``unit_reads_as_stock``
    and the save guard give the same answer. Text naming no unit at all is left
    with the number it was written beside, so no reader shows it as the stock
    unit; the run refuses it too. Converting here would be inventing a ratio.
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
    ingredient's stock unit's and it is asked of everything the run takes of
    that ingredient in pieces, so two halves reached by two lines are one;
    what is added goes on the last of them, in the unit that one is written
    in.

    A line written in a measure — grams, millilitres — is a share of the
    pack, read through what the product says one pack weighs or holds; the
    recipe divides that pack, so its share is taken and not a whole one. An
    ingredient with a line that cannot be read in its stock unit is left as
    written: the availability check refuses it. *uoms* must hold the stock
    units and the lines' own.

    This is what a run takes. The catalogue's cost of a formula is not
    rounded: a unit's share of a sachet is a share of its price.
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
            # The line crosses the measure into the pack: it is a share, not
            # a piece, and takes no rounding.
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
    """The unit conversion ``_in_stock_units`` performs, over shared caches.

    Split out so a batch of recipes can load the unit catalogue and the
    ingredient templates once instead of once per recipe.
    """
    converted: list[tuple[UUID, Decimal, str]] = []
    for child_id, qty, unit, line_uom_id in flat:
        template = templates.get(child_id)
        stock_uom_id = template.uom_id if template else None
        if line_uom_id is None and stock_uom_id is not None:
            if (unit or '').strip():
                # Text naming a unit the catalogue does not hold: the number
                # means nothing the shelf can take, so it keeps the label it
                # was written with (the availability check refuses the run).
                converted.append((child_id, qty, unit))
                continue
            # A bare number is counted in its ingredient's unit: that is the
            # number its stock move takes off the shelf, so that is the unit
            # it is labelled with.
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
        # The unit travels with the number: an order line saying "0.5" under a
        # heading of "g" would be the same lie in a smaller font.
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

    A catalogue page of never-run recipes shares its lookups: the child-recipe map
    is warmed a level at a time for the whole page, and the unit and template
    catalogues load once for the union of the batch's leaves, so the page's query
    count does not grow with its size.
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

    Warming only the page's own lines left each deeper level to the walk,
    which met it one recipe at a time: a page of three-level formulas with
    different intermediates paid a query per recipe per level. Walking the
    whole page breadth-first asks once per level for every child not yet
    resolved, so the walk that follows never reaches the database. A
    resolved absence is recorded too, so a leaf is not asked about again.
    Already-resolved children are skipped, so a persisted cycle ends the
    loop here and is refused by the walk with its own message. The levels
    stop where the walk refuses, one past ``_MAX_DEPTH``: a chain built
    deeper than that would otherwise be fetched to its end before the walk
    turned it away.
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

    First time a child template is met its lookup runs (one query for every
    still-unresolved sibling); from then on the cached answer — a recipe or
    a resolved ``None`` — serves the whole batch.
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

    The conversion happens inside the explosion, so no caller has to remember it.
    The cost preview, the per-ingredient breakdown and consumption all read the
    same stock unit, so they agree about the same run.

    *whole* answers for a run: an ingredient counted in whole pieces is taken
    whole (:func:`whole_pieces`).

    One entry point, so the question "in what unit is this number" has one
    answer for everything downstream of a formula.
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
