"""Read-only ProductTemplate lookups."""

from __future__ import annotations

from collections.abc import Iterable
from typing import cast
from uuid import UUID

from sqlalchemy import Select, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import in_ids
from app.core.label_codes import LABEL_CODE_PATTERN
from app.core.read_scope import keep_loaded
from app.models.category import Category
from app.models.item import Item
from app.models.label_pool import LabelPool
from app.models.product_template import ProductTemplate
from app.models.uom import Uom
from app.services.product_barcodes import names_product


async def list_templates_for_org_async(
    db: AsyncSession,
    org_id: UUID,
    limit: int = 200,
) -> list[ProductTemplate]:
    result = await db.scalars(
        select(ProductTemplate)
        .where(
            or_(
                ProductTemplate.organization_id == org_id,
                ProductTemplate.organization_id.is_(None),
            )
        )
        .order_by(ProductTemplate.name)
        .limit(limit)
    )
    return list(result.all())


async def count_templates_for_org_async(db: AsyncSession, org_id: UUID) -> int:
    """Count the templates an org can pick from (its own and global), the same set
    as :func:`list_templates_for_org_async`."""
    return (
        await db.scalar(
            select(func.count(ProductTemplate.id)).where(
                or_(
                    ProductTemplate.organization_id == org_id,
                    ProductTemplate.organization_id.is_(None),
                )
            )
        )
        or 0
    )


async def list_templates_by_ids_async(
    db: AsyncSession,
    org_id: UUID,
    template_ids: list[UUID],
) -> list[ProductTemplate]:
    """Several templates at once, scoped to org + global rows.

    The ids travel as one array: past 32 767 bind parameters the driver refuses
    the statement.
    """
    if not template_ids:
        return []
    result = await db.scalars(
        select(ProductTemplate).where(
            in_ids(ProductTemplate.id, template_ids),
            or_(
                ProductTemplate.organization_id == org_id,
                ProductTemplate.organization_id.is_(None),
            ),
        )
    )
    templates = list(result.all())
    keep_loaded(db, templates)
    return templates


async def category_names_by_ids_async(
    db: AsyncSession, org_id: UUID, template_ids: Iterable[UUID]
) -> dict[UUID, tuple[str, str | None]]:
    """For each template, the ``(name, code)`` of the category most of this
    organization's records name; a tie goes to the first name.

    The code lets a screen translate a seeded category. Deleted records count too,
    so a product made to order keeps its category.
    """
    ids = list(dict.fromkeys(template_ids))
    if not ids:
        return {}
    rows = await db.execute(
        select(Item.template_id, Category.name, Category.code)
        .join(Category, Category.id == Item.category_id)
        .where(
            Item.organization_id == org_id,
            in_ids(Item.template_id, ids),
        )
        .group_by(Item.template_id, Category.name, Category.code)
        .order_by(Item.template_id, func.count().desc(), Category.name)
    )
    categories: dict[UUID, tuple[str, str | None]] = {}
    for template_id, name, code in rows.all():
        if template_id is not None:
            categories.setdefault(template_id, (name, code))
    return categories


async def names_and_units_by_ids_async(
    db: AsyncSession,
    org_id: UUID,
    template_ids: Iterable[UUID],
) -> dict[UUID, tuple[str, str | None]]:
    """Each template's name and unit symbol, in one narrow read: loading whole
    templates with their units is far too slow for a report.

    Own and global rows only; an id outside them is absent.
    """
    ids = list(dict.fromkeys(template_ids))
    if not ids:
        return {}
    rows = await db.execute(
        select(ProductTemplate.id, ProductTemplate.name, Uom.symbol)
        .outerjoin(Uom, Uom.id == ProductTemplate.uom_id)
        .where(
            in_ids(ProductTemplate.id, ids),
            or_(
                ProductTemplate.organization_id == org_id,
                ProductTemplate.organization_id.is_(None),
            ),
        )
    )
    return {tid: (name, symbol) for tid, name, symbol in rows.all()}


async def list_templates_for_org_with_recipe_usage_async(
    db: AsyncSession,
    org_id: UUID,
    limit: int = 200,
) -> list[ProductTemplate]:
    """Own and global templates, those this org's recipe ingredients use most
    first, then by name. For the recipes LLM-prompt catalogue.

    The recipes module supplies the ranking through ``app.core.template_ranking``;
    without it the order is alphabetical.
    """
    from app.core.template_ranking import rank_templates_by_usage

    ranked = await rank_templates_by_usage(db, org_id, limit)
    if ranked is not None:
        return ranked
    return await list_templates_for_org_async(db, org_id, limit=limit)


async def get_template_for_org_async(
    db: AsyncSession, org_id: UUID, template_id: UUID
) -> ProductTemplate | None:
    tpl = await db.get(ProductTemplate, template_id)
    if tpl is None:
        return None
    if tpl.organization_id is not None and tpl.organization_id != org_id:
        return None
    return tpl


async def template_exists_for_org_async(
    db: AsyncSession, org_id: UUID, template_id: UUID
) -> bool:
    """Async: check whether a template exists and is visible to *org_id*."""
    result = await db.scalar(
        select(ProductTemplate.id).where(
            ProductTemplate.id == template_id,
            or_(
                ProductTemplate.organization_id == org_id,
                ProductTemplate.organization_id.is_(None),
            ),
        )
    )
    return result is not None


def template_by_code_query(org_id: UUID, code: str) -> Select[tuple[ProductTemplate]]:
    """The catalogue rows a scanned code can name: by barcode, else by SKU.

    SKU counts because small warehouses print labels from it. A barcode match,
    main or further, precedes a SKU match (a global template may share the
    SKU), then the organization's own row precedes a global one, and a main
    barcode a further one.
    """
    return (
        select(ProductTemplate)
        .where(
            or_(
                ProductTemplate.organization_id == org_id,
                ProductTemplate.organization_id.is_(None),
            ),
            or_(names_product(org_id, code), ProductTemplate.sku == code),
        )
        .order_by(
            case((names_product(org_id, code), 0), else_=1),
            ProductTemplate.organization_id.is_(None),
            ProductTemplate.barcode.is_distinct_from(code),
        )
    )


async def get_template_by_barcode_async(
    db: AsyncSession, org_id: UUID, barcode: str
) -> ProductTemplate | None:
    """The template a scanned code names, among org + global templates.

    Answers in the scan registry's order, after unwrapping a scan address: a
    printed pool label (the template of the record it is on), then the catalogue
    by barcode or SKU, last a stock record's barcode.
    """
    from app.core.scan_registry import extract_scan_code

    code = extract_scan_code(barcode)
    if LABEL_CODE_PATTERN.match(code):
        labelled = await db.scalar(
            select(ProductTemplate)
            .join(Item, Item.template_id == ProductTemplate.id)
            .join(LabelPool, LabelPool.item_id == Item.id)
            .where(
                LabelPool.short_code == code,
                LabelPool.organization_id == org_id,
                Item.organization_id == org_id,
            )
        )
        if labelled is not None:
            return labelled
    template = await db.scalar(template_by_code_query(org_id, code))
    if template is not None:
        return template
    return cast(
        ProductTemplate | None,
        await db.scalar(
            select(ProductTemplate)
            .join(Item, Item.template_id == ProductTemplate.id)
            .where(
                Item.barcode == code,
                Item.organization_id == org_id,
                Item.is_deleted.is_(False),
            )
            .order_by(Item.created_at.desc())
        ),
    )
