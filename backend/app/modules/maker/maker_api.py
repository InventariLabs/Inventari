"""Public Cross-Module API for the maker module.

Other modules (e.g. recipes → "make this recipe") can call these methods
to query BOMs and cost without importing maker internals. All methods
work when the maker module is disabled (they raise ``LookupError``/empty
data) so consumer modules don't need to guard every call.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Literal
from uuid import UUID

from sqlalchemy import ColumnElement, and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    BatchInputDTO,
    IncomingSupplyDTO,
    RecipeInputDTO,
    UserContextDTO,
    WorkItemDTO,
    WorkItemQueryDTO,
)
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api

from . import (
    bom_service,
    cost_breakdown,
    ingredient_run,
    labelling,
    module_data,
    production_service,
    recipe_service,
)
from ._schemas_breakdown import CostBreakdownResponse
from ._schemas_production import ProductionOrderCreate
from ._schemas_recipes import BoMLineCreateForRecipe, RecipeCreate
from .demand import DemandProvider, register_demand_provider
from .label_rules import LabelRulesProvider, register_label_rules
from .models import BoMLine, ProductionOrder, ProductionOrderLine, ProductionPortion


class MakerAPI:
    """Single public entry point for cross-module consumption of maker data.

    Mirrors the ``approvals_api`` / ``warehouse_api`` / ``purchase_orders_api``
    pattern (AGENTS.md §Cross-Module API): one public API per module, no
    internal model/service imports allowed in consumers.
    """

    async def list_bom_lines_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_id: UUID,
    ) -> list[BoMLine]:
        """The BOM lines of ``template_id``'s default recipe (ingredients only).

        The recipe a production run and a sub-assembly explode — not every
        variant's lines in one list.
        """
        return await bom_service.list_lines(db, organization_id, template_id)

    async def list_template_ids_with_bom_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
    ) -> list[UUID]:
        """Product templates in the organization that have at least one BOM line.

        The product list uses it to offer "has a formula" as a filter rather
        than only as a badge. Core cannot answer this — a formula is a maker
        concept — and the list is virtualised, so the answer has to arrive as a
        set of ids rather than row by row.
        """
        parents = await bom_service.list_parents(db, organization_id)
        return [template_id for template_id, _count in parents]

    async def planned_output_quantities_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_ids: list[UUID],
    ) -> dict[UUID, Decimal]:
        """What the runs not yet finished will still make of each product.

        A draft run and a started one put their output on the shelf as they
        finish, so what they plan and have not put there yet is on its way: a
        caller computing a shortage must not plan it a second time. A portion
        already on the shelf is stock and is taken off; a cancelled, reversed
        or completed run answers nothing. In the unit the run plans in, the
        product's stock unit.
        """
        planned: dict[UUID, Decimal] = {}
        for run in await self.planned_output_by_day_async(
            db, organization_id, template_ids
        ):
            if run.expected > 0:
                template_id = run.product_template_id
                planned[template_id] = (
                    planned.get(template_id, Decimal('0')) + run.expected
                )
        return planned

    async def planned_output_by_day_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_ids: list[UUID],
    ) -> list[IncomingSupplyDTO]:
        """The runs not yet finished that make these products, by product and day.

        One entry per draft or started run: the day it is planned for (empty
        when nobody gave one), what it plans to make and what of that already
        stands on the shelf as portions. Undated runs come after the dated
        ones of their product.
        """
        if not template_ids:
            return []
        return await _runs(
            db,
            organization_id,
            ProductionOrder.status.in_(('DRAFT', 'IN_PROGRESS')),
            ProductionOrder.output_template_id.in_(template_ids),
        )

    async def batch_outputs_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        batch_ids: list[UUID],
    ) -> list[IncomingSupplyDTO]:
        """What became of these runs, in any state.

        For a module that counts on a run's output and heard it moved, was
        cancelled or finished (``maker.batch_moved``, ``maker.batch_cancelled``,
        ``maker.batch_finished``): a finished run states what it made as
        ``arrived``. A run that is not the organization's is absent.
        """
        if not batch_ids:
            return []
        return await _runs(db, organization_id, ProductionOrder.id.in_(batch_ids))

    async def explode_bom_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_id: UUID,
        qty: Decimal,
    ) -> list[tuple[UUID, Decimal, str]]:
        """Flat-list of (child_template_id, effective_qty, unit) for ``qty`` units."""
        return await bom_service.explode(db, organization_id, template_id, qty)

    async def compute_total_cost_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_id: UUID,
        qty: Decimal,
    ) -> Decimal:
        """Whole cost of making ``qty`` units: ingredients, fixed costs and labour.

        The same figure :meth:`compute_unit_cost_async` divides by the quantity,
        so a unit cost times ``qty`` is this total. An ingredient with no rate
        adds nothing (``get_breakdown_async`` lists it); zero when nothing is
        rateable.
        """
        breakdown = await cost_breakdown.compute_breakdown(
            db, organization_id, template_id, qty
        )
        return breakdown.total_cost

    async def compute_unit_cost_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_id: UUID,
        planned_qty: Decimal,
    ) -> Decimal:
        """Whole cost per produced unit: ingredients, fixed costs and labour.

        The figure the recipe page and the price calculator quote; zero when
        ``planned_qty`` is zero or nothing is rateable.
        """
        if planned_qty <= 0:
            return Decimal('0')
        breakdown = await cost_breakdown.compute_breakdown(
            db, organization_id, template_id, planned_qty
        )
        return breakdown.unit_cost or Decimal('0')

    async def get_breakdown_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_id: UUID,
        qty: Decimal,
    ) -> CostBreakdownResponse:
        """Per-ingredient cost breakdown (read-only, no stock mutation)."""
        return await cost_breakdown.compute_breakdown(
            db, organization_id, template_id, qty
        )

    async def list_work_items_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        query: WorkItemQueryDTO,
    ) -> tuple[list[WorkItemDTO], int]:
        """Draft production runs planned for ``query.date_to`` or earlier, and
        every run that was started and is not finished.

        To do's provider for this module. A run with no planned day is not
        work for any particular day and stays out. Oldest day first;
        ``subject`` is the product to make and ``count`` the quantity
        planned. When ``query.done_since`` is set, the runs recorded since
        then come back as ``done`` with the quantity made.

        After them, the counts the runs recorded after the fact asked for:
        see ``_shortfall_counts``.
        """
        from sqlalchemy import or_

        planned = and_(
            ProductionOrder.status == 'DRAFT',
            ProductionOrder.production_date.is_not(None),
            ProductionOrder.production_date <= query.date_to,
        )
        # A run that was started is work until it is finished, whatever day
        # it was planned for.
        wanted = or_(planned, ProductionOrder.status == 'IN_PROGRESS')
        if query.done_since is not None:
            wanted = or_(
                wanted,
                and_(
                    ProductionOrder.status == 'COMPLETED',
                    ProductionOrder.completed_at >= query.done_since,
                ),
            )
        due = (ProductionOrder.organization_id == organization_id, wanted)
        total = (
            await db.scalar(
                select(func.count()).select_from(ProductionOrder).where(*due)
            )
        ) or 0
        orders = (
            (
                await db.execute(
                    select(ProductionOrder)
                    .where(*due)
                    .order_by(ProductionOrder.production_date, ProductionOrder.number)
                    .limit(query.limit)
                )
            )
            .scalars()
            .all()
        )
        # A quantity of goods is meaningless without its measure.
        symbols = (
            {
                uom.id: uom.symbol
                for uom in await core_api.uoms.list_for_org_async(db, organization_id)
            }
            if orders
            else {}
        )
        runs = [
            WorkItemDTO(
                kind='produce',
                source_kind='production_order',
                source_id=order.id,
                state=(
                    'done'
                    if order.status == 'COMPLETED'
                    else 'in_progress'
                    if order.status == 'IN_PROGRESS'
                    else 'todo'
                ),
                due_date=order.production_date,
                number=order.number,
                subject=order.output_template.name,
                count=order.actual_qty
                if order.status == 'COMPLETED' and order.actual_qty is not None
                else order.planned_qty,
                unit=(
                    symbols.get(order.output_template.uom_id)
                    if order.output_template.uom_id
                    else None
                ),
                next_action=None if order.status == 'COMPLETED' else 'produce',
                done_at=order.completed_at if order.status == 'COMPLETED' else None,
            )
            for order in orders
        ]
        counts = await _shortfall_counts(db, organization_id, query)
        return (runs + counts)[: query.limit], total + len(counts)

    async def complete_production_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        order_id: UUID,
        user: UserContextDTO,
        *,
        actual_qty: Decimal | None = None,
    ) -> ProductionOrder:
        """Execute a DRAFT production order (consume → produce → valuation).

        ``actual_qty``: real output quantity. Defaults to
        ``planned_qty`` when ``None``.
        """
        return await production_service.complete_production(
            db, organization_id, order_id, user, actual_qty=actual_qty
        )

    def register_label_rules(self, module: str, provider: LabelRulesProvider) -> None:
        """Say how your module's products are labelled.

        *provider* receives the session, the organization and a made
        product's template id, and answers a ``LabelRulesDTO`` — the order of
        the ingredient list, the recipe lines left off it, the statements
        added after it — or None for a product that is not yours. Production
        composes the label with it everywhere a label is composed: the recipe
        page, the printed label, ``label_text_async``. The provider is asked
        only while *module* is enabled for the organization; registering the
        same name again replaces it.
        """
        register_label_rules(module, provider)

    def register_demand_provider(self, module: str, provider: DemandProvider) -> None:
        """Tell production what *module* expects to be asked for on coming days.

        The planning screen lists it beside the planned runs. The provider is asked
        only while its module is enabled for the organization.
        """
        register_demand_provider(module, provider)

    async def create_recipe_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        user: UserContextDTO,
        recipe: RecipeInputDTO,
    ) -> UUID:
        """Create a recipe with its ingredient lines; the id of the recipe.

        The same service the recipe screen uses, so a line is refused on the
        same grounds (a product that is not the organization's, a unit that
        does not convert, an ingredient listed twice, a loop) and a refusal
        leaves no recipe behind. The module's own fields in each
        ``meta_data`` are kept under its name (:meth:`set_module_data_async`).
        Flushes; the caller's transaction commits.
        """
        created = await recipe_service.create_recipe(
            db,
            organization_id,
            RecipeCreate(
                output_template_id=recipe.output_template_id,
                name=recipe.name,
                batch_yield_qty=recipe.batch_yield_qty,
                batch_yield_uom_id=recipe.batch_yield_uom_id,
                expected_loss_pct=recipe.expected_loss_pct,
                is_default=recipe.is_default,
                lines=[
                    BoMLineCreateForRecipe(
                        **line.model_dump(exclude={'meta_data'}),
                    )
                    for line in recipe.lines
                ],
            ),
            user,
        )
        for module, values in recipe.meta_data.items():
            await module_data.set_module_data_async(
                db, organization_id, 'recipe', created.id, module, values
            )
        written = {line.child_template_id: line.id for line in created.lines}
        for line in recipe.lines:
            for module, values in line.meta_data.items():
                await module_data.set_module_data_async(
                    db,
                    organization_id,
                    'recipe_line',
                    written[line.child_template_id],
                    module,
                    values,
                )
        return created.id

    async def create_batch_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        user: UserContextDTO,
        batch: BatchInputDTO,
    ) -> UUID:
        """Create a batch (a draft production run); the id of the batch.

        Sized by ``planned_qty`` of the product, or by ``base``: the recipe
        is scaled so that ingredient is as much as stated and the other lines
        follow (``ingredient_run.stated_from_base``). Checked as the screen
        checks a draft, the organization's shortage strategy included: a
        shortage the strategy warns about is raised as the screen's warning
        unless ``confirm_shortage`` answers it. Starting and finishing the
        batch stay production's — a module never posts stock itself.
        Flushes; the caller's transaction commits.
        """
        from_ingredients = None
        if batch.base is not None:
            recipe = (
                await recipe_service.get_recipe(db, organization_id, batch.recipe_id)
                if batch.recipe_id is not None
                else await bom_service.find_default_recipe(
                    db, organization_id, batch.output_template_id
                )
            )
            if recipe is None:
                raise ServiceRejectionError('production_no_recipe')
            from_ingredients = await ingredient_run.stated_from_base(
                db,
                organization_id,
                recipe,
                batch.base.template_id,
                batch.base.qty,
                batch.base.uom_id,
            )
        created = await production_service.create_order(
            db,
            organization_id,
            ProductionOrderCreate(
                output_template_id=batch.output_template_id,
                recipe_id=batch.recipe_id,
                planned_qty=batch.planned_qty,
                from_ingredients=from_ingredients,
                output_location_id=batch.output_location_id,
                production_date=batch.production_date,
                notes=batch.notes,
                output_lot_name=batch.output_lot_name,
                confirm_shortage=batch.confirm_shortage,
            ),
            user,
        )
        for module, values in batch.meta_data.items():
            await module_data.set_module_data_async(
                db, organization_id, 'batch', created.id, module, values
            )
        return created.id

    async def set_module_data_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        kind: module_data.DataKind,
        record_id: UUID,
        module: str,
        values: dict[str, object],
    ) -> None:
        """Keep your module's own fields on a recipe, a recipe line or a batch.

        *kind* is ``'recipe'``, ``'recipe_line'`` or ``'batch'``. The fields
        are stored under *module* in the record's ``meta_data``, replacing
        what the module kept there before; empty *values* remove the key.
        Other modules' keys stay as they are, and production gains no table.
        Flushes; the caller's transaction commits.
        """
        await module_data.set_module_data_async(
            db, organization_id, kind, record_id, module, values
        )

    async def get_module_data_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        kind: module_data.DataKind,
        record_id: UUID,
        module: str,
    ) -> dict[str, object]:
        """What your module kept on the record; empty when it kept nothing.

        The recipe, line and batch reads of the REST API carry every module's
        fields in ``meta_data`` too.
        """
        return await module_data.get_module_data_async(
            db, organization_id, kind, record_id, module
        )

    async def label_text_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_id: UUID,
        lang: str,
        lot_id: UUID | None = None,
    ) -> str | None:
        """A made product's ingredient list and allergens, as a label prints them.

        Computed in *lang*, allergens in capitals, from the formula the runs
        that filled the batch *lot_id* used, else from the product's default
        (``labelling.compose_for_label_async``). None for a product nobody
        makes, for a batch two formulas filled, and while the module is off:
        a label printed then carries no list rather than one computed from a
        formula nobody is looking after.
        """
        if not await core_api.organizations.is_module_enabled_async(
            db, organization_id, 'maker'
        ):
            return None
        composition = await labelling.compose_for_label_async(
            db, organization_id, template_id, lot_id
        )
        return None if composition is None else labelling.label_text(composition, lang)


_RUN_STATES: dict[str, Literal['open', 'done']] = {
    'DRAFT': 'open',
    'IN_PROGRESS': 'open',
    'COMPLETED': 'done',
}


async def _runs(
    db: AsyncSession, organization_id: UUID, *conditions: ColumnElement[bool]
) -> list[IncomingSupplyDTO]:
    made = (
        select(func.coalesce(func.sum(ProductionPortion.qty), 0))
        .where(ProductionPortion.production_order_id == ProductionOrder.id)
        .scalar_subquery()
    )
    rows = await db.execute(
        select(
            ProductionOrder.id,
            ProductionOrder.number,
            ProductionOrder.output_template_id,
            ProductionOrder.production_date,
            ProductionOrder.status,
            ProductionOrder.planned_qty,
            ProductionOrder.actual_qty,
            ProductionOrder.output_storage_location_id,
            made,
        )
        .where(ProductionOrder.organization_id == organization_id, *conditions)
        .order_by(
            ProductionOrder.output_template_id,
            ProductionOrder.production_date.asc().nulls_last(),
            ProductionOrder.number,
            ProductionOrder.id,
        )
    )
    runs = []
    for row in rows.all():
        state = _RUN_STATES.get(row.status, 'cancelled')
        arrived = row[-1]
        if state == 'done' and row.actual_qty is not None:
            arrived = row.actual_qty
        runs.append(
            IncomingSupplyDTO(
                source_id=row.id,
                group_id=row.id,
                number=row.number,
                product_template_id=row.output_template_id,
                day=row.production_date,
                state=state,
                planned=Decimal(str(row.planned_qty)),
                arrived=Decimal(str(arrived or 0)),
                location_id=row.output_storage_location_id,
            )
        )
    return runs


async def _shortfall_counts(
    db: AsyncSession,
    organization_id: UUID,
    query: WorkItemQueryDTO,
) -> list[WorkItemDTO]:
    """A count for each ingredient a run recorded after the fact found short.

    The run used goods the records did not hold, so the records are wrong
    where the ingredient is kept: that location is due a count — the
    location the line drew from, or the run's own output location when it
    drew nothing. The task stands until a count of that location closes after
    the run (then it is ``done``, returned only when asked for), and only
    while the stock takes module is on: without it there is nowhere to count.
    ``subject`` is the ingredient, ``number`` the run, ``count`` the shortfall.
    """
    from app.core.public_api import core_api

    if not await core_api.organizations.is_module_enabled_async(
        db, organization_id, 'stock_takes'
    ):
        return []
    from app.modules.stock_takes.stock_takes_api import stock_takes_api

    rows = (
        await db.execute(
            select(ProductionOrderLine, ProductionOrder)
            .join(
                ProductionOrder,
                ProductionOrderLine.production_order_id == ProductionOrder.id,
            )
            .where(
                ProductionOrder.organization_id == organization_id,
                ProductionOrder.status == 'COMPLETED',
                ProductionOrderLine.shortfall_qty > 0,
            )
            .order_by(ProductionOrder.completed_at)
        )
    ).all()
    if not rows:
        return []
    location_ids = {
        line.source_storage_location_id or order.output_storage_location_id
        for line, order in rows
    }
    storages = {
        storage.id: storage
        for location_id in location_ids
        if (
            storage := await core_api.locations.get_async(
                db, organization_id, location_id
            )
        )
        is not None
    }
    counted = await stock_takes_api.last_counted_async(
        db, organization_id, list(storages.values())
    )
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, list({line.child_template_id for line, _ in rows})
    )
    tasks: list[WorkItemDTO] = []
    for line, order in rows:
        location_id = (
            line.source_storage_location_id or order.output_storage_location_id
        )
        counted_at = counted.get(location_id)
        recounted = (
            counted_at is not None
            and order.completed_at is not None
            and counted_at >= order.completed_at
        )
        if recounted and (
            query.done_since is None
            or counted_at is None
            or counted_at < query.done_since
        ):
            continue
        if (
            not recounted
            and order.production_date
            and order.production_date > query.date_to
        ):
            continue
        template = templates.get(line.child_template_id)
        storage = storages.get(location_id)
        tasks.append(
            WorkItemDTO(
                kind='count',
                source_kind='production_shortfall',
                source_id=line.id,
                state='done' if recounted else 'todo',
                due_date=order.production_date,
                number=order.number,
                subject=template.name if template else None,
                place=storage.name if storage else None,
                place_id=location_id,
                count=line.shortfall_qty,
                next_action=None if recounted else 'count',
                action_href=None
                if recounted
                else f'/inventory/stock-takes/count?location={location_id}',
            )
        )
    return tasks


maker_api = MakerAPI()
