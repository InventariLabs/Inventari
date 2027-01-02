"""BOM (Bill of Materials) endpoints: read, tree, move and line delete.

A formula is composed under ``/maker/recipes/{id}/bom-lines``, which addresses
the recipe itself, so a product may have several.
"""

from __future__ import annotations

from collections.abc import Sequence
from decimal import Decimal
from typing import Any, Protocol
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ProductTemplateDTO, UserContextDTO
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import NotFoundException
from app.core.module_sdk import PaginatedResponse, UomResolverAsync
from app.core.public_api import core_api
from app.i18n.service import get_current_lang

from . import bom_service, bom_tree, cost_breakdown, recipe_service
from ._schemas_bom import (
    BoMLineRead,
    BomMoveRequest,
    BoMSummaryItem,
    BoMSummaryResponse,
    BoMTemplateIdsResponse,
    BomTreeNode,
    BomTreeResponse,
    WhereUsedItem,
)
from ._schemas_breakdown import CostBreakdownResponse
from .availability_service import resolve_check_location
from .bom_service import (
    list_lines,
    list_where_used,
    summarize_lines,
)
from .maker_api import maker_api
from .models import BoMLine, MakerRecipe
from .stock_first import StockPool

router = APIRouter(prefix='/bom', tags=['maker'])


class _HasChildTemplateId(Protocol):
    """An ORM row with a child_template_id (BoMLine, ProductionOrderLine)."""

    child_template_id: UUID


async def _attach_child_names(
    db: AsyncSession, org_id: UUID, lines: Sequence[_HasChildTemplateId]
) -> None:
    """Set transient child_template_name on line ORM objects for display."""
    ids = {line.child_template_id for line in lines}
    if not ids:
        return
    templates = await core_api.product_templates.list_for_org_async(
        db, org_id, limit=10_000
    )
    names = {t.id: t.name for t in templates}
    images = {t.id: t.image_url for t in templates}
    for line in lines:
        # Transient attributes ``BoMLineRead.model_validate()`` picks up.
        # ``setattr``, because Annotated Declarative Table form rejects
        # unmapped annotations on the model.
        setattr(line, 'child_template_name', names.get(line.child_template_id))  # noqa: B010
        setattr(line, 'child_template_image_url', images.get(line.child_template_id))  # noqa: B010


async def _attach_unit_mismatch(
    db: AsyncSession, org_id: UUID, lines: Sequence[BoMLine]
) -> dict[UUID, ProductTemplateDTO]:
    """Set the transient ``unit_mismatch`` on each line.

    A line whose unit cannot be read as its ingredient's stock unit is refused
    by a run, so the composition tab shows it as needing a unit. The reading is
    the run's and the save guard's (``bom_service.unit_reads_as_stock``): a
    line naming no unit counts in the stock unit, text the catalogue cannot
    resolve is a mismatch, and a product with no stock unit has nothing to
    compare.

    Returns each ingredient's product, for a caller that states its units.
    """
    if not lines:
        return {}
    templates = await core_api.product_templates.get_many_async(
        db, org_id, sorted({line.child_template_id for line in lines})
    )
    uoms = {uom.id: uom for uom in await core_api.uoms.list_for_org_async(db, org_id)}
    resolver = UomResolverAsync(db, org_id)
    for line in lines:
        template = templates.get(line.child_template_id)
        stock_uom = uoms.get(template.uom_id) if template and template.uom_id else None
        line_uom_id = await bom_service.line_unit_id(line.uom_id, line.unit, resolver)
        # Transient, like the display names above.
        setattr(  # noqa: B010
            line,
            'unit_mismatch',
            not bom_service.unit_reads_as_stock(
                line_uom_id,
                uoms.get(line_uom_id) if line_uom_id is not None else None,
                line.unit,
                stock_uom,
                product=template,
                uoms=uoms,
            ),
        )
    return templates


def _collect_tree_lines(node: dict[str, Any], acc: list[BoMLine]) -> None:
    """Recursively collect BoMLine objects from a bom_tree.get_tree() dict."""
    line = node.get('line')
    if line is not None:
        acc.append(line)
    for child in node.get('children', []):
        _collect_tree_lines(child, acc)


def _state_amounts_taken(node: BomTreeNode, taken: dict[UUID, Decimal]) -> None:
    """Put on every line of a tree what one batch at its root takes of it."""
    if node.line is not None:
        node.line = node.line.model_copy(update={'qty_taken': taken[node.line.id]})
    for child in node.children:
        _state_amounts_taken(child, taken)


def _sub_assembly_nodes(node: BomTreeNode, acc: list[BomTreeNode]) -> None:
    """The nodes of a tree whose ingredient is itself made from a recipe."""
    if node.line is not None and node.children:
        acc.append(node)
    for child in node.children:
        _sub_assembly_nodes(child, acc)


@router.get(
    '/template-ids',
    response_model=BoMTemplateIdsResponse,
)
async def get_template_ids_with_bom(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BoMTemplateIdsResponse:
    """Every product template in the organization that has a formula.

    For the product list's "has a formula" filter, whose rows are fetched as
    the reader scrolls.
    """
    return BoMTemplateIdsResponse(
        template_ids=await maker_api.list_template_ids_with_bom_async(db, org_id)
    )


@router.get(
    '/summary',
    response_model=BoMSummaryResponse,
)
async def get_bom_summary(
    template_ids: str = Query('', description='Comma-separated template UUIDs'),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BoMSummaryResponse:
    """Which of the listed templates have a formula, and its line count.

    One entry per template with at least one BOM line; the others are omitted.
    """
    raw = [tid.strip() for tid in template_ids.split(',') if tid.strip()]
    if not raw:
        return BoMSummaryResponse(items=[])
    ids = [UUID(tid) for tid in raw]
    counts = await summarize_lines(db, org_id, ids)

    # Batch-resolved default recipe ids for link targets.
    default_recipe_ids: dict[UUID, UUID | None] = {}
    if ids:
        result = await db.execute(
            select(MakerRecipe.id, MakerRecipe.output_template_id).where(
                MakerRecipe.organization_id == org_id,
                MakerRecipe.output_template_id.in_(ids),
                MakerRecipe.is_default.is_(True),
            )
        )
        default_recipe_ids = {row.output_template_id: row.id for row in result.all()}

    return BoMSummaryResponse(
        items=[
            BoMSummaryItem(
                template_id=template_id,
                line_count=count,
                default_recipe_id=default_recipe_ids.get(template_id),
            )
            for template_id, count in counts.items()
        ]
    )


# Must stay registered before ``/{template_id}``: routes match in order, and
# "where-used" would answer 422 as an invalid UUID.
@router.get(
    '/where-used',
    response_model=PaginatedResponse[WhereUsedItem],
)
async def get_where_used(
    template_id: UUID = Query(..., description='Child template used as an ingredient'),
    limit: int = Query(200, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PaginatedResponse[WhereUsedItem]:
    """Which recipes use ``template_id`` as a direct ingredient.

    Not transitive: a use inside a sub-assembly lists the sub-assembly's recipe
    only. ``items`` is empty when nothing uses it.
    """
    rows = await list_where_used(db, org_id, template_id)
    if not rows:
        return PaginatedResponse[WhereUsedItem].from_full_list(
            [], offset=offset, limit=limit
        )

    templates = await core_api.product_templates.list_for_org_async(
        db, org_id, limit=10_000
    )
    names = {t.id: t.name for t in templates}
    return PaginatedResponse[WhereUsedItem].from_full_list(
        [
            WhereUsedItem(
                recipe_id=recipe_id,
                recipe_name=recipe_name,
                output_template_id=output_template_id,
                output_template_name=names.get(output_template_id),
                qty_per_batch=qty_per_batch,
                unit=unit,
            )
            for recipe_id, recipe_name, output_template_id, qty_per_batch, unit in rows
        ],
        offset=offset,
        limit=limit,
    )


@router.get(
    '/{template_id}',
    response_model=PaginatedResponse[BoMLineRead],
)
async def get_bom_lines(
    template_id: UUID,
    recipe_id: UUID | None = Query(
        None, description='The recipe (variant) to read; the default recipe if omitted'
    ),
    limit: int = Query(200, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PaginatedResponse[BoMLineRead]:
    """The lines of one recipe of the product: *recipe_id*, else the default."""
    lines = await list_lines(db, org_id, template_id, recipe_id=recipe_id)
    await _attach_child_names(db, org_id, lines)
    await _attach_unit_mismatch(db, org_id, lines)
    return PaginatedResponse[BoMLineRead].from_full_list(
        [BoMLineRead.model_validate(line) for line in lines],
        offset=offset,
        limit=limit,
    )


@router.get(
    '/{template_id}/cost-estimate',
    response_model=CostBreakdownResponse,
)
async def get_bom_cost_estimate(
    template_id: UUID,
    recipe_id: UUID | None = Query(
        None,
        description=(
            'Compute for this formula instead of the template default — a '
            "variant asks about its own ingredients, not the default's."
        ),
    ),
    qty: Decimal = Query(
        Decimal('1'),
        gt=0,
        description='Produce this many units. One unit answers per-unit figures.',
    ),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> CostBreakdownResponse:
    """Per-ingredient cost estimate for ``qty`` units, one by default.

    Without ``recipe_id`` the product's default formula answers. For a batch
    figure pass ``qty`` instead of multiplying a per-unit answer.
    """
    exists = await core_api.product_templates.exists_for_org_async(
        db, org_id, template_id
    )
    if not exists:
        raise NotFoundException('template', get_current_lang())
    return await cost_breakdown.compute_breakdown(
        db, org_id, template_id, qty, recipe_id=recipe_id
    )


@router.get(
    '/tree/{template_id}',
    response_model=BomTreeResponse,
)
async def get_bom_tree(
    template_id: UUID,
    recipe_id: UUID | None = Query(
        None,
        description='The recipe (variant) at the root; the default recipe if omitted',
    ),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BomTreeResponse:
    """The full BOM tree under one recipe of a product.

    The root is ``recipe_id``, else the default recipe. A sub-assembly below is
    its own default recipe, as a production run explodes it.
    """
    tree = await bom_tree.get_tree(db, org_id, template_id, recipe_id=recipe_id)
    tree_lines: list[BoMLine] = []
    _collect_tree_lines(tree, tree_lines)
    await _attach_child_names(db, org_id, tree_lines)
    await _attach_unit_mismatch(db, org_id, tree_lines)
    root_node = BomTreeNode.model_validate(tree)
    _state_amounts_taken(root_node, await bom_tree.amounts_taken(db, org_id, tree))
    # A run takes an intermediate from stock first and makes only the rest
    # through the recipe below it.
    sub_assemblies: list[BomTreeNode] = []
    _sub_assembly_nodes(root_node, sub_assemblies)
    if sub_assemblies:
        pool = StockPool(db, org_id, await resolve_check_location(db, org_id))
        await pool.ensure(
            node.line.child_template_id for node in sub_assemblies if node.line
        )
        for node in sub_assemblies:
            if node.line is not None:
                node.line = node.line.model_copy(
                    update={
                        'stock_on_hand': pool.on_hand_in(
                            node.line.child_template_id, node.line.uom_id
                        ),
                        'stock_held': pool.held_in(
                            node.line.child_template_id, node.line.uom_id
                        ),
                    }
                )
    return BomTreeResponse(
        parent_template_id=template_id,
        root=root_node,
    )


@router.post(
    '/{line_id}/move',
    response_model=BoMLineRead,
    dependencies=[require_permission('maker:manage')],
)
async def move_bom_line(
    line_id: UUID,
    data: BomMoveRequest,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> BoMLineRead:
    """Reparent an existing line under a new parent; cycle + UNIQUE-validated."""
    line = await bom_tree.move_line(
        db, org_id, line_id, data.new_parent_template_id, current_user
    )
    await db.refresh(line)
    return BoMLineRead.model_validate(line)


@router.delete(
    '/{line_id}',
    status_code=204,
    dependencies=[require_permission('maker:manage')],
)
async def remove_bom_line(
    line_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> None:
    # The tree view names a line without its recipe; the recipe-scoped delete
    # is the one that validates and journals the removal.
    recipe_id = await db.scalar(
        select(BoMLine.recipe_id).where(
            BoMLine.id == line_id, BoMLine.organization_id == org_id
        )
    )
    if recipe_id is None:
        raise NotFoundException('bom_line', get_current_lang())
    await recipe_service.delete_bom_line(db, org_id, recipe_id, line_id, current_user)
