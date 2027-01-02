"""Recipe CRUD, catalog and module settings endpoints."""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    ProductTemplateDTO,
    SystemPermission,
    UserContextDTO,
)
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import (
    ConflictException,
    ForbiddenException,
    NotFoundException,
    UnprocessableException,
    map_service_errors,
)
from app.core.module_sdk import journal_config_change, record_settings
from app.core.modules import require_module
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_error_message

from . import (
    cost_rollup,
    missing_ingredients,
    processing_loss,
    production_service,
    recipe_service,
    stock_consumption,
)
from ._router_bom import _attach_child_names, _attach_unit_mismatch
from ._router_production import plan_draft_run
from ._schemas_bom import BoMLineRead
from ._schemas_production import ProductionOrderCreate
from ._schemas_recipes import (
    AvailabilityResponse,
    BoMLineCreateForRecipe,
    BoMLineUpdate,
    BridgeNewProduct,
    IngredientAvailabilityItem,
    IngredientPriceRead,
    IngredientPriceUpdate,
    MakerSettingsRead,
    MakerSettingsUpdate,
    RecipeBridgeRead,
    RecipeCatalogItem,
    RecipeCatalogResponse,
    RecipeCostLineCreate,
    RecipeCostLineRead,
    RecipeCostLineUpdate,
    RecipeCreate,
    RecipeFromCulinaryCreate,
    RecipeRead,
    RecipeUpdate,
    ShortagePurchaseOrderResponse,
)
from .exceptions import DuplicateBomLineError, RecipeInUseError
from .models import MakerRecipe

router = APIRouter(prefix='/recipes', tags=['maker'])


# ---------------------------------------------------------------------------
# Helper
# ---------------------------------------------------------------------------


async def _enrich_recipe_name(
    db: AsyncSession, org_id: UUID, recipe: MakerRecipe
) -> str | None:
    template = await core_api.product_templates.get_async(
        db, org_id, recipe.output_template_id
    )
    return template.name if template else None


async def _output_uom_symbol(
    db: AsyncSession, org_id: UUID, recipe: MakerRecipe
) -> str | None:
    """The unit a batch yield is counted in: the recipe's own, else the product's."""
    uom = await recipe_service.batch_yield_uom(
        db, org_id, recipe.output_template_id, recipe.batch_yield_uom_id
    )
    return uom.symbol if uom else None


async def _new_product(
    db: AsyncSession, org_id: UUID, data: BridgeNewProduct, user: UserContextDTO
) -> UUID:
    """A product created with the recipe, for an account that may create one."""
    if not user.has_permission(SystemPermission.ITEMS_WRITE):
        raise ForbiddenException(
            get_error_message('insufficient_permissions', get_current_lang())
        )
    product = await core_api.product_templates.create_async(
        db, org_id, data.name, uom_id=data.uom_id, user_id=user.id
    )
    return product.id


async def _bridge_output(
    db: AsyncSession,
    org_id: UUID,
    data: RecipeFromCulinaryCreate,
    user: UserContextDTO,
) -> UUID:
    """The product the bridge's recipe makes, created here if it is a new one."""
    if data.new_output is not None:
        return await _new_product(db, org_id, data.new_output, user)
    assert data.output_template_id is not None  # the schema asks for one of two
    if not await core_api.product_templates.exists_for_org_async(
        db, org_id, data.output_template_id
    ):
        raise NotFoundException('output_template', get_current_lang())
    return data.output_template_id


async def _answer_missing(
    db: AsyncSession,
    org_id: UUID,
    recipe: MakerRecipe,
    data: RecipeFromCulinaryCreate,
    user: UserContextDTO,
) -> None:
    """Apply the answers, and refuse a run while nobody confirmed what is missing.

    The refusal names what the answers leave, also when that is nothing, so each
    answer can be checked before anything is saved.
    """
    had_missing = bool(recipe.missing_ingredients)
    for answer in data.missing_answers:
        if answer.line is None:
            await missing_ingredients.remove_async(
                db, org_id, recipe.id, answer.missing_id, user
            )
            continue
        new, child_id = answer.line.new_product, answer.line.child_template_id
        if new is not None:
            child_id = await _new_product(db, org_id, new, user)
        assert child_id is not None  # the schema asks for one of two
        line = BoMLineCreateForRecipe(
            child_template_id=child_id,
            **answer.line.model_dump(exclude={'child_template_id', 'new_product'}),
        )
        try:
            await missing_ingredients.link_async(
                db, org_id, recipe.id, answer.missing_id, line, user
            )
        except DuplicateBomLineError as exc:
            raise ConflictException('DUPLICATE_BOM_LINE', str(exc)) from exc
    if data.missing_answers:
        # The run reads the lines, and the new ones are not among those loaded.
        await db.refresh(recipe, ['lines'])
    if data.run is not None and had_missing and not data.confirm_missing:
        raise UnprocessableException(
            'missing_ingredients',
            get_error_message('bridge_missing_ingredients', get_current_lang()),
            details={
                'error': 'missing_ingredients',
                'missing_ingredients': recipe.missing_ingredients,
            },
        )


# ---------------------------------------------------------------------------
# Module settings
# ---------------------------------------------------------------------------

settings_router = APIRouter(prefix='/settings', tags=['maker'])


@settings_router.get('', response_model=MakerSettingsRead)
async def get_maker_settings(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> MakerSettingsRead:
    settings = await recipe_service.get_settings(db, org_id)
    return MakerSettingsRead.model_validate(settings)


@settings_router.patch(
    '',
    response_model=MakerSettingsRead,
    dependencies=[require_permission('maker:manage')],
)
async def update_maker_settings(
    data: MakerSettingsUpdate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> MakerSettingsRead:
    # Copied before the write: the service mutates this same row.
    before = record_settings(
        await recipe_service.get_settings(db, org_id, for_update=True)
    )
    settings = await recipe_service.update_settings(
        db,
        org_id,
        reference_direction=data.reference_direction,
        allow_overproduction=data.allow_overproduction,
        availability_check_scope=data.availability_check_scope,
        create_on_shortage_strategy=data.create_on_shortage_strategy,
        labor_hourly_rate=data.labor_hourly_rate,
    )
    await db.refresh(settings)
    # These settings are rules every production order is held to.
    await journal_config_change(
        db,
        org_id,
        current_user.id,
        module='maker',
        subject='settings',
        keys={
            'reference_direction',
            'allow_overproduction',
            'availability_check_scope',
            'create_on_shortage_strategy',
            'labor_hourly_rate',
        },
        before=before,
        after=settings,
    )
    return MakerSettingsRead.model_validate(settings)


# ---------------------------------------------------------------------------
# Catalog (GET /recipes)
# ---------------------------------------------------------------------------


@router.get('', response_model=RecipeCatalogResponse)
async def list_recipes(
    search: str | None = Query(None),
    output_template_id: UUID | None = Query(
        None, description='Only formulas producing this product'
    ),
    sort: str = Query('newest', pattern='^(newest|oldest|name)$'),
    # ``skip`` stays the wire name: the maker screens send it and the released
    # REST query has it. Everything below the router says ``offset``.
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RecipeCatalogResponse:
    """List all recipes in the org as catalog cards.

    ``output_template_id`` narrows the catalog to one product's formulas; a
    product can have several.
    """
    recipes, total = await recipe_service.list_catalog(
        db,
        org_id,
        search=search,
        output_template_id=output_template_id,
        sort=sort,
        offset=skip,
        limit=limit,
    )

    recipe_ids = [r.id for r in recipes]
    template_ids = list({r.output_template_id for r in recipes})

    templates = await core_api.product_templates.list_for_org_async(
        db, org_id, limit=10_000
    )
    template_names = {t.id: t.name for t in templates}
    template_uom_ids = {t.id: t.uom_id for t in templates}
    template_image_urls = {t.id: t.image_url for t in templates}
    uom_symbols = {
        uom.id: uom.symbol for uom in await core_api.uoms.list_for_org_async(db, org_id)
    }
    # One batched query, not one per row.
    template_stock = await stock_consumption.get_stock_totals(db, org_id, template_ids)

    last_costs = await recipe_service.get_last_unit_costs(db, org_id, recipe_ids)

    settings = await recipe_service.get_settings(db, org_id)
    reference_direction = settings.reference_direction

    ingredient_counts: dict[UUID, int] = {}
    if recipe_ids:
        from sqlalchemy import func
        from sqlalchemy import select as sa_select

        from .models import BoMLine

        count_rows = await db.execute(
            sa_select(BoMLine.recipe_id, func.count(BoMLine.id))
            .where(
                BoMLine.organization_id == org_id,
                BoMLine.recipe_id.in_(recipe_ids),
            )
            .group_by(BoMLine.recipe_id)
        )
        ingredient_counts = {row.recipe_id: row[1] for row in count_rows.all()}

    # Never-run recipes get today's estimate, batched for the page: a rollup per
    # row makes the query count grow with the page size.
    estimate_requests = [
        (recipe, recipe.batch_yield_qty)
        for recipe in recipes
        if last_costs.get(recipe.id) is None
        and ingredient_counts.get(recipe.id, 0) > 0
        and recipe.batch_yield_qty
    ]
    estimates = (
        await cost_rollup.compute_cost_rollups_for_recipes(
            db, org_id, estimate_requests
        )
        if estimate_requests
        else {}
    )

    def _yield_uom_symbol(recipe: MakerRecipe) -> str | None:
        uom_id = recipe.batch_yield_uom_id or template_uom_ids.get(
            recipe.output_template_id
        )
        return uom_symbols.get(uom_id) if uom_id else None

    def _stock_uom_symbol(recipe: MakerRecipe) -> str | None:
        uom_id = template_uom_ids.get(recipe.output_template_id)
        return uom_symbols.get(uom_id) if uom_id else None

    settings = await recipe_service.get_settings(db, org_id)
    items = []
    for recipe in recipes:
        last_run = last_costs.get(recipe.id)
        unit_cost = last_run.unit_cost if last_run else None
        uncosted = last_run.uncosted_ingredients if last_run else 0
        estimated_unit_cost = None
        estimated_uncosted = 0
        if last_run is None and ingredient_counts.get(recipe.id, 0) > 0:
            # The same figure the cost tab computes, so the two agree. A recipe
            # with a run keeps the run's figure instead, under its own label.
            rollup = estimates.get(recipe.id)
            # The cost of the batch, not of its ingredients: the price has to
            # cover the fixed lines and the labour too. A formula whose only
            # cost is its labour still has a number to show.
            batch_total = (
                rollup.total
                + cost_rollup.fixed_cost_per_batch(recipe)
                + cost_rollup.labour_cost_per_batch(recipe, settings.labor_hourly_rate)
                if rollup is not None
                else Decimal('0')
            )
            planned = processing_loss.planned_batch_yield(recipe)
            if planned and batch_total > 0:
                # Divided by the amount a run of one batch plans to make, to
                # four places like a run's own figure.
                estimated_unit_cost = (batch_total / planned).quantize(
                    Decimal('0.0001')
                )
                estimated_uncosted = rollup.unrated_count if rollup else 0
        result = None
        # A cost that left ingredients out overstates the margin by exactly what
        # it left out, so there is no result then.
        if (
            recipe.reference_price is not None
            and unit_cost is not None
            and not uncosted
        ):
            result = recipe.reference_price - unit_cost
        items.append(
            RecipeCatalogItem(
                id=recipe.id,
                output_template_id=recipe.output_template_id,
                name=recipe.name,
                output_template_name=template_names.get(recipe.output_template_id),
                output_template_image_url=template_image_urls.get(
                    recipe.output_template_id
                ),
                batch_yield_qty=recipe.batch_yield_qty,
                batch_yield_uom_symbol=_yield_uom_symbol(recipe),
                source_recipe_id=recipe.source_recipe_id,
                is_default=recipe.is_default,
                ingredient_count=ingredient_counts.get(recipe.id, 0),
                unit_cost=unit_cost,
                uncosted_ingredients=uncosted,
                last_run_overproduced=bool(last_run and last_run.overproduced),
                estimated_unit_cost=estimated_unit_cost,
                estimated_uncosted_ingredients=estimated_uncosted,
                reference_price=recipe.reference_price,
                result=result,
                reference_direction=reference_direction,
                stock_qty=template_stock.get(recipe.output_template_id),
                stock_uom_symbol=_stock_uom_symbol(recipe),
                last_produced_at=last_run.completed_at if last_run else None,
            )
        )

    return RecipeCatalogResponse.from_slice(
        items=items, offset=skip, limit=limit, total=total
    )


# ---------------------------------------------------------------------------
# Recipe CRUD
# ---------------------------------------------------------------------------


@router.post(
    '/{recipe_id}/shortages/purchase-order',
    response_model=ShortagePurchaseOrderResponse,
    dependencies=[
        Depends(require_module('purchase_orders')),
        require_permission('purchase_orders:write'),
    ],
)
async def order_recipe_shortages(
    recipe_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> ShortagePurchaseOrderResponse:
    """Raise a draft purchase order for one batch's missing ingredients.

    Purchasing must be on and the account able to write orders. No order is
    created when nothing is short or an open order already expects it.
    """
    return await production_service.create_shortage_purchase_order(
        db, org_id, recipe_id, current_user
    )


@router.put(
    '/ingredient-prices/{template_id}',
    response_model=IngredientPriceRead,
    dependencies=[require_permission('maker:manage')],
)
async def set_ingredient_price(
    template_id: UUID,
    data: IngredientPriceUpdate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> IngredientPriceRead:
    """Type the price of an ingredient the records do not price.

    The price belongs to the product, not to one formula. The estimate asks it
    last, after the cost layers (what the stock actually cost) and a supplier's
    quote.
    """
    from . import ingredient_prices

    # The price is a fact about the product, so the organization's journal gets
    # both sides, as for an edit of the template.
    before = await ingredient_prices.get_typed_price_async(db, org_id, template_id)
    price = await ingredient_prices.set_typed_price_async(
        db, org_id, template_id, data.unit_price
    )
    template = await core_api.product_templates.get_async(db, org_id, template_id)
    # A price without its currency and unit says nothing in the journal.
    org = await core_api.organizations.get_async(db, org_id)
    uom = (
        await core_api.uoms.get_async(db, template.uom_id, org_id)
        if template is not None and template.uom_id is not None
        else None
    )
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=current_user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.PRODUCT_TEMPLATE,
        target_id=template_id,
        snapshot={
            'name': template.name if template else None,
            'typed_unit_price_before': str(before) if before is not None else None,
            'typed_unit_price_after': str(price) if price is not None else None,
            'price_currency': org.currency if org else None,
            'price_unit': uom.symbol if uom else None,
        },
    )
    return IngredientPriceRead(product_template_id=template_id, unit_price=price)


def _line_price(
    material: cost_rollup.CostRollup | None, template_id: UUID
) -> dict[str, object]:
    """What the estimate priced an ingredient line with, for its card.

    The explosion goes through an ingredient that has a recipe of its own, so
    such a line has no rate: its cost is that recipe's ingredients.
    """
    if material is None:
        return {}
    estimate = material.estimates.get(template_id)
    if estimate is None:
        return {'price_source': 'recipe'}
    return {
        'price_source': estimate.source,
        'used_unit_price': estimate.unit_cost,
        # The layers and a supplier's quote answer before the typed price, so
        # the card has to say whether the typed one was used.
        'typed_unit_price_in_use': estimate.source == 'typed',
    }


def _product_units(product: ProductTemplateDTO | None) -> dict[str, object]:
    """The units an ingredient's line can be read in, from its product's card."""
    if product is None:
        return {}
    measures = (
        (product.weight_value, product.weight_uom_id),
        (product.volume_value, product.volume_uom_id),
    )
    return {
        'stock_uom_id': product.uom_id,
        'measure_uom_ids': [uom_id for value, uom_id in measures if value and uom_id],
    }


@router.get('/{recipe_id}', response_model=RecipeRead)
async def get_recipe(
    recipe_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RecipeRead:
    recipe = await recipe_service.get_recipe(db, org_id, recipe_id)
    if recipe is None:
        raise NotFoundException('maker_recipe', get_current_lang())
    name = await _enrich_recipe_name(db, org_id, recipe)

    lines = list(recipe.lines)
    cost_lines = list(recipe.cost_lines)
    await _attach_child_names(db, org_id, lines)
    products = await _attach_unit_mismatch(db, org_id, lines)
    # The typed price is not an attribute of the ORM row, so the read is built
    # rather than stamped on the instance.
    from .ingredient_prices import typed_rates_async

    typed_prices = await typed_rates_async(
        db, org_id, [line.child_template_id for line in lines]
    )

    # Per unit of output, None without a BOM. The fixed lines and the labour
    # belong in it: without them it understates every price set against it.
    settings = await recipe_service.get_settings(db, org_id)
    labour_cost = cost_rollup.labour_cost_per_batch(recipe, settings.labor_hourly_rate)
    estimated_unit_cost = None
    material = None
    if lines:
        material = await cost_rollup.compute_cost_rollup(
            db,
            org_id,
            recipe.output_template_id,
            recipe.batch_yield_qty,
            recipe_id=recipe.id,
        )
        batch_total = (
            material.total + cost_rollup.fixed_cost_per_batch(recipe) + labour_cost
        )
        planned = processing_loss.planned_batch_yield(recipe)
        if planned > 0:
            estimated_unit_cost = batch_total / planned

    line_reads = [
        BoMLineRead.model_validate(line).model_copy(
            update={
                'typed_unit_price': typed_prices.get(line.child_template_id),
                **_product_units(products.get(line.child_template_id)),
                **_line_price(material, line.child_template_id),
            }
        )
        for line in lines
    ]

    data = {
        k: v
        for k, v in recipe.__dict__.items()
        if not k.startswith('_') and k not in ('lines', 'cost_lines')
    }
    (
        batch_weight_g,
        implied_loss_pct,
        loss_leaves_out,
    ) = await processing_loss.implied_loss(db, org_id, recipe)
    return RecipeRead(
        **data,
        output_template_name=name,
        batch_yield_uom_symbol=await _output_uom_symbol(db, org_id, recipe),
        lines=line_reads,
        cost_lines=cost_lines,
        labour_cost=labour_cost,
        estimated_unit_cost=estimated_unit_cost,
        batch_weight_g=batch_weight_g,
        implied_loss_pct=implied_loss_pct,
        loss_leaves_out=loss_leaves_out,
    )


@router.post(
    '/from-recipe',
    response_model=RecipeBridgeRead,
    status_code=201,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def create_recipe_from_culinary(
    data: RecipeFromCulinaryCreate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RecipeBridgeRead:
    """Create a maker recipe as a frozen snapshot of a culinary recipe.

    With a ``run``, the recipe, the products typed as new (``items:write``), the
    ``missing_answers`` and the draft run are saved together or not at all. A
    recipe with missing ingredients answers 422 ``missing_ingredients`` with
    those left after the answers until ``confirm_missing`` is sent. A run short
    of stock is refused as ``POST /production/orders`` refuses it.

    404 when the culinary recipe does not exist in this organization, or the
    recipes module is disabled.
    """
    output_template_id = await _bridge_output(db, org_id, data, current_user)

    try:
        recipe, created = await recipe_service.create_recipe_from_culinary(
            db, org_id, output_template_id, data, current_user
        )
    except IntegrityError as exc:
        raise ConflictException(
            'RECIPE_NAME_TAKEN',
            get_error_message('recipe_name_taken', get_current_lang()),
        ) from exc

    await _answer_missing(db, org_id, recipe, data, current_user)

    order_id = None
    if data.run is not None:
        order = await plan_draft_run(
            db,
            org_id,
            ProductionOrderCreate(
                output_template_id=output_template_id,
                recipe_id=recipe.id,
                **data.run.model_dump(),
            ),
            current_user,
        )
        order_id = order.id

    await db.refresh(recipe)
    name = await _enrich_recipe_name(db, org_id, recipe)
    # As the recipe read does: a line the stock cannot be read in says so.
    await _attach_unit_mismatch(db, org_id, list(recipe.lines))
    return RecipeBridgeRead(
        **{k: v for k, v in recipe.__dict__.items() if not k.startswith('_')},
        output_template_name=name,
        batch_yield_uom_symbol=await _output_uom_symbol(db, org_id, recipe),
        created=created,
        order_id=order_id,
    )


@router.post(
    '',
    response_model=RecipeRead,
    status_code=201,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def create_recipe(
    data: RecipeCreate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RecipeRead:
    exists = await core_api.product_templates.exists_for_org_async(
        db, org_id, data.output_template_id
    )
    if not exists:
        raise NotFoundException('output_template', get_current_lang())

    try:
        recipe = await recipe_service.create_recipe(db, org_id, data, current_user)
    except IntegrityError as exc:
        raise ConflictException(
            'RECIPE_NAME_TAKEN',
            get_error_message('recipe_name_taken', get_current_lang()),
        ) from exc

    await db.refresh(recipe)
    name = await _enrich_recipe_name(db, org_id, recipe)
    return RecipeRead(
        **{k: v for k, v in recipe.__dict__.items() if not k.startswith('_')},
        output_template_name=name,
        batch_yield_uom_symbol=await _output_uom_symbol(db, org_id, recipe),
    )


@router.patch(
    '/{recipe_id}',
    response_model=RecipeRead,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def update_recipe(
    recipe_id: UUID,
    data: RecipeUpdate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RecipeRead:
    recipe = await recipe_service.update_recipe(
        db, org_id, recipe_id, data, current_user
    )

    await db.refresh(recipe)
    name = await _enrich_recipe_name(db, org_id, recipe)
    return RecipeRead(
        **{k: v for k, v in recipe.__dict__.items() if not k.startswith('_')},
        output_template_name=name,
        batch_yield_uom_symbol=await _output_uom_symbol(db, org_id, recipe),
    )


@router.delete(
    '/{recipe_id}',
    status_code=204,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def delete_recipe(
    recipe_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    try:
        await recipe_service.delete_recipe(db, org_id, recipe_id, current_user)
    except RecipeInUseError as exc:
        raise ConflictException('RECIPE_IN_USE', str(exc)) from exc


# ---------------------------------------------------------------------------
# BOM lines
# ---------------------------------------------------------------------------


@router.post(
    '/{recipe_id}/bom-lines',
    response_model=BoMLineRead,
    status_code=201,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def add_bom_line(
    recipe_id: UUID,
    data: BoMLineCreateForRecipe,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BoMLineRead:
    try:
        line = await recipe_service.add_bom_line(
            db, org_id, recipe_id, data, current_user
        )
    except DuplicateBomLineError as exc:
        raise ConflictException('DUPLICATE_BOM_LINE', str(exc)) from exc
    await db.refresh(line)
    return BoMLineRead.model_validate(line)


@router.patch(
    '/{recipe_id}/bom-lines/{line_id}',
    response_model=BoMLineRead,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def update_bom_line(
    recipe_id: UUID,
    line_id: UUID,
    data: BoMLineUpdate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BoMLineRead:
    line = await recipe_service.update_bom_line(
        db, org_id, recipe_id, line_id, data, current_user
    )
    await db.refresh(line)
    return BoMLineRead.model_validate(line)


@router.post(
    '/{recipe_id}/missing-ingredients/{missing_id}/link',
    response_model=BoMLineRead,
    status_code=201,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def link_missing_ingredient(
    recipe_id: UUID,
    missing_id: UUID,
    data: BoMLineCreateForRecipe,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BoMLineRead:
    """Link a missing ingredient to a product, which makes it a line."""
    try:
        line = await missing_ingredients.link_async(
            db, org_id, recipe_id, missing_id, data, current_user
        )
    except DuplicateBomLineError as exc:
        raise ConflictException('DUPLICATE_BOM_LINE', str(exc)) from exc
    await db.refresh(line)
    return BoMLineRead.model_validate(line)


@router.delete(
    '/{recipe_id}/missing-ingredients/{missing_id}',
    status_code=204,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def remove_missing_ingredient(
    recipe_id: UUID,
    missing_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    """Say the recipe does without a missing ingredient."""
    await missing_ingredients.remove_async(
        db, org_id, recipe_id, missing_id, current_user
    )


@router.delete(
    '/{recipe_id}/bom-lines/{line_id}',
    status_code=204,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def delete_bom_line(
    recipe_id: UUID,
    line_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    await recipe_service.delete_bom_line(db, org_id, recipe_id, line_id, current_user)


# ---------------------------------------------------------------------------
# Cost lines
# ---------------------------------------------------------------------------


@router.post(
    '/{recipe_id}/cost-lines',
    response_model=RecipeCostLineRead,
    status_code=201,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def create_cost_line(
    recipe_id: UUID,
    data: RecipeCostLineCreate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RecipeCostLineRead:
    cost_line = await recipe_service.create_cost_line(
        db, org_id, recipe_id, data, current_user
    )
    await db.refresh(cost_line)
    return RecipeCostLineRead.model_validate(cost_line)


@router.patch(
    '/{recipe_id}/cost-lines/{line_id}',
    response_model=RecipeCostLineRead,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def update_cost_line(
    recipe_id: UUID,
    line_id: UUID,
    data: RecipeCostLineUpdate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RecipeCostLineRead:
    cost_line = await recipe_service.update_cost_line(
        db, org_id, line_id, data, current_user
    )
    await db.refresh(cost_line)
    return RecipeCostLineRead.model_validate(cost_line)


@router.delete(
    '/{recipe_id}/cost-lines/{line_id}',
    status_code=204,
    dependencies=[require_permission('maker:manage')],
)
@map_service_errors
async def delete_cost_line(
    recipe_id: UUID,
    line_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    await recipe_service.delete_cost_line(db, org_id, line_id, current_user)


# ---------------------------------------------------------------------------
# Availability
# ---------------------------------------------------------------------------


@router.get(
    '/{recipe_id}/availability',
    response_model=AvailabilityResponse,
)
@map_service_errors
async def get_recipe_availability(
    recipe_id: UUID,
    batches: Decimal | None = Query(None, gt=0),
    location_id: UUID | None = Query(None),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> AvailabilityResponse:
    """Check ingredient availability for producing ``batches`` of a recipe.

    ``max_batches`` is how many full batches the current stock allows, limited
    by the scarcest ingredient.

    ``location_id`` overrides the org-level ``availability_check_scope``
    (GLOBAL or PER_LOCATION). When omitted, the setting applies; PER_LOCATION
    without a location falls back to GLOBAL.
    """
    from . import availability_service

    effective_location_id = await availability_service.resolve_check_location(
        db, org_id, requested_location_id=location_id
    )
    result = await availability_service.compute_availability(
        db, org_id, recipe_id, batches=batches, location_id=effective_location_id
    )

    return AvailabilityResponse(
        max_batches=result.max_batches,
        has_shortage=result.has_shortage,
        has_unknown=result.has_unknown,
        ingredients=[
            IngredientAvailabilityItem(
                child_template_id=ing.child_template_id,
                child_template_name=ing.child_template_name,
                needed=ing.needed,
                available=ing.available,
                shortage=ing.shortage,
                uom_symbol=ing.uom_symbol,
                convertible=ing.convertible,
                available_uom_symbol=ing.available_uom_symbol,
                to_buy=ing.to_buy,
                to_buy_uom_symbol=ing.to_buy_uom_symbol,
                recorded=ing.recorded,
                held=ing.held,
            )
            for ing in result.ingredients
        ],
    )
