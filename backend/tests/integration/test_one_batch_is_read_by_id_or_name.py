"""A module asks the stock API for the batches it names, and gets only those.

One by id, one of a product by the name on its label, several by id. Each stays
inside the organization that asks: another organization's batch answers the
same as one that does not exist.
"""

from __future__ import annotations

from uuid import UUID, uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.user import User


async def _product(db: AsyncSession, org_id: UUID) -> ProductTemplate:
    product = ProductTemplate(organization_id=org_id, name=f'Flour {uuid4()}')
    db.add(product)
    await db.flush()
    return product


async def _batch(db: AsyncSession, product: ProductTemplate, name: str) -> StockLot:
    batch = StockLot(
        organization_id=product.organization_id,
        product_template_id=product.id,
        name=name,
    )
    db.add(batch)
    await db.flush()
    return batch


@pytest.fixture
async def theirs(real_async_db_session: AsyncSession) -> StockLot:
    """A batch of another organization's, named like one of ours."""
    org = Organization(name='Elsewhere', enabled_modules=['core'])
    real_async_db_session.add(org)
    await real_async_db_session.flush()
    product = await _product(real_async_db_session, org.id)
    return await _batch(real_async_db_session, product, 'BATCH-1')


@pytest.mark.integration
@pytest.mark.asyncio
class TestOneBatchIsReadByIdOrName:
    async def test_by_id_answers_that_batch_and_no_foreign_one(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        theirs: StockLot,
    ) -> None:
        db, org_id = real_async_db_session, async_test_user.organization_id
        mine = await _batch(db, await _product(db, org_id), 'BATCH-1')

        found = await core_api.stock.get_lot_async(db, org_id, mine.id)

        assert found is not None
        assert (found.id, found.name) == (mine.id, 'BATCH-1')
        assert await core_api.stock.get_lot_async(db, org_id, theirs.id) is None
        assert await core_api.stock.get_lot_async(db, org_id, uuid4()) is None

    async def test_by_name_answers_the_batch_of_that_product_only(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        theirs: StockLot,
    ) -> None:
        db, org_id = real_async_db_session, async_test_user.organization_id
        product = await _product(db, org_id)
        mine = await _batch(db, product, 'BATCH-1')
        await _batch(db, await _product(db, org_id), 'BATCH-1')

        found = await core_api.stock.get_lot_by_name_async(
            db, org_id, product.id, 'BATCH-1'
        )

        assert found is not None
        assert found.id == mine.id
        assert (
            await core_api.stock.get_lot_by_name_async(
                db, org_id, product.id, 'BATCH-2'
            )
            is None
        )
        assert (
            await core_api.stock.get_lot_by_name_async(
                db, org_id, theirs.product_template_id, 'BATCH-1'
            )
            is None
        )

    async def test_by_ids_answers_the_named_batches_of_this_organization(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        theirs: StockLot,
    ) -> None:
        db, org_id = real_async_db_session, async_test_user.organization_id
        first = await _batch(db, await _product(db, org_id), 'BATCH-1')
        second = await _batch(db, await _product(db, org_id), 'BATCH-2')
        await _batch(db, await _product(db, org_id), 'NOT-ASKED-FOR')

        found = await core_api.stock.get_lots_by_ids_async(
            db, org_id, [first.id, second.id, theirs.id, uuid4()]
        )

        assert {lot.id for lot in found} == {first.id, second.id}
        assert await core_api.stock.get_lots_by_ids_async(db, org_id, []) == []
