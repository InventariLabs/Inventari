"""Public cross-module API of the maker module.

Other modules query BOMs and costs and register their label rules and demand
here, without importing maker internals. Nothing here raises because the module
is disabled for the organization, so a caller needs no guard.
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
    """The one entry point other modules may import from maker."""

    async def list_bom_lines_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_id: UUID,
    ) -> list[BoMLine]:
        """The lines of the product's default recipe, not of every variant.

        It is the recipe a production run and a sub-assembly explode.
        """
        return await bom_service.list_lines(db, organization_id, template_id)

    async def list_template_ids_with_bom_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
    ) -> list[UUID]:
        """Product templates in the organization that have at least one BOM line.

        For the product list's "has a formula" filter. The list is virtualised,
        so the answer has to arrive as a set of ids.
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

        Counts draft and started runs, in the product's stock unit. A caller
        computing a shortage must not plan this output a second time. A portion
        already on the shelf is stock and is taken off.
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
        """The draft and started runs that make these products, by product and day.

        Each says what it plans and what of that already stands on the shelf as
        portions; its day is empty when nobody gave one. Undated runs come after
        the dated ones of their product.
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

        For a module that counts on a run's output and heard it moved
        (``maker.batch_moved``, ``maker.batch_cancelled``,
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

        :meth:`compute_unit_cost_async` divides this figure by the quantity. An
        ingredient with no rate adds nothing (``get_breakdown_async`` lists it);
        zero when nothing is rateable.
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
        """To do's provider for this module.

        Draft runs planned for ``query.date_to`` or earlier and every run in
        progress, oldest day first; a run with no planned day is no particular
        day's work and stays out. ``subject`` is the product to make and
        ``count`` the quantity planned. With ``query.done_since`` set, the runs
        completed since then come back as ``done`` with the quantity made.

        The counts of ``_shortfall_counts`` follow them.
        """
        from sqlalchemy import or_

        planned = and_(
            ProductionOrder.status == 'DRAFT',
            ProductionOrder.production_date.is_not(None),
            ProductionOrder.production_date <= query.date_to,
        )
        # A started run is work until it is finished, whatever its day.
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

        ``actual_qty`` is what really came out, ``planned_qty`` when None.
        """
        return await production_service.complete_production(
            db, organization_id, order_id, user, actual_qty=actual_qty
        )

    def register_label_rules(self, module: str, provider: LabelRulesProvider) -> None:
        """Say how your module's products are labelled.

        *provider* receives the session, the organization and a made product's
        template id, and answers a ``LabelRulesDTO``, or None for a product that
        is not yours. Its rules apply everywhere a label is composed. It is
        asked only while *module* is enabled for the organization; registering
        the same name again replaces it.
        """
        register_label_rules(module, provider)

    def register_demand_provider(self, module: str, provider: DemandProvider) -> None:
        """Tell production what *module* expects to be asked for on coming days.

        The planning screen lists it beside the planned runs. The provider is
        asked only while *module* is enabled for the organization.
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

        The recipe screen's own service: a line is refused on the same grounds
        (a product that is not the organization's, a unit that does not convert,
        an ingredient listed twice, a loop) and a refusal leaves no recipe
        behind. Each ``meta_data`` is kept under its module's name
        (:meth:`set_module_data_async`). Flushes; the caller commits.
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

        Sized by ``planned_qty`` of the product, or by ``base``: the recipe is
        scaled so that ingredient is as much as stated and the other lines
        follow. Checked as the screen checks a draft: a shortage the
        organization's strategy warns about is raised unless
        ``confirm_shortage`` answers it. Starting and finishing the batch stay
        production's, since a module never posts stock itself. Flushes; the
        caller commits.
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

        The fields are stored under *module* in the record's ``meta_data``,
        replacing what the module kept there; empty *values* remove the key.
        Other modules' keys stay as they are. Flushes; the caller commits.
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

        The REST reads of a recipe, a line and a batch carry every module's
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

        Composed in *lang*, allergens in capitals, from the formula the runs
        that filled the batch *lot_id* used, else from the product's default
        (``labelling.compose_for_label_async``). None for a product nobody
        makes, for a batch two formulas filled, for a formula with an ingredient
        it has no line for, and while the module is off, when nobody looks after
        the formula.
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
    """A count for each ingredient a run found short.

    A run recorded after the fact, or started short, used goods the records did
    not hold, so the records are wrong where the ingredient is kept, and that
    location is due a count: the one the line drew from, or the run's output
    location when it drew nothing. The task stands until a count of that
    location closes after the ingredients were taken (then it is ``done``,
    returned only when asked for), and only while the stock takes module is on.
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
                ProductionOrder.status.in_(('IN_PROGRESS', 'COMPLETED')),
                ProductionOrderLine.shortfall_qty > 0,
            )
            .order_by(
                func.coalesce(ProductionOrder.started_at, ProductionOrder.completed_at)
            )
        )
    ).all()
    if not rows:
        return []
    location_ids = {
        line.source_storage_location_id or order.output_storage_location_id
        for line, order in rows
    }
    storages = await core_api.locations.get_many_async(
        db, organization_id, location_ids
    )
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
        taken_at = order.started_at or order.completed_at
        recounted = (
            counted_at is not None and taken_at is not None and counted_at >= taken_at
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
                due_date=order.started_on or order.production_date,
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
