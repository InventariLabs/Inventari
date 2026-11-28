"""A run leaves DRAFT once: a cancel and a completion meeting on it serialize.

Completing a run and cancelling it both lock the run's row before they read
its status, so whichever commits second finds the run no longer a draft and
is refused. Each test holds the run in one transaction as one side would and
sends the other side meanwhile: it must wait for the holder and then be
refused. The holder locks the row with its own ``FOR UPDATE``, so what each
test measures is the lock the arriving side takes, not the holder's.
"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator, Coroutine
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.core.contracts import UserContextDTO
from app.core.exceptions import ServiceRejectionError
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.maker.models import BoMLine, MakerRecipe, ProductionOrder
from app.modules.maker.production_service import cancel_order, complete_production
from tests.integration._shelf import put_on_shelf

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


def _async_test_url() -> str:
    return settings.DATABASE_URL.replace('postgresql://', 'postgresql+asyncpg://', 1)


class _Run:
    org_id: UUID
    order_id: UUID
    user: UserContextDTO


@pytest.fixture
async def draft_run(real_async_db_session: AsyncSession) -> _Run:
    """A committed draft whose one ingredient is on the shelf: it can be made."""
    db = real_async_db_session
    org = Organization(
        name=f'Run race {uuid.uuid4().hex[:6]}',
        enabled_modules=['core', 'items', 'locations', 'maker'],
    )
    db.add(org)
    await db.flush()
    user = await ModuleTestHelper.create_user_async(
        db, org, email=f'race_{uuid.uuid4().hex[:8]}@test.com', role='admin'
    )
    shelf = StorageLocation(organization_id=org.id, created_by=user.id, name='Bench')
    output = ProductTemplate(organization_id=org.id, name='Jam')
    sugar = ProductTemplate(organization_id=org.id, name='Sugar')
    db.add_all([shelf, output, sugar])
    await db.flush()
    recipe = MakerRecipe(
        organization_id=org.id,
        output_template_id=output.id,
        name='Jam',
        batch_yield_qty=Decimal('1'),
        is_default=True,
    )
    db.add(recipe)
    await db.flush()
    db.add(
        BoMLine(
            organization_id=org.id,
            recipe_id=recipe.id,
            parent_template_id=output.id,
            child_template_id=sugar.id,
            qty_per_batch=Decimal('1'),
            unit='kg',
        )
    )
    await put_on_shelf(db, user, sugar, shelf.id, Decimal('10'))
    order = ProductionOrder(
        organization_id=org.id,
        output_template_id=output.id,
        recipe_id=recipe.id,
        planned_qty=Decimal('1'),
        output_storage_location_id=shelf.id,
        status='DRAFT',
        created_by=user.id,
    )
    db.add(order)
    await db.commit()
    run = _Run()
    run.org_id, run.order_id = org.id, order.id
    run.user = UserContextDTO(id=user.id, organization_id=org.id)
    return run


@pytest.fixture
async def two_sessions() -> AsyncIterator[tuple[AsyncSession, AsyncSession]]:
    engine = create_async_engine(_async_test_url(), echo=False, poolclass=NullPool)
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    try:
        async with factory() as holding, factory() as arriving:
            yield holding, arriving
    finally:
        await engine.dispose()


async def _held_while(
    holding: AsyncSession,
    run: _Run,
    holder_leaves_it: str,
    arrival: Coroutine[Any, Any, object],
) -> asyncio.Task[object]:
    """Lock the run, move it to *holder_leaves_it*, send *arrival*, commit."""
    held = (
        await holding.execute(
            select(ProductionOrder)
            .where(ProductionOrder.id == run.order_id)
            .with_for_update()
        )
    ).scalar_one()
    held.status = holder_leaves_it
    await holding.flush()

    arriving = asyncio.create_task(arrival)
    await asyncio.sleep(0.3)
    assert not arriving.done(), 'the arriving side did not wait for the holder'
    await holding.commit()
    return arriving


async def _refused(
    arriving: asyncio.Task[object], session: AsyncSession, holder_left_it: str
) -> None:
    """Refused for the status the holder left, not for anything else."""
    with pytest.raises(ServiceRejectionError) as refusal:
        await arriving
    assert refusal.value.kwargs.get('status') == holder_left_it
    await session.rollback()


async def test_a_cancel_arriving_during_a_completion_is_refused(
    draft_run: _Run, two_sessions: tuple[AsyncSession, AsyncSession]
) -> None:
    holding, arriving = two_sessions
    cancel = await _held_while(
        holding,
        draft_run,
        'COMPLETED',
        cancel_order(arriving, draft_run.org_id, draft_run.order_id, draft_run.user),
    )
    await _refused(cancel, arriving, 'COMPLETED')


async def test_a_completion_arriving_during_a_cancel_is_refused(
    draft_run: _Run, two_sessions: tuple[AsyncSession, AsyncSession]
) -> None:
    holding, arriving = two_sessions
    completion = await _held_while(
        holding,
        draft_run,
        'CANCELLED',
        complete_production(
            arriving, draft_run.org_id, draft_run.order_id, draft_run.user
        ),
    )
    await _refused(completion, arriving, 'CANCELLED')

    status = await holding.scalar(
        select(ProductionOrder.status).where(ProductionOrder.id == draft_run.order_id)
    )
    assert status == 'CANCELLED'
