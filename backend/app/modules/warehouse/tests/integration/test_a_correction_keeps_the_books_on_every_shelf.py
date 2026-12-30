"""A correction keeps records, journal and cost layers in step on every shelf.

The goods of a posted document rarely stay where it left them: a transfer is
corrected after it moved them, a receipt after they were carried elsewhere, an
issue after the record was used up. Each case reads all three books per shelf,
because a correction that restates only one of them loses or invents stock.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMove
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.modules.warehouse._document_workflow_crud import update_document
from app.modules.warehouse._document_workflow_transitions import (
    complete_document,
    confirm_document,
    post_new_document,
)
from app.modules.warehouse._types import ReturnedLine
from app.modules.warehouse.document_correction_service import (
    create_correction,
    get_corrections_for_document,
    undo_document,
)
from app.modules.warehouse.document_profile_service import create_default_profile
from app.modules.warehouse.document_query_service import get_document
from app.modules.warehouse.document_return_service import create_return
from app.modules.warehouse.models.document import DocumentLine
from app.modules.warehouse.schemas import (
    DocumentComplete,
    DocumentCreate,
    DocumentLineCreate,
    DocumentSchema,
    DocumentUpdate,
)
from app.seed_profiles.base import seed_neutral_storage_types

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


@dataclass
class Scene:
    """One product and three shelves, A, B and C."""

    db: AsyncSession
    organization_id: UUID
    user_id: UUID
    template_id: UUID
    shelves: dict[str, UUID]

    async def books(self) -> dict[str, tuple[Decimal, Decimal, Decimal]]:
        """What each shelf holds by its records, its journal and its cost layers;
        a shelf with nothing in any of the three is left out.
        """
        books = {}
        for name, shelf in self.shelves.items():
            figures = (
                await self._sum(
                    select(func.sum(Item.quantity)).where(
                        Item.template_id == self.template_id,
                        Item.storage_location_id == shelf,
                        Item.is_deleted.is_(False),
                    )
                ),
                await self._moved(StockMove.to_location_id == shelf)
                - await self._moved(StockMove.from_location_id == shelf),
                # A layer is its record's by name, else by the line that wrote it.
                await self._sum(
                    select(func.sum(StockValuationLayer.remaining_qty))
                    .outerjoin(
                        DocumentLine,
                        DocumentLine.id == StockValuationLayer.document_line_id,
                    )
                    .join(
                        Item,
                        Item.id
                        == func.coalesce(
                            StockValuationLayer.item_id, DocumentLine.item_id
                        ),
                    )
                    .where(
                        StockValuationLayer.product_template_id == self.template_id,
                        Item.storage_location_id == shelf,
                    )
                ),
            )
            if any(figures):
                books[name] = figures
        return books

    async def layers_total(self) -> Decimal:
        """Every unit the cost layers still carry, whichever record claims it."""
        return await self._sum(
            select(func.sum(StockValuationLayer.remaining_qty)).where(
                StockValuationLayer.product_template_id == self.template_id
            )
        )

    async def _sum(self, statement: Any) -> Decimal:
        return Decimal(str(await self.db.scalar(statement) or 0))

    async def _moved(self, end: Any) -> Decimal:
        return await self._sum(
            select(func.sum(StockMove.quantity)).where(
                StockMove.product_template_id == self.template_id,
                StockMove.state == 'done',
                end,
            )
        )

    async def post(
        self,
        doc_type: str,
        quantity: str,
        *,
        source: str | None = None,
        target: str | None = None,
        item_id: UUID | None = None,
    ) -> Any:
        return await post_new_document(
            self.db,
            self.organization_id,
            DocumentCreate(
                type=doc_type,
                source_location_id=self.shelves[source] if source else None,
                target_location_id=self.shelves[target] if target else None,
                lines=[
                    DocumentLineCreate(
                        item_id=item_id,
                        product_template_id=self.template_id,
                        expected_quantity=Decimal(quantity),
                        unit_price=Decimal('2.00'),
                    )
                ],
            ),
            self.user_id,
        )

    async def receive(self, quantity: str, shelf: str = 'A') -> tuple[Any, UUID]:
        doc = await self.post('IN', quantity, target=shelf)
        return doc, doc.lines[0].item_id

    async def carry(self, item_id: UUID, shelf: str) -> None:
        """Move the whole record by hand, journalled like any move."""
        await core_api.items.transfer_async(
            self.db,
            self.organization_id,
            item_id,
            self.shelves[shelf],
            user_id=self.user_id,
        )

    async def correct(self, original: Any, *deltas: str) -> Any:
        correction = await self.draft_correction(original, *deltas)
        await self.complete(correction)
        return correction

    async def draft_correction(self, original: Any, *deltas: str) -> Any:
        return await create_correction(
            self.db,
            original.id,
            [
                {'original_line_number': 1, 'quantity_delta': Decimal(delta)}
                for delta in deltas
            ],
            self.organization_id,
            self.user_id,
            reason_code='DATA_ENTRY_ERROR',
        )

    async def complete(self, doc: Any) -> None:
        doc = await confirm_document(
            self.db, self.organization_id, doc.id, self.user_id
        )
        if doc.status == 'CONFIRMED':
            await complete_document(
                self.db,
                self.organization_id,
                doc.id,
                self.user_id,
                DocumentComplete(complete_as_planned=True),
            )

    async def stated_by(self, original: Any) -> tuple[Decimal, Decimal]:
        """The quantity the original's line now states, and what it can give back."""
        doc = await get_document(self.db, self.organization_id, original.id)
        line = DocumentSchema.model_validate(doc).lines[0]
        assert line.returnable_quantity is not None
        moved = (
            line.done_quantity
            if line.corrected_quantity is None
            else line.corrected_quantity
        )
        return moved, line.returnable_quantity


@pytest.fixture
async def scene(real_async_db_session: AsyncSession) -> Scene:
    db = real_async_db_session
    organization = Organization(
        name=f'Correction books {uuid4().hex[:8]}',
        enabled_modules=['core', 'items', 'locations', 'categories', 'warehouse'],
    )
    db.add(organization)
    await db.flush()
    await db.run_sync(
        lambda session: seed_neutral_storage_types(
            session, organization_id=organization.id, commit=False
        )
    )
    user = await ModuleTestHelper.create_user_async(
        db, organization, email=f'books-{uuid4().hex[:8]}@example.test'
    )
    storage_type = StorageType(
        name='Shelf',
        type_code=f'SHELF_{uuid4().hex[:6]}',
        behavior_mode='NONE',
        organization_id=organization.id,
    )
    template = ProductTemplate(name='Jar', organization_id=organization.id)
    db.add_all([storage_type, template])
    await db.flush()
    shelves = {
        name: StorageLocation(
            organization_id=organization.id,
            storage_type_id=storage_type.id,
            name=name,
            created_by=user.id,
        )
        for name in ('A', 'B', 'C')
    }
    db.add_all(shelves.values())
    await db.commit()
    await create_default_profile(db, organization.id)
    return Scene(
        db=db,
        organization_id=organization.id,
        user_id=user.id,
        template_id=template.id,
        shelves={name: shelf.id for name, shelf in shelves.items()},
    )


def _all(quantity: str) -> tuple[Decimal, Decimal, Decimal]:
    """A shelf whose records, journal and layers all say *quantity*."""
    return (Decimal(quantity),) * 3


class TestATransferCorrected:
    """Each correction is a transfer of its own, for the difference."""

    async def moved(
        self, scene: Scene, quantity: str, *, held: str = '10'
    ) -> tuple[Any, UUID]:
        """A completed transfer of *quantity* from A to B, out of *held* received."""
        _, record = await scene.receive(held)
        transfer = await scene.post(
            'INT', quantity, source='A', target='B', item_id=record
        )
        return transfer, record

    @pytest.mark.parametrize(
        ('delta', 'left_on_a', 'left_on_b'),
        [('-3', '3', '7'), ('-10', '10', '0')],
    )
    async def test_fewer_moved_than_booked_go_back_to_the_source(
        self, scene: Scene, delta: str, left_on_a: str, left_on_b: str
    ) -> None:
        transfer, _ = await self.moved(scene, '10')

        correction = await scene.correct(transfer, delta)

        assert correction.type == 'INT'
        expected = {'A': _all(left_on_a), 'B': _all(left_on_b)}
        assert await scene.books() == {
            shelf: figures for shelf, figures in expected.items() if any(figures)
        }
        assert await scene.layers_total() == Decimal('10')
        assert await scene.stated_by(transfer) == (
            Decimal(left_on_b),
            Decimal(left_on_b),
        )

    @pytest.mark.parametrize(
        ('delta', 'left_on_a', 'left_on_b'),
        [('-3', '13', '7'), ('2', '8', '12')],
    )
    async def test_part_of_a_record_moved_is_corrected_on_both_shelves(
        self, scene: Scene, delta: str, left_on_a: str, left_on_b: str
    ) -> None:
        transfer, _ = await self.moved(scene, '10', held='20')

        await scene.correct(transfer, delta)

        assert await scene.books() == {'A': _all(left_on_a), 'B': _all(left_on_b)}
        assert await scene.layers_total() == Decimal('20')

    async def test_more_moved_than_booked_leave_the_source_too(
        self, scene: Scene
    ) -> None:
        transfer, _ = await self.moved(scene, '8')

        await scene.correct(transfer, '2')

        assert await scene.books() == {'B': _all('10')}
        assert await scene.layers_total() == Decimal('10')
        assert await scene.stated_by(transfer) == (Decimal('10'), Decimal('10'))

    async def test_more_is_taken_from_as_many_records_as_it_needs(
        self, scene: Scene
    ) -> None:
        transfer, _ = await self.moved(scene, '8')
        # Two records on A now: what never left, and what came back.
        await scene.correct(transfer, '-3')

        correction = await scene.correct(transfer, '4')

        assert len(correction.lines) == 2
        assert await scene.books() == {'A': _all('1'), 'B': _all('9')}
        assert await scene.stated_by(transfer) == (Decimal('9'), Decimal('9'))

    async def test_the_original_lists_it_as_a_correction_not_a_return(
        self, scene: Scene
    ) -> None:
        transfer, _ = await self.moved(scene, '8')
        fewer = await scene.correct(transfer, '-3')
        more = await scene.correct(transfer, '1')

        listed = await get_corrections_for_document(
            scene.db, transfer.id, scene.organization_id
        )

        stated: Any = {doc.id: doc for doc in listed}
        assert [
            (line['quantity_delta'], line['resulting_quantity'])
            for correction in (fewer, more)
            for line in stated[correction.id].correction_lines
        ] == [(Decimal('-3'), Decimal('5')), (Decimal('1'), Decimal('6'))]
        original: Any = await get_document(scene.db, scene.organization_id, transfer.id)
        assert original.returns == []

    async def test_an_edited_draft_still_restates_the_original(
        self, scene: Scene
    ) -> None:
        transfer, _ = await self.moved(scene, '8')
        draft = await scene.draft_correction(transfer, '2')
        edited = draft.lines[0]

        await update_document(
            scene.db,
            scene.organization_id,
            draft.id,
            DocumentUpdate(
                lines=[
                    DocumentLineCreate(
                        item_id=edited.item_id,
                        product_template_id=edited.product_template_id,
                        expected_quantity=Decimal('1'),
                    )
                ]
            ),
            scene.user_id,
        )
        await scene.complete(draft)

        assert await scene.stated_by(transfer) == (Decimal('9'), Decimal('9'))

    async def test_more_than_the_source_holds_is_refused(self, scene: Scene) -> None:
        transfer, _ = await self.moved(scene, '9')

        with pytest.raises(ServiceRejectionError) as refused:
            await scene.correct(transfer, '2')

        assert refused.value.key == 'document_correction_source_lacks'
        assert str(refused.value).count('1')
        assert await scene.books() == {'A': _all('1'), 'B': _all('9')}

    @pytest.mark.parametrize('shelf', ['A', 'C'])
    async def test_fewer_are_refused_once_the_goods_were_carried_off(
        self, scene: Scene, shelf: str
    ) -> None:
        transfer, record = await self.moved(scene, '10')
        await scene.carry(record, shelf)

        with pytest.raises(ServiceRejectionError) as refused:
            await scene.correct(transfer, '-3')

        assert refused.value.key == 'document_insufficient_stock_record_elsewhere'
        assert await scene.books() == {shelf: _all('10')}

    async def test_lines_going_both_ways_are_refused(self, scene: Scene) -> None:
        transfer, _ = await self.moved(scene, '8')

        with pytest.raises(ServiceRejectionError) as refused:
            await scene.draft_correction(transfer, '1', '-1')

        assert refused.value.key == 'document_correction_both_directions'

    @pytest.mark.parametrize('delta', ['-3', '2'])
    async def test_a_correction_is_not_corrected_returned_or_undone(
        self, scene: Scene, delta: str
    ) -> None:
        transfer, _ = await self.moved(scene, '8')
        correction = await scene.correct(transfer, delta)
        organization_id, user_id = scene.organization_id, scene.user_id
        lines: list[ReturnedLine] = [
            {'original_line_number': 1, 'return_quantity': Decimal('1')}
        ]

        with pytest.raises(ServiceRejectionError) as corrected:
            await scene.draft_correction(correction, '-1')
        with pytest.raises(ServiceRejectionError) as returned:
            await create_return(
                scene.db, correction.id, lines, organization_id, user_id
            )
        with pytest.raises(ServiceRejectionError) as undone:
            await undo_document(scene.db, organization_id, correction.id, user_id)

        assert {refused.value.key for refused in (corrected, returned, undone)} == {
            'document_is_a_correction'
        }


class TestACorrectionAfterTheGoodsMoved:
    async def test_a_receipt_is_corrected_where_the_record_stands(
        self, scene: Scene
    ) -> None:
        receipt, record = await scene.receive('10')
        await scene.carry(record, 'B')

        await scene.correct(receipt, '-2')

        assert await scene.books() == {'B': _all('8')}

    async def test_an_issue_is_corrected_where_the_record_stands(
        self, scene: Scene
    ) -> None:
        _, record = await scene.receive('10')
        issue = await scene.post('OUT', '4', source='A', item_id=record)
        await scene.carry(record, 'B')

        # One fewer left than was booked, so one comes back.
        await scene.correct(issue, '-1')

        assert await scene.books() == {'B': _all('7')}

    async def test_a_record_used_up_comes_back_to_its_shelf_in_all_three(
        self, scene: Scene
    ) -> None:
        _, record = await scene.receive('5')
        issue = await scene.post('OUT', '5', source='A', item_id=record)

        await scene.correct(issue, '-2')

        assert await scene.books() == {'A': _all('2')}
        assert await scene.layers_total() == Decimal('2')

    async def test_an_adjustment_of_a_record_used_up_lands_on_its_shelf(
        self, scene: Scene
    ) -> None:
        _, record = await scene.receive('5')
        await scene.post('OUT', '5', source='A', item_id=record)

        await scene.post('ADJUSTMENT', '2', item_id=record)

        assert await scene.books() == {'A': _all('2')}
