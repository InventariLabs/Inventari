"""Somebody who may not issue goods asks the warehouse for them.

The request is a draft of the ordinary internal issue: the warehouse takes it
up and issues it as any other, and whoever asked follows it from their own list
and hears how it goes. Asking is its own permission, held without reading or
writing the warehouse.
"""

from __future__ import annotations

import importlib.util
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from types import ModuleType
from typing import Any

import pytest
import time_machine
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from fastapi import status
from sqlalchemy import Engine, null, select, update
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.module_migrations import module_migrations_dir
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.notification import Notification
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.uom import Uom
from app.models.user import User
from app.modules.warehouse._schemas_requests import RequestLine
from app.modules.warehouse.models import Document
from app.modules.warehouse.request_notices import _shortages
from app.modules.warehouse.tests.integration._documents import (
    DOCUMENTS,
    complete_document,
    confirm_document,
)
from tests.integration._shelf import (
    put_on_shelf,
    run_in_async_session,
    shelf_keeper,
)

pytestmark = pytest.mark.usefixtures('frozen_clock')

REQUESTS = '/api/v1/warehouse/requests'


@dataclass(frozen=True)
class Member:
    user: User
    headers: dict[str, str]


def member(
    h: ModuleTestHelper, org: Organization, name: str, permissions: list[str]
) -> Member:
    """A member holding exactly *permissions*, through a role of their own."""
    user = h.create_user(org, email=f'{name}@example.com', role='user')
    h.grant_permissions(user, permissions)
    return Member(user, h.get_auth_headers(user))


def stock(
    db: Session,
    engine: AsyncEngine,
    org: Organization,
    shelf: StorageLocation,
    template: ProductTemplate,
    quantity: str,
) -> None:
    db.commit()

    async def _put(session: AsyncSession) -> None:
        keeper = await shelf_keeper(session, org.id)
        await put_on_shelf(session, keeper, template, shelf.id, Decimal(quantity))

    run_in_async_session(engine, _put)
    db.expire_all()


def ask(
    client: TestClient,
    who: Member,
    template: ProductTemplate,
    quantity: str,
    **fields: Any,
) -> dict[str, Any]:
    response = client.post(
        REQUESTS,
        headers=who.headers,
        json={
            'lines': [{'product_template_id': str(template.id), 'quantity': quantity}],
            **fields,
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    made: dict[str, Any] = response.json()
    return made


def requests_of(client: TestClient, who: Member) -> list[dict[str, Any]]:
    response = client.get(REQUESTS, headers=who.headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    items: list[dict[str, Any]] = response.json()['items']
    return items


def notices(db: Session, who: Member) -> list[tuple[str, str | None]]:
    """What *who* was told, as ``(kind, link)``, oldest first."""
    db.expire_all()
    rows = db.scalars(
        select(Notification)
        .where(Notification.user_id == who.user.id)
        .order_by(Notification.created_at)
    )
    return [((row.meta_data or {}).get('kind', ''), row.link) for row in rows]


@pytest.fixture
def asker(h: ModuleTestHelper, doc_org: Organization) -> Member:
    return member(h, doc_org, 'asker', ['warehouse:request'])


@pytest.fixture
def storekeeper(h: ModuleTestHelper, doc_org: Organization) -> Member:
    return member(h, doc_org, 'storekeeper', ['warehouse:read', 'warehouse:write'])


@pytest.fixture
def shelf(doc_source_location: StorageLocation) -> StorageLocation:
    return doc_source_location


@pytest.fixture
def paper(
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    doc_org: Organization,
    shelf: StorageLocation,
    doc_template: ProductTemplate,
) -> ProductTemplate:
    """A product with ten on one shelf."""
    stock(db_session, async_engine_fixture, doc_org, shelf, doc_template, '10')
    return doc_template


@pytest.mark.integration
class TestAskingWithoutTheRightToIssue:
    def test_sees_what_is_on_hand_and_asks(
        self, client: TestClient, asker: Member, paper: ProductTemplate
    ) -> None:
        offered = client.get(
            f'{REQUESTS}/products', params={'search': paper.name}, headers=asker.headers
        )
        assert offered.status_code == status.HTTP_200_OK, offered.text
        [product] = offered.json()['items']
        assert Decimal(product['on_hand']) == Decimal('10')

        needed = date.today() + timedelta(days=3)
        made = ask(
            client,
            asker,
            paper,
            '3',
            purpose='Printing the invoices',
            needed_by=needed.isoformat(),
        )

        assert made['state'] == 'waiting'
        assert made['number'] is None
        assert made['purpose'] == 'Printing the invoices'
        assert made['needed_by'] == needed.isoformat()
        [line] = made['lines']
        assert (line['name'], Decimal(line['quantity'])) == (paper.name, Decimal('3'))
        assert requests_of(client, asker) == [made]

    def test_cannot_read_confirm_complete_cancel_or_delete_the_document(
        self, client: TestClient, asker: Member, paper: ProductTemplate
    ) -> None:
        doc = f'{DOCUMENTS}/{ask(client, asker, paper, "3")["id"]}'

        for method, url in (
            ('get', DOCUMENTS),
            ('get', doc),
            ('patch', f'{doc}/confirm'),
            ('patch', f'{doc}/complete'),
            ('patch', f'{doc}/cancel'),
            ('delete', doc),
        ):
            answer = client.request(method, url, headers=asker.headers)
            assert answer.status_code == status.HTTP_403_FORBIDDEN, (method, url)

    def test_reading_the_warehouse_is_not_asking(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        doc_org: Organization,
        paper: ProductTemplate,
    ) -> None:
        reader = member(h, doc_org, 'reader', ['warehouse:read'])

        answer = client.post(
            REQUESTS,
            headers=reader.headers,
            json={'lines': [{'product_template_id': str(paper.id), 'quantity': '1'}]},
        )

        assert answer.status_code == status.HTTP_403_FORBIDDEN

    def test_each_reads_only_their_own(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        doc_org: Organization,
        asker: Member,
        paper: ProductTemplate,
    ) -> None:
        other = member(h, doc_org, 'other', ['warehouse:request'])
        mine = ask(client, asker, paper, '1')
        theirs = ask(client, other, paper, '2')

        assert [r['id'] for r in requests_of(client, asker)] == [mine['id']]
        assert [r['id'] for r in requests_of(client, other)] == [theirs['id']]

    def test_the_same_press_makes_one_request(
        self, client: TestClient, asker: Member, paper: ProductTemplate
    ) -> None:
        body = {'lines': [{'product_template_id': str(paper.id), 'quantity': '1'}]}
        headers = {**asker.headers, 'Idempotency-Key': 'one-press-of-save'}

        first = client.post(REQUESTS, headers=headers, json=body)
        again = client.post(REQUESTS, headers=headers, json=body)

        assert again.json()['id'] == first.json()['id']
        assert len(requests_of(client, asker)) == 1

    def test_a_day_gone_by_is_refused(
        self, client: TestClient, asker: Member, paper: ProductTemplate
    ) -> None:
        answer = client.post(
            REQUESTS,
            headers=asker.headers,
            json={
                'lines': [{'product_template_id': str(paper.id), 'quantity': '1'}],
                'needed_by': (date.today() - timedelta(days=2)).isoformat(),
            },
        )

        assert answer.status_code == status.HTTP_400_BAD_REQUEST, answer.text


@pytest.mark.integration
class TestTheWarehouseTakesItUp:
    def test_the_waiting_request_is_a_task_naming_who_asked(
        self,
        client: TestClient,
        asker: Member,
        storekeeper: Member,
        paper: ProductTemplate,
    ) -> None:
        made = ask(client, asker, paper, '3')

        todo = client.get(
            '/api/v1/warehouse/todo',
            params={'date_to': date.today().isoformat()},
            headers=storekeeper.headers,
        )
        assert todo.status_code == status.HTTP_200_OK, todo.text

        [task] = todo.json()['work_items']['items']
        assert (task['kind'], task['source_id']) == ('request', made['id'])
        assert task['subject'] == asker.user.full_name

    def test_confirming_and_issuing_tells_the_asker(
        self,
        client: TestClient,
        db_session: Session,
        asker: Member,
        storekeeper: Member,
        paper: ProductTemplate,
        frozen_clock: time_machine.Traveller,
    ) -> None:
        needed = (date.today() + timedelta(days=3)).isoformat()
        doc_id = ask(client, asker, paper, '3', needed_by=needed)['id']

        confirm_document(client, storekeeper.headers, doc_id)
        [accepted] = requests_of(client, asker)
        assert accepted['state'] == 'accepted'
        assert accepted['number']

        # The notices are read in the order their moments were stamped.
        frozen_clock.shift(timedelta(seconds=1))
        done = client.patch(
            f'{DOCUMENTS}/{doc_id}/complete',
            headers=storekeeper.headers,
            json={'complete_as_planned': True},
        )
        assert done.status_code == status.HTTP_200_OK, done.text
        assert done.json()['requested_by_name'] == asker.user.full_name
        assert done.json()['completed_by_name'] == storekeeper.user.full_name

        [issued] = requests_of(client, asker)
        assert issued['state'] == 'issued'
        assert Decimal(issued['lines'][0]['issued_quantity']) == Decimal('3')
        # Issued ahead of time, the document takes today's date; the day asked
        # for stays.
        assert issued['needed_by'] == needed
        assert notices(db_session, asker) == [
            ('request_accepted', '/warehouse/requests'),
            ('request_issued', '/warehouse/requests'),
        ]

    def test_more_than_is_on_hand_waits_for_the_warehouse(
        self,
        client: TestClient,
        asker: Member,
        storekeeper: Member,
        paper: ProductTemplate,
    ) -> None:
        made = ask(client, asker, paper, '25')

        assert made['state'] == 'waiting'
        assert Decimal(made['lines'][0]['quantity']) == Decimal('25')
        refused = client.patch(
            f'{DOCUMENTS}/{made["id"]}/confirm', headers=storekeeper.headers
        )
        assert refused.status_code == status.HTTP_400_BAD_REQUEST, refused.text

    def test_nothing_on_hand_can_still_be_asked_for(
        self,
        client: TestClient,
        asker: Member,
        shelf: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        made = ask(client, asker, doc_template, '2')

        assert made['state'] == 'waiting'

    def test_stock_on_two_shelves_is_one_line_to_the_asker(
        self,
        client: TestClient,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        h: ModuleTestHelper,
        doc_org: Organization,
        doc_user: User,
        doc_storage_type: StorageType,
        doc_template: ProductTemplate,
        asker: Member,
        storekeeper: Member,
    ) -> None:
        room = h.create_storage_location(
            doc_org, doc_storage_type, doc_user, name='Store room'
        )
        for name in ('Top', 'Bottom'):
            bay = h.create_storage_location(
                doc_org, doc_storage_type, doc_user, name=name, parent_id=room.id
            )
            stock(db_session, async_engine_fixture, doc_org, bay, doc_template, '4')

        made = ask(client, asker, doc_template, '6')
        confirmed = confirm_document(client, storekeeper.headers, made['id'])

        assert confirmed['source_location_id'] == str(room.id)
        assert sorted(
            Decimal(line['expected_quantity']) for line in confirmed['lines']
        ) == [Decimal('2'), Decimal('4')]
        [mine] = requests_of(client, asker)
        assert [Decimal(line['quantity']) for line in mine['lines']] == [Decimal('6')]

    def test_shelves_with_nothing_over_both_keep_a_line_each(
        self,
        client: TestClient,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        doc_org: Organization,
        doc_source_location: StorageLocation,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        asker: Member,
        storekeeper: Member,
    ) -> None:
        for place in (doc_source_location, doc_target_location):
            stock(db_session, async_engine_fixture, doc_org, place, doc_template, '4')

        made = ask(client, asker, doc_template, '6')
        confirmed = confirm_document(client, storekeeper.headers, made['id'])

        assert len(confirmed['lines']) == 2
        [mine] = requests_of(client, asker)
        assert Decimal(mine['lines'][0]['quantity']) == Decimal('6')

    def test_a_cancelled_request_stays_on_the_list(
        self,
        client: TestClient,
        db_session: Session,
        h: ModuleTestHelper,
        doc_org: Organization,
        asker: Member,
        paper: ProductTemplate,
    ) -> None:
        keeper = member(
            h,
            doc_org,
            'head',
            ['warehouse:read', 'warehouse:write', 'warehouse:manage'],
        )
        doc_id = ask(client, asker, paper, '3')['id']

        deleted = client.delete(f'{DOCUMENTS}/{doc_id}', headers=keeper.headers)
        assert deleted.status_code == status.HTTP_400_BAD_REQUEST, deleted.text
        cancelled = client.patch(f'{DOCUMENTS}/{doc_id}/cancel', headers=keeper.headers)
        assert cancelled.status_code == status.HTTP_200_OK, cancelled.text

        assert [r['state'] for r in requests_of(client, asker)] == ['cancelled']
        assert [kind for kind, _ in notices(db_session, asker)] == ['request_cancelled']


def notice_of_issue(db: Session, who: Member) -> Notification:
    db.expire_all()
    return next(
        row
        for row in db.scalars(
            select(Notification).where(Notification.user_id == who.user.id)
        )
        if (row.meta_data or {}).get('kind') == 'request_issued'
    )


def figures(request: dict[str, Any]) -> dict[str, tuple[Decimal, Decimal, Decimal]]:
    """Each product's ``(asked, issued, not issued)``."""
    return {
        line['name']: (
            Decimal(line['quantity']),
            Decimal(line['issued_quantity']),
            Decimal(line['missing_quantity']),
        )
        for line in request['lines']
    }


def rewrite_line(
    client: TestClient,
    db: Session,
    keeper: Member,
    doc_id: str,
    template: ProductTemplate,
    quantity: str,
    unit: Uom | None = None,
) -> None:
    """Leave the draft one line: *quantity* of *template*, off its stock."""
    record = db.scalars(select(Item).where(Item.template_id == template.id)).one()
    line = {
        'product_template_id': str(template.id),
        'item_id': str(record.id),
        'expected_quantity': quantity,
        'uom_id': str(unit.id) if unit else None,
    }
    response = client.put(
        f'{DOCUMENTS}/{doc_id}', headers=keeper.headers, json={'lines': [line]}
    )
    assert response.status_code == status.HTTP_200_OK, response.text


@pytest.mark.integration
class TestLessIsIssuedThanWasAskedFor:
    def test_a_line_cut_before_issuing_says_what_is_missing(
        self,
        client: TestClient,
        db_session: Session,
        asker: Member,
        storekeeper: Member,
        paper: ProductTemplate,
    ) -> None:
        asker.user.preferred_language = 'pl'
        db_session.commit()
        doc_id = ask(client, asker, paper, '8')['id']
        rewrite_line(client, db_session, storekeeper, doc_id, paper, '5')
        confirm_document(client, storekeeper.headers, doc_id)

        [accepted] = requests_of(client, asker)
        assert Decimal(accepted['lines'][0]['quantity']) == Decimal('8')
        assert accepted['lines'][0]['missing_quantity'] is None

        done = complete_document(client, storekeeper.headers, doc_id)

        [mine] = requests_of(client, asker)
        assert mine['state'] == 'partly_issued'
        assert figures(mine) == {paper.name: (Decimal(8), Decimal(5), Decimal(3))}
        notice = notice_of_issue(db_session, asker)
        assert notice.title == (
            f'Wydano część towaru z Twojego zapotrzebowania: {done["number"]}'
        )
        assert notice.content == (
            f'{paper.name}: poproszono o 8, wydano 5, nie wydano 3'
        )

    def test_a_line_picked_short_says_the_same(
        self,
        client: TestClient,
        asker: Member,
        storekeeper: Member,
        paper: ProductTemplate,
    ) -> None:
        doc_id = ask(client, asker, paper, '8')['id']
        [line] = confirm_document(client, storekeeper.headers, doc_id)['lines']
        complete_document(
            client,
            storekeeper.headers,
            doc_id,
            {
                'lines': [
                    {
                        'line_id': line['id'],
                        'done_quantity': '5',
                        'discrepancy_code': 'SHORTAGE',
                    }
                ]
            },
        )

        [mine] = requests_of(client, asker)
        assert mine['state'] == 'partly_issued'
        assert figures(mine) == {paper.name: (Decimal(8), Decimal(5), Decimal(3))}

    def test_a_product_swapped_for_another_lists_both(
        self,
        client: TestClient,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        h: ModuleTestHelper,
        doc_org: Organization,
        shelf: StorageLocation,
        asker: Member,
        storekeeper: Member,
        paper: ProductTemplate,
    ) -> None:
        other = h.create_template(doc_org, name='Recycled paper')
        stock(db_session, async_engine_fixture, doc_org, shelf, other, '10')
        doc_id = ask(client, asker, paper, '4')['id']
        rewrite_line(client, db_session, storekeeper, doc_id, other, '4')
        confirm_document(client, storekeeper.headers, doc_id)
        complete_document(client, storekeeper.headers, doc_id)

        [mine] = requests_of(client, asker)
        assert figures(mine) == {
            paper.name: (Decimal(4), Decimal(0), Decimal(4)),
            other.name: (Decimal(0), Decimal(4), Decimal(0)),
        }

    def test_goods_issued_in_another_unit_count_in_the_products_own(
        self,
        client: TestClient,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        h: ModuleTestHelper,
        doc_org: Organization,
        shelf: StorageLocation,
        doc_template_with_uom: ProductTemplate,
        asker: Member,
        storekeeper: Member,
    ) -> None:
        rice = doc_template_with_uom
        stock(db_session, async_engine_fixture, doc_org, shelf, rice, '10')
        doc_id = ask(client, asker, rice, '2')['id']
        rewrite_line(
            client,
            db_session,
            storekeeper,
            doc_id,
            rice,
            '1500',
            unit=h.get_uom('g'),
        )
        confirm_document(client, storekeeper.headers, doc_id)
        complete_document(client, storekeeper.headers, doc_id)

        [mine] = requests_of(client, asker)
        assert figures(mine) == {rice.name: (Decimal(2), Decimal('1.5'), Decimal('.5'))}
        assert mine['lines'][0]['uom_symbol'] == 'kg'
        assert notice_of_issue(db_session, asker).content == (
            f'{rice.name}: asked for 2 kg, issued 1.5 kg, not issued 0.5 kg'
        )

    def test_a_long_list_of_shortages_still_fits_the_notification(self) -> None:
        line = RequestLine(
            name='N' * 200, quantity=Decimal(8), issued_quantity=Decimal(5)
        )

        text = _shortages([line] * 9, 'de')

        assert len(text) <= 1000
        assert text.endswith('nicht ausgegeben 3\n…')


def load_backfill() -> ModuleType:
    path = module_migrations_dir('warehouse') / 'versions' / 'doc_requests04_data.py'
    spec = importlib.util.spec_from_file_location('doc_requests04', path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def upgrade_from_no_record(
    db: Session, engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Forget what every request asked for, then run the upgrade over them."""
    db.execute(update(Document).values(asked_lines=null()))
    db.commit()
    revision = load_backfill()
    monkeypatch.setattr(revision, '_BATCH', 1)
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            revision.upgrade()
    db.expire_all()


@pytest.mark.integration
class TestARequestMadeBeforeTheRecordWasKept:
    @pytest.mark.parametrize('confirmed_first', [True, False])
    def test_issued_short_after_the_upgrade_says_what_is_missing(
        self,
        client: TestClient,
        db_session: Session,
        engine: Engine,
        monkeypatch: pytest.MonkeyPatch,
        asker: Member,
        storekeeper: Member,
        paper: ProductTemplate,
        confirmed_first: bool,
    ) -> None:
        doc_id = ask(client, asker, paper, '8')['id']
        if confirmed_first:
            [line] = confirm_document(client, storekeeper.headers, doc_id)['lines']
        upgrade_from_no_record(db_session, engine, monkeypatch)
        if confirmed_first:
            short = {
                'line_id': line['id'],
                'done_quantity': '5',
                'discrepancy_code': 'SHORTAGE',
            }
            done = complete_document(
                client, storekeeper.headers, doc_id, {'lines': [short]}
            )
        else:
            rewrite_line(client, db_session, storekeeper, doc_id, paper, '5')
            confirm_document(client, storekeeper.headers, doc_id)
            done = complete_document(client, storekeeper.headers, doc_id)

        [mine] = requests_of(client, asker)
        assert mine['state'] == 'partly_issued'
        assert figures(mine) == {paper.name: (Decimal(8), Decimal(5), Decimal(3))}
        notice = notice_of_issue(db_session, asker)
        assert notice.title == (
            f'Part of what you asked for has been issued: {done["number"]}'
        )
        assert notice.content == f'{paper.name}: asked for 8, issued 5, not issued 3'

    def test_the_upgrade_reads_each_open_request_in_the_products_unit(
        self,
        client: TestClient,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        engine: Engine,
        monkeypatch: pytest.MonkeyPatch,
        h: ModuleTestHelper,
        doc_org: Organization,
        shelf: StorageLocation,
        doc_template_with_uom: ProductTemplate,
        asker: Member,
        storekeeper: Member,
        paper: ProductTemplate,
    ) -> None:
        rice = doc_template_with_uom
        stock(db_session, async_engine_fixture, doc_org, shelf, rice, '10')
        grams = ask(client, asker, rice, '2')['id']
        rewrite_line(
            client, db_session, storekeeper, grams, rice, '1500', unit=h.get_uom('g')
        )
        pieces = ask(client, asker, paper, '3')['id']
        issued = ask(client, asker, paper, '1')['id']
        confirm_document(client, storekeeper.headers, issued)
        complete_document(client, storekeeper.headers, issued)

        upgrade_from_no_record(db_session, engine, monkeypatch)

        kept = {
            str(doc.id): [
                (line['name'], Decimal(line['quantity']), line['uom_symbol'])
                for line in doc.asked_lines or []
            ]
            for doc in db_session.scalars(select(Document))
        }
        assert kept == {
            grams: [(rice.name, Decimal('1.5'), 'kg')],
            pieces: [(paper.name, Decimal(3), None)],
            issued: [],
        }
