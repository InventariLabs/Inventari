from typing import Any

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_superuser
from app.core.contracts import UserContextDTO
from app.core.deps import get_async_db, get_current_user_context
from app.schemas.backups import BackupsOut
from app.schemas.sign_in_provider import (
    SignInConnection,
    SignInProviderIn,
    SignInProviderOut,
)
from app.services import backup_service, sign_in_provider_service
from app.services.admin_service import admin_service

router = APIRouter()


@router.get(
    '/stats/summary',
    response_model=dict,
    dependencies=[Depends(get_superuser)],
)
async def get_system_summary(
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Returns high-level system metrics."""
    return await admin_service.get_system_summary(db)


@router.get(
    '/stats/ai-usage',
    response_model=dict,
    dependencies=[Depends(get_superuser)],
)
async def get_ai_usage_stats(
    db: AsyncSession = Depends(get_async_db, scope='function'), days: int = 7
) -> Any:
    """Returns detailed AI usage statistics per organization."""
    return await admin_service.get_ai_usage_stats(db, days)


@router.get(
    '/stats/activity',
    response_model=dict,
    dependencies=[Depends(get_superuser)],
)
async def get_activity_stats(
    db: AsyncSession = Depends(get_async_db, scope='function'), days: int = 7
) -> Any:
    """Returns activity timeline."""
    return await admin_service.get_activity_stats(db, days)


@router.get(
    '/sign-in-provider',
    response_model=SignInProviderOut,
    dependencies=[Depends(get_superuser)],
)
async def get_sign_in_provider(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> SignInProviderOut:
    """The installation's sign-in provider; its secret is never returned."""
    return await sign_in_provider_service.read_async(db, current_user.organization_id)


@router.put(
    '/sign-in-provider',
    response_model=SignInProviderOut,
    dependencies=[Depends(get_superuser)],
)
async def save_sign_in_provider(
    given: SignInProviderIn,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> SignInProviderOut:
    """Save the sign-in provider.

    A connection that is turned on is tested first, and refused if the test
    fails. Turning passwords off needs a superuser who has already signed in
    through this connection.
    """
    await sign_in_provider_service.save_async(
        db,
        given,
        actor_id=current_user.id,
        actor_organization_id=current_user.organization_id,
    )
    return await sign_in_provider_service.read_async(db, current_user.organization_id)


@router.post(
    '/sign-in-provider/test',
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(get_superuser)],
)
async def test_sign_in_provider(
    given: SignInConnection,
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> None:
    """Try a connection without saving it."""
    await sign_in_provider_service.check_async(db, given)


@router.get(
    '/backups',
    response_model=BackupsOut,
    dependencies=[Depends(get_superuser)],
)
async def get_backups() -> BackupsOut:
    """The installation's backups, and whether they are still being made."""
    return await backup_service.read_async()


@router.post(
    '/backups/order',
    response_model=BackupsOut,
    status_code=status.HTTP_202_ACCEPTED,
)
async def order_backup(
    current_user: UserContextDTO = Depends(get_superuser),
) -> BackupsOut:
    """Order a backup now. The backup service starts it within seconds.

    Like the nightly one, it replaces the copy kept for today, this week and
    this month.
    """
    return await backup_service.order_async(current_user.id)
