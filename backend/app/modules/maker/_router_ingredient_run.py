"""A run started from its ingredients: the estimate and a recipe's yields."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.deps import get_async_db, get_current_user_context, require_org
from app.core.exceptions import map_service_errors

from . import ingredient_run, production_service
from ._schemas_ingredient_run import EstimateRead, EstimateRequest, RecipeYields

router = APIRouter(tags=['maker'])


@router.post('/production/orders/estimate', response_model=EstimateRead)
@map_service_errors
async def estimate_run(
    data: EstimateRequest,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> EstimateRead:
    """What the ingredients put in would give, and how that was reached.

    Read-only. Without ``ingredients`` it answers for one batch of the recipe,
    which is where the form starts. An estimate that cannot be given is not
    refused here: ``problem`` and the ingredients named with it say why.
    """
    return await production_service.estimate_run(db, org_id, data)


@router.get('/recipes/{recipe_id}/yields', response_model=RecipeYields)
@map_service_errors
async def get_recipe_yields(
    recipe_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RecipeYields:
    """The yields of the recipe's recent runs from ingredients, and their average."""
    return await ingredient_run.recipe_yields(db, org_id, recipe_id)
