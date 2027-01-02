"""Module-safe access to ProductTemplates (read and write)."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ProductTemplateCandidateDTO, ProductTemplateDTO
from app.core.logging import get_logger
from app.core.public_api._access import reads, writes
from app.services._product_template_reads import category_names_by_ids_async

logger = get_logger(__name__)


class CoreProductTemplatesAPI:
    """Read and write access to ProductTemplate records for use by modules."""

    @reads
    async def list_for_org_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        limit: int = 200,
    ) -> list[ProductTemplateDTO]:
        from app.services._product_template_reads import list_templates_for_org_async

        templates = await list_templates_for_org_async(db, org_id, limit=limit)
        return [ProductTemplateDTO.model_validate(t) for t in templates]

    @reads
    async def count_for_org_async(self, db: AsyncSession, org_id: UUID) -> int:
        """Count templates the org can pick from (org-scoped + global)."""
        from app.services._product_template_reads import count_templates_for_org_async

        return await count_templates_for_org_async(db, org_id)

    @reads
    async def get_async(
        self, db: AsyncSession, org_id: UUID, template_id: UUID
    ) -> ProductTemplateDTO | None:
        from app.services._product_template_reads import get_template_for_org_async

        template = await get_template_for_org_async(db, org_id, template_id)
        if template is None:
            return None
        return ProductTemplateDTO.model_validate(template)

    @reads
    async def get_many_async(
        self, db: AsyncSession, org_id: UUID, template_ids: list[UUID]
    ) -> dict[UUID, ProductTemplateDTO]:
        """Batch twin of ``get_async``: id -> template, missing ids absent."""
        from app.services._product_template_reads import list_templates_by_ids_async

        templates = await list_templates_by_ids_async(db, org_id, template_ids)
        return {t.id: ProductTemplateDTO.model_validate(t) for t in templates}

    @reads
    async def names_and_units_async(
        self, db: AsyncSession, org_id: UUID, template_ids: Iterable[UUID]
    ) -> dict[UUID, tuple[str, str | None]]:
        """id -> (name, unit symbol) for many templates, missing ids absent.

        The narrow twin of ``get_many_async`` for a report that prints names.
        """
        from app.services._product_template_reads import names_and_units_by_ids_async

        return await names_and_units_by_ids_async(db, org_id, template_ids)

    @reads
    async def category_names_async(
        self, db: AsyncSession, org_id: UUID, template_ids: Iterable[UUID]
    ) -> dict[UUID, tuple[str, str | None]]:
        """id -> (name, code) of the category most of a product's records are filed under.

        A product has no category of its own: its records do. One that was
        never filed is absent.
        """
        return await category_names_by_ids_async(db, org_id, template_ids)

    @reads
    async def exists_for_org_async(
        self, db: AsyncSession, org_id: UUID, template_id: UUID
    ) -> bool:
        from app.services._product_template_reads import template_exists_for_org_async

        return await template_exists_for_org_async(db, org_id, template_id)

    @reads
    async def lookup_by_barcode_async(
        self, db: AsyncSession, org_id: UUID, barcode: str
    ) -> ProductTemplateDTO | None:
        from app.services._product_template_reads import get_template_by_barcode_async

        template = await get_template_by_barcode_async(db, org_id, barcode)
        if template is None:
            return None
        return ProductTemplateDTO.model_validate(template)

    @reads
    async def lookup_by_sku_async(
        self, db: AsyncSession, org_id: UUID, sku: str
    ) -> ProductTemplateDTO | None:
        """Async: find a template by SKU, scoped to org + global templates."""
        from app.services.sku_service import SkuService

        template = await SkuService.lookup_by_sku_async(db, org_id, sku)
        if template is None:
            return None
        return ProductTemplateDTO.model_validate(template)

    @reads
    async def lookup_by_identity_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        *,
        name: str,
        brand: str | None = None,
        barcode: str | None = None,
    ) -> ProductTemplateDTO | None:
        """The card a record of this name, brand and code belongs to, if one does.

        The matching of :meth:`resolve_default_async` without minting: code first, then
        name and brand, the organization's own card ahead of a shared one. ``None`` is
        where that one would mint a card.
        """
        from app.services.items._template import find_template_async

        template = await find_template_async(
            db, org_id, name=name, barcode=barcode, brand=brand
        )
        if template is None:
            return None
        return ProductTemplateDTO.model_validate(template)

    @writes
    async def resolve_default_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        *,
        name: str,
        brand: str | None = None,
        barcode: str | None = None,
        uom_id: UUID | None = None,
    ) -> ProductTemplateDTO:
        """The card this product belongs to, minting one when none matches.

        The rule a new record follows: barcode first, then name and brand, preferring
        the organization's own card, so two receipts of one hand-named product share a
        card. A minted card takes *uom_id*, or the organization's piece unit when the
        caller names none; a matched card keeps its own unit.
        """
        from app.services.items._create import _default_piece_uom_id_async
        from app.services.items._template import resolve_template_default_async

        if uom_id is None:
            uom_id = await _default_piece_uom_id_async(db, org_id)
        template, _created, _changes = await resolve_template_default_async(
            db,
            {'name': name, 'brand': brand, 'barcode': barcode, 'uom_id': uom_id},
            org_id,
        )
        return ProductTemplateDTO.model_validate(template)

    @writes
    async def create_stub_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        name: str,
        barcode: str | None = None,
        user_id: UUID | None = None,
        *,
        sku: str | None = None,
        uom_id: UUID | None = None,
    ) -> ProductTemplateDTO:
        from app.services._product_template_writes import create_stub_template_async

        tpl = await create_stub_template_async(
            db, org_id, name, barcode, user_id, sku=sku, uom_id=uom_id
        )
        return ProductTemplateDTO.model_validate(tpl)

    @writes
    async def create_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        name: str,
        brand: str | None = None,
        barcode: str | None = None,
        sku: str | None = None,
        description: str | None = None,
        image_url: str | None = None,
        meta_data: dict[str, Any] | None = None,
        user_id: UUID | None = None,
        *,
        uom_id: UUID | None = None,
    ) -> ProductTemplateDTO:
        from app.services._product_template_writes import create_product_template_async

        tpl = await create_product_template_async(
            db,
            org_id,
            name,
            brand=brand,
            barcode=barcode,
            sku=sku,
            description=description,
            image_url=image_url,
            meta_data=meta_data,
            uom_id=uom_id,
            user_id=user_id,
        )
        return ProductTemplateDTO.model_validate(tpl)

    @writes
    async def update_async(
        self,
        db: AsyncSession,
        template_id: UUID,
        org_id: UUID,
        name: str | None = None,
        brand: str | None = None,
        barcode: str | None = None,
        description: str | None = None,
        image_url: str | None = None,
        meta_data: dict[str, Any] | None = None,
        user_id: UUID | None = None,
    ) -> ProductTemplateDTO:
        from app.services._product_template_writes import update_product_template_async

        tpl = await update_product_template_async(
            db,
            template_id,
            org_id,
            name=name,
            brand=brand,
            barcode=barcode,
            description=description,
            image_url=image_url,
            meta_data=meta_data,
            user_id=user_id,
        )
        return ProductTemplateDTO.model_validate(tpl)

    @writes
    async def delete_async(
        self,
        db: AsyncSession,
        template_id: UUID,
        org_id: UUID,
        user_id: UUID | None = None,
    ) -> None:
        from app.services._product_template_writes import delete_product_template_async

        await delete_product_template_async(db, template_id, org_id, user_id)

    @reads
    async def search_ranked_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        query: str,
        limit: int = 10,
    ) -> list[ProductTemplateDTO]:
        """Search templates ranked: exact barcode, SKU, name, then partial matches.

        Returns results ordered by relevance rather than creation date.
        """
        from app.services._product_template_search import search_ranked_async

        templates = await search_ranked_async(db, org_id, query, limit=limit)
        return [ProductTemplateDTO.model_validate(t) for t in templates]

    @reads
    async def search_fuzzy_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        query: str,
        limit: int = 10,
    ) -> list[ProductTemplateDTO]:
        """ILIKE search across org + global templates, by name only.

        For matching a name to the catalogue; ``search_ranked_async``, which weighs
        barcode and SKU first, is for a scanner or search box.
        """
        from app.services._product_template_search import search_fuzzy_async

        templates = await search_fuzzy_async(db, org_id, query, limit=limit)
        return [ProductTemplateDTO.model_validate(t) for t in templates]

    @reads
    async def get_with_uom_async(
        self, db: AsyncSession, org_id: UUID, template_id: UUID
    ) -> ProductTemplateDTO | None:
        """Return a template with ``weight_uom`` eagerly loaded."""
        from app.services._product_template_search import get_with_uom_async

        template = await get_with_uom_async(db, org_id, template_id)
        if template is None:
            return None
        return ProductTemplateDTO.model_validate(template)

    @reads
    async def search_fuzzy_many_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        queries: list[str],
    ) -> dict[str, list[ProductTemplateCandidateDTO]]:
        """Batch name-fragment search: fragment -> the templates containing it.

        Includes org-scoped AND global templates. Candidates come unranked, with their
        names: which one a fragment really means is the caller's question.
        """
        from app.services._product_template_search import search_fuzzy_many_async

        return await search_fuzzy_many_async(db, org_id, queries)

    @reads
    async def list_for_org_with_recipe_usage_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        limit: int = 200,
    ) -> list[ProductTemplateDTO]:
        """List templates with recipe-ingredient usage count, ordered by usage.

        Templates this org's recipes reference come first, then alphabetical.
        """
        from app.services._product_template_reads import (
            list_templates_for_org_with_recipe_usage_async,
        )

        templates = await list_templates_for_org_with_recipe_usage_async(
            db, org_id, limit=limit
        )
        return [ProductTemplateDTO.model_validate(t) for t in templates]
