"""A module changes and cancels a document it created, and keeps its lines' rest.

A module with orders of its own (a customer order holding its goods through a
dispatch) creates the dispatch through ``warehouse_api`` and follows the
order afterwards. The document records which module created it; only that
module may change its lines or cancel it, and only while the warehouse has
not started on it. Lowering releases, raising holds more or refuses naming
the record, and a refusal leaves everything as it was. A module may also
claim the unshipped rest of its lines, so completing short leaves no
backorder for them.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import Session

from app.core.contracts import DocumentLineToPostDTO, DocumentToPostDTO
from app.core.interceptors import InterceptorError
from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.stock_reservation import StockReservation
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.approvals.models import ApprovalWorkflow
from app.modules.warehouse._picking_helpers import start_pick_session_async
from app.modules.warehouse.models import (
    Document,
    DocumentLine,
    DocumentStatus,
    WmsPickLine,
)
from app.modules.warehouse.schemas import DocumentCreate, DocumentLineCreate
from app.modules.warehouse.tests.integration._documents import (
    DOCUMENTS,
    confirm_document,
    create_document,
)
from app.modules.warehouse.warehouse_api import (
    DocumentChangeRefusedError,
    warehouse_api,
)
from tests.integration._shelf import run_in_async_session

_MODULE = 'customer_orders'


class _Scene:
    """The organization's people and stock, and the module's dispatches."""

    def __init__(
        self,
        engine: AsyncEngine,
        db: Session,
        org: Organization,
        user: User,
        partner: Partner,
        shelf: StorageLocation,
        item: Item,
    ) -> None:
        self.engine = engine
        self.db = db
        self.org = org
        self.user = user
        self.partner = partner
        self.shelf = shelf
        self.item = item

    def line(self, quantity: int, **fields: Any) -> DocumentLineCreate:
        return DocumentLineCreate(
            item_id=self.item.id,
            product_template_id=self.item.template_id,
            expected_quantity=Decimal(quantity),
            unit_price=Decimal('10.00'),
            **fields,
        )

    def dispatch(
        self,
        *quantities: int,
        module: str | None = _MODULE,
        line_meta: dict[str, Any] | None = None,
    ) -> Document:
        """A confirmed dispatch of the stock record, created by *module*."""
        data = DocumentCreate(
            type='OUT',
            partner_id=self.partner.id,
            source_location_id=self.shelf.id,
            lines=[self.line(q, meta_data=line_meta) for q in quantities],
        )

        async def _create(db: AsyncSession) -> UUID:
            doc = await warehouse_api.create_and_confirm_document_async(
                db, self.org.id, data, self.user.id, module=module
            )
            return doc.id

        self.db.commit()
        return self.document(run_in_async_session(self.engine, _create))

    def document(self, doc_id: UUID) -> Document:
        self.db.expire_all()
        doc = self.db.get(Document, doc_id)
        assert doc is not None
        return doc

    def change(self, doc_id: UUID, module: str = _MODULE, **change: Any) -> Document:
        async def _change(db: AsyncSession) -> UUID:
            doc = await warehouse_api.change_document_lines_async(
                db, self.org.id, doc_id, module, self.user.id, **change
            )
            return doc.id

        self.db.commit()
        return self.document(run_in_async_session(self.engine, _change))

    def refusal(
        self, doc_id: UUID, module: str = _MODULE, **change: Any
    ) -> DocumentChangeRefusedError:
        """The refusal *change* meets, caught inside the caller's transaction.

        The caller goes on and commits after catching it, as a module showing
        the refusal on its own line does: whatever the change began must not
        reach the database with that commit.
        """

        async def _change(db: AsyncSession) -> DocumentChangeRefusedError:
            try:
                await warehouse_api.change_document_lines_async(
                    db, self.org.id, doc_id, module, self.user.id, **change
                )
            except DocumentChangeRefusedError as exc:
                return exc
            raise AssertionError('the change was not refused')

        self.db.commit()
        refused = run_in_async_session(self.engine, _change)
        self.db.expire_all()
        return refused

    def cancel(self, doc_id: UUID, module: str = _MODULE) -> Document:
        async def _cancel(db: AsyncSession) -> UUID:
            doc = await warehouse_api.cancel_document_async(
                db, self.org.id, doc_id, module, self.user.id
            )
            return doc.id

        self.db.commit()
        return self.document(run_in_async_session(self.engine, _cancel))

    def held(self, line_id: UUID) -> Decimal:
        """What the reservations of one document line hold."""
        self.db.expire_all()
        return cast(
            Decimal,
            self.db.scalar(
                select(func.coalesce(func.sum(StockReservation.quantity), 0)).where(
                    StockReservation.document_line_id == line_id
                )
            ),
        )

    def held_by_document(self, doc_id: UUID) -> Decimal:
        self.db.expire_all()
        return cast(
            Decimal,
            self.db.scalar(
                select(func.coalesce(func.sum(StockReservation.quantity), 0)).where(
                    StockReservation.document_id == doc_id
                )
            ),
        )

    def journal(self, doc_id: UUID, reason: str) -> list[AuditLog]:
        self.db.expire_all()
        return list(
            self.db.scalars(
                select(AuditLog).where(
                    AuditLog.target_id == doc_id, AuditLog.reason == reason
                )
            ).all()
        )


@pytest.fixture
def scene(
    async_engine_fixture: AsyncEngine,
    db_session: Session,
    doc_org: Organization,
    doc_user: User,
    doc_partner: Partner,
    doc_source_location: StorageLocation,
    doc_stock_item: Item,
) -> _Scene:
    return _Scene(
        async_engine_fixture,
        db_session,
        doc_org,
        doc_user,
        doc_partner,
        doc_source_location,
        doc_stock_item,
    )


def _lines(doc: Document) -> list[DocumentLine]:
    return sorted(doc.lines, key=lambda line: line.line_number)


def _set_approval_threshold(
    client: TestClient, headers: dict[str, str], threshold: str
) -> None:
    """The profile's value rule: a document over this needs a sign-off."""
    profile = client.get('/api/v1/warehouse/profile', headers=headers).json()
    resp = client.put(
        '/api/v1/warehouse/profile',
        headers=headers,
        json={
            **{
                k: v
                for k, v in profile.items()
                if k not in ('id', 'organization_id', 'created_at', 'updated_at')
            },
            'approval_threshold': threshold,
            'approval_required_for_types': [],
            'value_tracking_enabled': True,
        },
    )
    assert resp.status_code == status.HTTP_200_OK, resp.text


@pytest.mark.integration
class TestAModuleChangesADocumentItCreated:
    def test_the_document_records_the_module_that_created_it(
        self,
        scene: _Scene,
        client: TestClient,
        doc_auth_headers: dict[str, str],
    ) -> None:
        made = scene.dispatch(5)
        by_hand = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'OUT',
                'partner_id': str(scene.partner.id),
                'source_location_id': str(scene.shelf.id),
                'lines': [{'item_id': str(scene.item.id), 'expected_quantity': 1}],
            },
        )

        assert made.created_by_module == _MODULE
        assert scene.document(UUID(by_hand['id'])).created_by_module is None
        (created,) = scene.db.scalars(
            select(AuditLog).where(
                AuditLog.target_id == made.id, AuditLog.action == 'CREATE'
            )
        ).all()
        assert created.snapshot is not None
        assert created.snapshot['module'] == _MODULE

    def test_lowering_a_line_releases_the_difference_and_is_journaled(
        self, scene: _Scene
    ) -> None:
        doc = scene.dispatch(5, 3)
        first, second = _lines(doc)

        changed = scene.change(doc.id, quantities={first.id: Decimal('2')})

        lowered, untouched = _lines(changed)
        assert lowered.expected_quantity == Decimal('2')
        assert lowered.quantity == Decimal('2')
        assert scene.held(first.id) == Decimal('2')
        assert untouched.expected_quantity == Decimal('3')
        assert scene.held(second.id) == Decimal('3')
        assert changed.total_net == Decimal('50.00')
        (entry,) = scene.journal(doc.id, 'document_lines_changed')
        assert entry.user_id == scene.user.id
        assert entry.snapshot is not None
        assert entry.snapshot['module'] == _MODULE
        assert entry.snapshot['lines'] == [{'name': first.name, 'quantity': '2'}]

    def test_raising_a_line_holds_more(self, scene: _Scene) -> None:
        doc = scene.dispatch(5)
        (line,) = _lines(doc)

        changed = scene.change(doc.id, quantities={line.id: Decimal('8')})

        assert _lines(changed)[0].expected_quantity == Decimal('8')
        assert scene.held(line.id) == Decimal('8')

    def test_raising_past_the_shelf_refuses_naming_the_record_and_changes_nothing(
        self, scene: _Scene
    ) -> None:
        doc = scene.dispatch(5, 3)
        first, second = _lines(doc)

        refused = scene.refusal(
            doc.id,
            quantities={first.id: Decimal('2'), second.id: Decimal('500')},
        )

        assert refused.reason == 'short'
        assert refused.line_id == second.id
        assert scene.item.name in str(refused)
        assert doc.number in str(refused)
        # The lowering before the refusal went with it, though the caller
        # committed its transaction after catching the refusal.
        after = scene.document(doc.id)
        assert [line.expected_quantity for line in _lines(after)] == [
            Decimal('5'),
            Decimal('3'),
        ]
        assert scene.held(first.id) == Decimal('5')
        assert scene.held(second.id) == Decimal('3')
        assert scene.journal(doc.id, 'document_lines_changed') == []

    def test_a_line_is_removed_and_another_added_with_their_holds(
        self, scene: _Scene
    ) -> None:
        doc = scene.dispatch(5, 3)
        first, second = _lines(doc)
        removed_id, removed_name, kept_id = first.id, first.name, second.id

        changed = scene.change(doc.id, remove=[removed_id], add=[scene.line(4)])

        kept, added = _lines(changed)
        assert kept.id == kept_id
        assert [kept.line_number, added.line_number] == [1, 2]
        assert added.expected_quantity == Decimal('4')
        assert scene.held(removed_id) == Decimal('0')
        assert scene.held(added.id) == Decimal('4')
        assert scene.held_by_document(doc.id) == Decimal('7')
        (entry,) = scene.journal(doc.id, 'document_lines_changed')
        assert entry.snapshot is not None
        assert entry.snapshot['lines'] == [
            {'name': removed_name, 'quantity': '0'},
            {'name': added.name, 'quantity': '4'},
        ]

    def test_a_document_a_person_created_is_refused(
        self,
        scene: _Scene,
        client: TestClient,
        doc_auth_headers: dict[str, str],
    ) -> None:
        draft = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'OUT',
                'partner_id': str(scene.partner.id),
                'source_location_id': str(scene.shelf.id),
                'lines': [{'item_id': str(scene.item.id), 'expected_quantity': 5}],
            },
        )
        confirmed = confirm_document(client, doc_auth_headers, draft['id'])
        line_id = UUID(confirmed['lines'][0]['id'])

        refused = scene.refusal(
            UUID(confirmed['id']), quantities={line_id: Decimal('1')}
        )

        assert refused.reason == 'not_yours'
        assert _MODULE in str(refused)
        assert scene.held(line_id) == Decimal('5')
        with pytest.raises(DocumentChangeRefusedError) as cancel:
            scene.cancel(UUID(confirmed['id']))
        assert cancel.value.reason == 'not_yours'
        assert (
            scene.document(UUID(confirmed['id'])).status
            == DocumentStatus.CONFIRMED.value
        )

    def test_another_modules_document_is_refused(self, scene: _Scene) -> None:
        doc = scene.dispatch(5, module='rentals_desk')
        (line,) = _lines(doc)

        refused = scene.refusal(doc.id, quantities={line.id: Decimal('1')})

        assert refused.reason == 'not_yours'
        assert scene.held(line.id) == Decimal('5')

    def test_cancelling_releases_the_hold_and_journals_the_module(
        self, scene: _Scene
    ) -> None:
        doc = scene.dispatch(5, 3)

        cancelled = scene.cancel(doc.id)

        assert cancelled.status == DocumentStatus.CANCELLED.value
        assert cancelled.cancelled_by == scene.user.id
        assert scene.held_by_document(doc.id) == Decimal('0')
        (entry,) = scene.journal(doc.id, 'document_cancelled')
        assert entry.user_id == scene.user.id
        assert entry.snapshot is not None
        assert entry.snapshot['module'] == _MODULE

    def test_a_change_the_document_cannot_take_is_refused_with_its_reason(
        self, scene: _Scene
    ) -> None:
        doc = scene.dispatch(5)
        (line,) = _lines(doc)
        stranger = UUID(int=7)

        unknown = scene.refusal(doc.id, remove=[stranger])
        zero = scene.refusal(doc.id, quantities={line.id: Decimal('0')})
        invalid = scene.refusal(
            doc.id,
            add=[DocumentLineCreate(product_template_id=stranger, expected_quantity=1)],
        )
        missing = scene.refusal(stranger, quantities={line.id: Decimal('1')})

        assert (unknown.reason, unknown.line_id) == ('unknown_line', stranger)
        assert (zero.reason, zero.line_id) == ('quantity', line.id)
        assert invalid.reason == 'invalid'
        assert missing.reason == 'not_found'
        assert scene.held_by_document(doc.id) == Decimal('5')
        assert len(scene.document(doc.id).lines) == 1

    def test_a_completed_document_is_neither_changed_nor_cancelled(
        self,
        scene: _Scene,
        client: TestClient,
        doc_auth_headers: dict[str, str],
    ) -> None:
        doc = scene.dispatch(5)
        (line,) = _lines(doc)
        completed = client.patch(
            f'{DOCUMENTS}/{doc.id}/complete',
            headers=doc_auth_headers,
            json={'lines': [{'line_id': str(line.id), 'done_quantity': 5}]},
        )
        assert completed.status_code == status.HTTP_200_OK, completed.text

        refused = scene.refusal(doc.id, quantities={line.id: Decimal('1')})
        with pytest.raises(DocumentChangeRefusedError) as cancel:
            scene.cancel(doc.id)

        assert refused.reason == 'status'
        assert cancel.value.reason == 'status'
        assert scene.document(doc.id).lines[0].done_quantity == Decimal('5')

    def test_a_closed_month_refuses_as_a_document_change_refusal(
        self,
        scene: _Scene,
        client: TestClient,
        doc_auth_headers: dict[str, str],
    ) -> None:
        """A closed month is a rule every document keeps, refused as invalid."""
        doc = scene.dispatch(5)
        (line,) = _lines(doc)
        on = doc.scheduled_date or doc.created_at.date()
        closed = client.post(
            f'/api/v1/warehouse/periods/{on.year}/{on.month}/close',
            headers=doc_auth_headers,
        )
        assert closed.status_code == status.HTTP_200_OK, closed.text

        refused = scene.refusal(doc.id, quantities={line.id: Decimal('2')})
        with pytest.raises(DocumentChangeRefusedError) as cancel:
            scene.cancel(doc.id)

        assert (refused.reason, cancel.value.reason) == ('invalid', 'invalid')
        after = scene.document(doc.id)
        assert after.status == DocumentStatus.CONFIRMED.value
        assert after.lines[0].expected_quantity == Decimal('5')
        assert scene.held(line.id) == Decimal('5')


class _RefusingCheck:
    """A module's check that may refuse the document it is asked about."""

    def __init__(self) -> None:
        self.refuse = False

    async def __call__(self, db: Any, org_id: UUID, doc: DocumentToPostDTO) -> None:
        if self.refuse:
            raise InterceptorError(
                'A certificate is missing', error_code='CERTIFICATE_MISSING'
            )


@pytest.fixture
def refusing_check(
    db_session: Session, doc_org: Organization
) -> Iterator[_RefusingCheck]:
    """A module enabled for the organization, with a check it can arm."""
    doc_org.enabled_modules = [*doc_org.enabled_modules, 'sample_checks']
    db_session.commit()
    check = _RefusingCheck()
    warehouse_api.register_pre_post_check('sample_checks', check)
    yield check

    # The registry is process-wide; leave the module with nothing to refuse.
    async def _passes(db: Any, org_id: UUID, doc: DocumentToPostDTO) -> None:
        return None

    warehouse_api.register_pre_post_check('sample_checks', _passes)


@pytest.mark.integration
class TestAChangeIsWeighedForSignOffAgain:
    """A changed document asks the confirmation's checks once the change is in.

    A change is not a confirmation, but the document it leaves is the one that
    will post. Raising a line past the profile's threshold therefore parks it
    for the sign-off it now needs, on a request of its own; an approval given
    for the lighter document does not stand for the heavier one.
    """

    def _approved_dispatch(
        self,
        scene: _Scene,
        client: TestClient,
        headers: dict[str, str],
        doc_approval_workflow: ApprovalWorkflow,
    ) -> tuple[Document, str]:
        """A module's dispatch under the threshold, approved by hand."""
        _set_approval_threshold(client, headers, '100.00')
        doc = scene.dispatch(5)
        assert doc.status == DocumentStatus.CONFIRMED.value
        asked = client.post(
            f'/api/v1/approvals/documents/{doc.id}/request-approval',
            headers=headers,
        )
        assert asked.status_code == status.HTTP_200_OK, asked.text
        approved = client.post(
            f'/api/v1/approvals/documents/{doc.id}/approve', headers=headers
        )
        assert approved.status_code == status.HTTP_200_OK, approved.text
        assert approved.json()['status'] == 'APPROVED'
        return doc, approved.json()['id']

    def test_raising_a_line_past_the_threshold_parks_it_for_a_new_sign_off(
        self,
        scene: _Scene,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_approval_workflow: ApprovalWorkflow,
    ) -> None:
        doc, first_request = self._approved_dispatch(
            scene, client, doc_auth_headers, doc_approval_workflow
        )
        (line,) = _lines(doc)

        changed = scene.change(doc.id, quantities={line.id: Decimal('50')})

        assert changed.total_net == Decimal('500.00')
        assert changed.status == DocumentStatus.PENDING_APPROVAL.value
        assert changed.held_by == 'approvals'
        current = client.get(
            f'/api/v1/approvals/documents/{doc.id}/approval',
            headers=doc_auth_headers,
        ).json()
        assert current['id'] != first_request
        assert current['status'] in ('PENDING', 'IN_PROGRESS')
        refused = client.patch(
            f'{DOCUMENTS}/{doc.id}/complete',
            headers=doc_auth_headers,
            json={'complete_as_planned': True},
        )
        assert refused.status_code == status.HTTP_409_CONFLICT, refused.text

        decided = client.post(
            f'/api/v1/approvals/documents/{doc.id}/approve',
            headers=doc_auth_headers,
        )
        assert decided.status_code == status.HTTP_200_OK, decided.text
        assert decided.json()['status'] == 'APPROVED'
        done = client.patch(
            f'{DOCUMENTS}/{doc.id}/complete',
            headers=doc_auth_headers,
            json={'complete_as_planned': True},
        )
        assert done.status_code == status.HTTP_200_OK, done.text
        assert done.json()['status'] == DocumentStatus.COMPLETED.value

    def test_a_change_that_stays_under_the_threshold_keeps_it_confirmed(
        self,
        scene: _Scene,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_approval_workflow: ApprovalWorkflow,
    ) -> None:
        doc, first_request = self._approved_dispatch(
            scene, client, doc_auth_headers, doc_approval_workflow
        )
        (line,) = _lines(doc)

        changed = scene.change(doc.id, quantities={line.id: Decimal('8')})

        assert changed.total_net == Decimal('80.00')
        assert changed.status == DocumentStatus.CONFIRMED.value
        assert changed.held_by is None
        current = client.get(
            f'/api/v1/approvals/documents/{doc.id}/approval',
            headers=doc_auth_headers,
        ).json()
        assert current['id'] == first_request
        assert current['status'] == 'APPROVED'
        done = client.patch(
            f'{DOCUMENTS}/{doc.id}/complete',
            headers=doc_auth_headers,
            json={'complete_as_planned': True},
        )
        assert done.status_code == status.HTTP_200_OK, done.text

    def test_a_checks_refusal_refuses_the_change(
        self, scene: _Scene, refusing_check: _RefusingCheck
    ) -> None:
        doc = scene.dispatch(5)
        (line,) = _lines(doc)
        refusing_check.refuse = True

        refused = scene.refusal(doc.id, quantities={line.id: Decimal('8')})

        assert refused.reason == 'invalid'
        assert 'A certificate is missing' in str(refused)
        after = scene.document(doc.id)
        assert after.status == DocumentStatus.CONFIRMED.value
        assert after.lines[0].expected_quantity == Decimal('5')
        assert scene.held(line.id) == Decimal('5')

    def test_withdrawing_the_new_request_does_not_revive_the_old_approval(
        self,
        scene: _Scene,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_approval_workflow: ApprovalWorkflow,
    ) -> None:
        doc, _first_request = self._approved_dispatch(
            scene, client, doc_auth_headers, doc_approval_workflow
        )
        (line,) = _lines(doc)
        scene.change(doc.id, quantities={line.id: Decimal('50')})
        current = client.get(
            f'/api/v1/approvals/documents/{doc.id}/approval',
            headers=doc_auth_headers,
        ).json()
        assert current['status'] in ('PENDING', 'IN_PROGRESS')

        withdrawn = client.post(
            f'/api/v1/approvals/requests/{current["id"]}/cancel',
            headers=doc_auth_headers,
        )
        assert withdrawn.status_code == status.HTTP_200_OK, withdrawn.text
        assert withdrawn.json()['status'] == 'CANCELLED'

        refused = client.patch(
            f'{DOCUMENTS}/{doc.id}/complete',
            headers=doc_auth_headers,
            json={'complete_as_planned': True},
        )
        assert refused.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, (
            refused.text
        )
        assert refused.json()['detail']['code'] == 'APPROVAL_REQUIRED'


@pytest.mark.integration
class TestTheWarehouseHasItInHand:
    def test_a_document_being_picked_refuses_and_nothing_changes(
        self,
        scene: _Scene,
        client: TestClient,
        doc_auth_headers: dict[str, str],
    ) -> None:
        doc = scene.dispatch(5)
        (line,) = _lines(doc)
        started = client.post(
            f'{DOCUMENTS}/{doc.id}/picking/start', headers=doc_auth_headers
        )
        assert started.status_code == status.HTTP_201_CREATED, started.text

        refused = scene.refusal(doc.id, quantities={line.id: Decimal('2')})
        with pytest.raises(DocumentChangeRefusedError) as cancel:
            scene.cancel(doc.id)

        assert refused.reason == 'picking'
        assert doc.number in str(refused)
        assert cancel.value.reason == 'picking'
        after = scene.document(doc.id)
        assert after.status == DocumentStatus.CONFIRMED.value
        assert after.lines[0].expected_quantity == Decimal('5')
        assert scene.held(line.id) == Decimal('5')

    def test_a_document_being_packed_refuses_and_nothing_changes(
        self,
        scene: _Scene,
        client: TestClient,
        doc_auth_headers: dict[str, str],
    ) -> None:
        doc = scene.dispatch(5)
        (line,) = _lines(doc)
        packed = client.post(
            f'{DOCUMENTS}/{doc.id}/packages', headers=doc_auth_headers, json={}
        )
        assert packed.status_code == status.HTTP_201_CREATED, packed.text

        refused = scene.refusal(doc.id, add=[scene.line(1)])
        with pytest.raises(DocumentChangeRefusedError) as cancel:
            scene.cancel(doc.id)

        assert refused.reason == 'packing'
        assert cancel.value.reason == 'packing'
        assert len(scene.document(doc.id).lines) == 1
        assert scene.held_by_document(doc.id) == Decimal('5')

    def test_a_picked_line_keeps_its_quantity(self, scene: _Scene) -> None:
        doc = scene.dispatch(5, 3)
        first, second = _lines(doc)
        first.done_quantity = Decimal('5')
        scene.db.commit()

        refused = scene.refusal(doc.id, remove=[first.id])
        changed = scene.change(doc.id, quantities={second.id: Decimal('1')})

        assert refused.reason == 'picked'
        assert refused.line_id == first.id
        assert [line.expected_quantity for line in _lines(changed)] == [
            Decimal('5'),
            Decimal('1'),
        ]
        with pytest.raises(DocumentChangeRefusedError) as cancel:
            scene.cancel(doc.id)
        assert cancel.value.reason == 'picked'


#: Seconds a start gets to reach the row a change holds, or to end without it.
_PARK_TIMEOUT = 15.0


async def _until_parked_or_done(
    engine: AsyncEngine, door: asyncio.Task[Any], door_pid: int, holder_pid: int
) -> None:
    """Return once *door* waits on the holder's lock, or has ended."""
    probe_engine = engine.execution_options(isolation_level='AUTOCOMMIT')
    async with probe_engine.connect() as probe:
        deadline = asyncio.get_running_loop().time() + _PARK_TIMEOUT
        while not door.done():
            if await probe.scalar(
                text('SELECT :holder = ANY(pg_blocking_pids(:door))'),
                {'holder': holder_pid, 'door': door_pid},
            ):
                return
            if asyncio.get_running_loop().time() > deadline:
                raise AssertionError('the start neither waited nor ended')
            await asyncio.sleep(0.02)


@pytest.mark.integration
class TestAStartAndAChangeTakeTurns:
    def test_a_start_waits_for_a_change_and_reads_the_lines_it_left(
        self, scene: _Scene
    ) -> None:
        """A start takes the document's row before it reads the lines.

        A change holds that row until it commits. The start waits for it and
        builds its session from the lines the change left: the removed line is
        gone and the kept one carries the new quantity, rather than the two
        lines the document held before.
        """
        doc = scene.dispatch(5, 3)
        removed, kept = _lines(doc)

        async def _start_while_the_change_holds_the_row() -> UUID:
            maker = async_sessionmaker(bind=scene.engine, expire_on_commit=False)
            async with maker() as changer, maker() as starter:
                await warehouse_api.change_document_lines_async(
                    changer,
                    scene.org.id,
                    doc.id,
                    _MODULE,
                    scene.user.id,
                    quantities={kept.id: Decimal('1')},
                    remove=[removed.id],
                    add=[],
                )
                changer_pid = int(await changer.scalar(text('SELECT pg_backend_pid()')))
                starter_pid = int(await starter.scalar(text('SELECT pg_backend_pid()')))
                task = asyncio.create_task(
                    start_pick_session_async(
                        starter, doc.id, scene.org.id, scene.user.id
                    )
                )
                try:
                    await _until_parked_or_done(
                        scene.engine, task, starter_pid, changer_pid
                    )
                except BaseException:
                    await changer.rollback()
                    await asyncio.gather(task, return_exceptions=True)
                    raise
                await changer.commit()
                session = await task
                await starter.commit()
                return session.id

        session_id = asyncio.run(_start_while_the_change_holds_the_row())

        scene.db.expire_all()
        session_lines = list(
            scene.db.scalars(
                select(WmsPickLine)
                .where(WmsPickLine.session_id == session_id)
                .order_by(WmsPickLine.pick_order)
            ).all()
        )
        assert [
            (line.document_line_id, line.expected_quantity) for line in session_lines
        ] == [(kept.id, Decimal('1'))]


def _claims_its_order_lines(line: DocumentLineToPostDTO) -> bool:
    return _MODULE in line.meta_data


@pytest.fixture
def claimed_lines() -> Iterator[None]:
    warehouse_api.register_line_remainder_owner(_MODULE, _claims_its_order_lines)
    yield

    # The registry is process-wide; leave the module claiming nothing.
    def _claims_nothing(line: DocumentLineToPostDTO) -> bool:
        return False

    warehouse_api.register_line_remainder_owner(_MODULE, _claims_nothing)


@pytest.mark.integration
class TestAModuleKeepsTheRestOfItsLines:
    def test_completing_short_leaves_no_backorder_for_the_modules_lines(
        self,
        scene: _Scene,
        claimed_lines: None,
        client: TestClient,
        doc_auth_headers: dict[str, str],
    ) -> None:
        ordered = scene.dispatch(5, line_meta={_MODULE: {'order_line': 'A-1'}})
        loose = scene.dispatch(5)

        for doc in (ordered, loose):
            (line,) = _lines(doc)
            completed = client.patch(
                f'{DOCUMENTS}/{doc.id}/complete',
                headers=doc_auth_headers,
                json={
                    'lines': [
                        {
                            'line_id': str(line.id),
                            'done_quantity': 2,
                            'discrepancy_code': 'SHORTAGE',
                        }
                    ]
                },
            )
            assert completed.status_code == status.HTTP_200_OK, completed.text

        scene.db.expire_all()
        backorders = {
            backorder.backorder_id
            for backorder in scene.db.scalars(
                select(Document).where(Document.backorder_id.is_not(None))
            )
        }
        assert backorders == {loose.id}
