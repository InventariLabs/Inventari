"""Module-safe access to categories; modules must not query ``Category`` directly."""

from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    CategoryCreateDTO,
    CategoryDTO,
    CategoryUpdateDTO,
    UserContextDTO,
)
from app.core.logging import get_logger
from app.core.public_api._access import reads, writes
from app.services._category_reads import (
    count_items_per_category_async,
    existing_category_ids_async,
    get_by_id_async,
    get_categories_async,
    list_with_filters_async,
)
from app.services._category_writes import (
    create_category,
    delete_category,
    update_category,
)

if TYPE_CHECKING:
    from app.models.category import Category

logger = get_logger(__name__)


def _stamp_module_ownership(
    categories: list[Category], dtos: list[CategoryDTO]
) -> list[CategoryDTO]:
    """Set ``is_module_owned`` on each DTO from its category's context tag.

    A tag counts as claimed whether or not the organization has the module enabled,
    because the data outlives it: the same rule the list isolation applies.
    """
    from app.core.module_scope import get_claimed_context_tags

    claimed = get_claimed_context_tags()
    for category, dto in zip(categories, dtos, strict=True):
        dto.is_module_owned = category.context_tag in claimed
    return dtos


class CoreCategoriesAPI:
    """Public Core API for module-safe category reads and writes.

    Reads cover the organization's own categories and the system ones
    (``organization_id=None``).
    """

    @reads
    async def list_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
    ) -> list[CategoryDTO]:
        """Return all active categories using an AsyncSession."""
        categories = await get_categories_async(db, organization_id)
        dtos = [CategoryDTO.model_validate(category) for category in categories]
        return _stamp_module_ownership(categories, dtos)

    @reads
    async def list_with_filters_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        include_inactive: bool = False,
        claimed_tags: set[str] | None = None,
        with_counts: bool = False,
        count_records: bool = False,
    ) -> list[CategoryDTO]:
        """List categories visible to *organization_id*, system ones included.

        Categories whose ``context_tag`` is in *claimed_tags* are excluded, and inactive
        ones unless *include_inactive*. With *with_counts*, each DTO carries how many
        live items are filed under it: products by default, every record with
        *count_records*.
        """

        categories = await list_with_filters_async(
            db,
            organization_id,
            include_inactive=include_inactive,
            claimed_tags=claimed_tags,
        )
        dtos = [CategoryDTO.model_validate(c) for c in categories]
        _stamp_module_ownership(categories, dtos)
        if with_counts:
            counts = await count_items_per_category_async(
                db, organization_id, per_record=count_records
            )
            for dto in dtos:
                dto.items_count = counts.get(dto.id, 0)
        return dtos

    @reads
    async def get_by_id_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        category_id: UUID,
    ) -> CategoryDTO | None:
        """Return a single category visible to *organization_id*, or ``None``."""

        category = await get_by_id_async(db, organization_id, category_id)
        if not category:
            return None
        dto = CategoryDTO.model_validate(category)
        return _stamp_module_ownership([category], [dto])[0]

    @reads
    async def existing_ids_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        category_ids: set[UUID],
    ) -> set[UUID]:
        """Return the subset of *category_ids* visible to *organization_id* — one query.

        The organization's own and the system ones, as in ``get_by_id_async``. For
        refusing unknown ids of a whole batch before the INSERT.
        """

        return await existing_category_ids_async(db, organization_id, category_ids)

    @writes
    async def create_async(
        self,
        db: AsyncSession,
        category_in: CategoryCreateDTO,
        user: UserContextDTO,
    ) -> CategoryDTO:
        """Create a new category: interceptors, duplicate-name check, event.

        Raises ``ValueError`` on duplicate name.
        """
        from app.schemas.category import CategoryCreate

        internal = CategoryCreate(**category_in.model_dump())
        category = await create_category(db, internal, user)
        dto = CategoryDTO.model_validate(category)
        return _stamp_module_ownership([category], [dto])[0]

    @writes
    async def update_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        category_id: UUID,
        category_in: CategoryUpdateDTO,
        user: UserContextDTO,
    ) -> CategoryDTO | None:
        """Update a category by ID. Returns the updated CategoryDTO or ``None``."""

        category = await get_by_id_async(db, organization_id, category_id)
        if category is None:
            return None

        from app.schemas.category import CategoryUpdate

        internal = CategoryUpdate(**category_in.model_dump(exclude_unset=True))
        updated = await update_category(db, category, internal, user)
        if not updated:
            return None
        dto = CategoryDTO.model_validate(updated)
        return _stamp_module_ownership([updated], [dto])[0]

    @writes
    async def rename_group_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        current_name: str,
        new_name: str | None,
        category_ids: list[UUID] | None = None,
        user: UserContextDTO,
    ) -> list[UUID]:
        """Rename a category group, or take it off the categories that carry it.

        Returns the ids of the categories changed.
        """
        from app.services._category_writes import rename_category_group

        return await rename_category_group(
            db,
            organization_id=organization_id,
            user=user,
            current_name=current_name,
            new_name=new_name,
            category_ids=category_ids,
        )

    @writes
    async def delete_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        category_id: UUID,
        user: UserContextDTO,
    ) -> bool:
        """Delete a category by ID. Returns ``True`` if deleted, ``False`` if not found."""

        category = await get_by_id_async(db, organization_id, category_id)
        if category is None:
            return False
        await delete_category(db, category, user)
        return True
