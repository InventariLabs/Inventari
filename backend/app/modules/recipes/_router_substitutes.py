"""Naming what stands in for an ingredient, and choosing it for a recipe line."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.deps import get_async_db, get_current_user_context, require_org
from app.core.exceptions import NotFoundException

from ._substitutes import (
    choose_substitute,
    drop_choices,
    name_substitute,
    remove_substitute,
)
from .models import RecipeIngredient
from .schemas import LinkIngredientTemplateRequest
from .services import get_recipe

_LINE = '/{recipe_id}/ingredients/{ingredient_id}'


async def _line(
    db: AsyncSession, org_id: UUID, recipe_id: UUID, ingredient_id: UUID
) -> RecipeIngredient:
    recipe = await get_recipe(db, recipe_id, org_id)
    if not recipe:
        raise NotFoundException('recipe')
    line = next((i for i in recipe.ingredients if i.id == ingredient_id), None)
    if line is None:
        raise NotFoundException('ingredient')
    return line


def register_substitute_routes(router: APIRouter) -> None:
    @router.post(f'{_LINE}/substitutes', status_code=status.HTTP_204_NO_CONTENT)
    async def name_ingredient_substitute(
        recipe_id: UUID,
        ingredient_id: UUID,
        data: LinkIngredientTemplateRequest,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> None:
        """Remember that a product stands in for what this line asks for.

        It holds for every recipe of the organization.
        """
        line = await _line(db, org_id, recipe_id, ingredient_id)
        await name_substitute(db, org_id, line, data.template_id)

    @router.delete(
        f'{_LINE}/substitutes/{{template_id}}',
        status_code=status.HTTP_204_NO_CONTENT,
    )
    async def remove_ingredient_substitute(
        recipe_id: UUID,
        ingredient_id: UUID,
        template_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> None:
        """Forget that a product stands in for what this line asks for.

        It holds for every recipe of the organization, in both directions.
        """
        line = await _line(db, org_id, recipe_id, ingredient_id)
        await remove_substitute(db, org_id, line, template_id)

    @router.put(f'{_LINE}/substitute', status_code=status.HTTP_204_NO_CONTENT)
    async def use_ingredient_substitute(
        recipe_id: UUID,
        ingredient_id: UUID,
        data: LinkIngredientTemplateRequest,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> None:
        """Cook this line with a named substitute, until it is cooked or undone."""
        line = await _line(db, org_id, recipe_id, ingredient_id)
        await choose_substitute(db, org_id, line, data.template_id)

    @router.delete(f'{_LINE}/substitute', status_code=status.HTTP_204_NO_CONTENT)
    async def drop_ingredient_substitute(
        recipe_id: UUID,
        ingredient_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> None:
        line = await _line(db, org_id, recipe_id, ingredient_id)
        await drop_choices(db, org_id, [line.id])
