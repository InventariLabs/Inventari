"""Module-safe access to DocumentTemplate management.

The write methods flush and return; the caller owns the commit.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.public_api._access import reads, writes
from app.core.template_schemas import DocumentTemplateSchema


class CoreTemplatesAPI:
    """Public Core API for document template CRUD."""

    @reads
    async def list_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        module: str,
        built_ins: list[tuple[str, str, str]] | None = None,
    ) -> list[DocumentTemplateSchema]:
        """The organization's own templates.

        With ``built_ins``, each copy also says whether its built-in has changed since
        it was copied, and whether the copy differs from it.
        """
        from app.services import template_crud

        templates = await template_crud.list_templates_async(
            db, organization_id, module
        )
        if built_ins is None:
            return [DocumentTemplateSchema.model_validate(t) for t in templates]
        return [
            DocumentTemplateSchema.model_validate(t).model_copy(
                update={
                    'source_outdated': template_crud.builtin_has_moved_on(t, built_ins),
                    'source_modified': template_crud.differs_from_builtin(t, built_ins),
                }
            )
            for t in templates
        ]

    @writes
    async def copy_builtin_alongside_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        module: str,
        user_id: UUID,
        template_id: UUID,
        built_ins: list[tuple[str, str, str]],
        names: dict[str, str] | None = None,
    ) -> DocumentTemplateSchema:
        """Copy the current built-in next to the organization's own copy.

        Never over it, so an upgrade does not discard the organization's edits. The new
        template does not become the default.
        """
        from app.services import template_crud

        created = await template_crud.copy_builtin_alongside_async(
            db=db,
            org_id=organization_id,
            module=module,
            user_id=user_id,
            template_id=template_id,
            built_ins=built_ins,
            names=names,
        )
        return DocumentTemplateSchema.model_validate(created)

    @writes
    async def reset_to_builtin_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        module: str,
        user: UserContextDTO,
        template_id: UUID,
        built_ins: list[tuple[str, str, str]],
    ) -> DocumentTemplateSchema:
        """Overwrite a copy's body with its built-in, keeping name and default.

        Raises ``NotFoundException`` when the template does not exist or was
        not copied from a built-in.
        """
        from app.services import template_crud

        reset = await template_crud.reset_to_builtin_async(
            db=db,
            org_id=organization_id,
            module=module,
            user_id=user.id,
            template_id=template_id,
            built_ins=built_ins,
        )
        return DocumentTemplateSchema.model_validate(reset)

    @reads
    async def get_async(
        self, db: AsyncSession, organization_id: UUID, template_id: UUID, module: str
    ) -> DocumentTemplateSchema | None:
        from app.services import template_crud

        template = await template_crud.get_template_async(
            db, organization_id, template_id, module
        )
        return DocumentTemplateSchema.model_validate(template) if template else None

    @reads
    async def get_default_async(
        self, db: AsyncSession, organization_id: UUID, module: str, document_type: str
    ) -> DocumentTemplateSchema | None:
        """Get the default template for ``(module, document_type)``."""
        from app.services import template_crud

        template = await template_crud.get_default_template_async(
            db, organization_id, module, document_type
        )
        return DocumentTemplateSchema.model_validate(template) if template else None

    @writes
    async def create_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        module: str,
        user_id: UUID,
        name: str,
        body_html: str,
        document_type: str = 'DEFAULT',
        is_default: bool = False,
        partials: dict[str, str] | None = None,
        templates_dir: Path | None = None,
        check_context: dict[str, Any] | None = None,
    ) -> DocumentTemplateSchema:
        from app.services import template_crud

        template = await template_crud.create_template_async(
            db=db,
            org_id=organization_id,
            module=module,
            user_id=user_id,
            name=name,
            body_html=body_html,
            document_type=document_type,
            is_default=is_default,
            partials=partials,
            templates_dir=templates_dir,
            check_context=check_context,
        )
        return DocumentTemplateSchema.model_validate(template)

    @writes
    async def update_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_id: UUID,
        module: str,
        *,
        name: str | None = None,
        body_html: str | None = None,
        document_type: str | None = None,
        is_default: bool | None = None,
        partials: dict[str, str] | None = None,
        user_id: UUID | None = None,
        templates_dir: Path | None = None,
        check_context: dict[str, Any] | None = None,
    ) -> DocumentTemplateSchema:
        """Raises ``NotFoundException`` when the template does not exist.

        *user_id* names who made the change in the organization log; None when nobody
        did (a migration, a seeding pass).
        """
        from app.services import template_crud

        template = await template_crud.update_template_async(
            db=db,
            org_id=organization_id,
            template_id=template_id,
            module=module,
            name=name,
            body_html=body_html,
            document_type=document_type,
            is_default=is_default,
            partials=partials,
            user_id=user_id,
            templates_dir=templates_dir,
            check_context=check_context,
        )
        return DocumentTemplateSchema.model_validate(template)

    @writes
    async def delete_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_id: UUID,
        module: str,
        user_id: UUID | None = None,
    ) -> None:
        """Raises ``NotFoundException`` when the template does not exist."""
        from app.services import template_crud

        await template_crud.delete_template_async(
            db, organization_id, template_id, module, user_id=user_id
        )

    @writes
    async def seed_defaults_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        module: str,
        user_id: UUID,
        built_ins: list[tuple[str, str, str]],
        partials: dict[str, str] | None = None,
        names: dict[str, str] | None = None,
    ) -> list[DocumentTemplateSchema]:
        """Seed built-in templates; existing names are skipped (idempotent)."""
        from app.services import template_crud

        created = await template_crud.seed_default_templates_async(
            db=db,
            org_id=organization_id,
            module=module,
            user_id=user_id,
            built_ins=built_ins,
            partials=partials,
            names=names,
        )
        return [DocumentTemplateSchema.model_validate(t) for t in created]
