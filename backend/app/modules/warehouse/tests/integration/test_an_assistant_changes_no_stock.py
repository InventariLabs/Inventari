"""An assistant's key reaches no stock change through the ordinary API.

An assistant prepares and a person decides. The key holds the permissions of a
stock keeper, so the refusal cannot come from a missing grant: each door that states a quantity, moves goods or closes a document is tried
with it, and the shelf is read afterwards.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.role import Role
from app.models.stock_move import StockMove
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.warehouse.tests.integration._documents import (
    DOCUMENTS,
    ask_to_complete,
    ask_to_confirm,
    confirm_document,
    create_document,
)

pytestmark = pytest.mark.integration

ITEMS = '/api/v1/items'


@pytest.fixture
def doc_org(h: ModuleTestHelper) -> Organization:
    return h.create_org(
        'Assistant Stock Org',
        ['core', 'items', 'locations', 'categories', 'warehouse', 'api_keys'],
    )


@pytest.fixture
def assistant(
    client: TestClient,
    db_session: Session,
    doc_org: Organization,
    doc_auth_headers: dict[str, str],
) -> dict[str, str]:
    """The headers of an assistant that may do everything a stock keeper may."""
    keeper = Role(
        organization_id=doc_org.id,
        name='Stock keeper',
        permissions=[
            'items:read',
            'items:write',
            'items:delete',
            'locations:read',
            'warehouse:read',
            'warehouse:write',
        ],
    )
    db_session.add(keeper)
    db_session.commit()
    added = client.post(
        '/api/v1/api-keys/assistants',
        headers=doc_auth_headers,
        json={'name': 'Clerk bot', 'role_id': str(keeper.id)},
    )
    assert added.status_code == status.HTTP_201_CREATED, added.text
    return {'X-API-Key': added.json()['key']['raw_key']}


@pytest.fixture
def stock(db_session: Session, doc_org: Organization) -> Callable[[], Any]:
    """What every shelf holds and how many movements the ledger has."""

    def read() -> Any:
        db_session.expire_all()
        rows = db_session.execute(
            select(Item.id, Item.quantity, Item.storage_location_id, Item.deleted_at)
            .where(Item.organization_id == doc_org.id)
            .order_by(Item.id)
        ).all()
        moves = db_session.scalar(
            select(func.count(StockMove.id)).where(
                StockMove.organization_id == doc_org.id
            )
        )
        return [tuple(row) for row in rows], moves

    return read


def _refused(answer: Response, code: str = 'ASSISTANT_CANNOT_CHANGE_STOCK') -> None:
    assert answer.status_code == status.HTTP_403_FORBIDDEN, answer.text
    assert answer.json()['detail']['code'] == code


def _receipt(
    partner: Partner, shelf: StorageLocation, product: ProductTemplate
) -> dict[str, Any]:
    return {
        'type': 'IN',
        'partner_id': str(partner.id),
        'target_location_id': str(shelf.id),
        'lines': [{'product_template_id': str(product.id), 'expected_quantity': 4}],
    }


class TestTheRecordsDoors:
    @pytest.mark.parametrize(
        ('method', 'path', 'body'),
        [
            ('PATCH', 'quantity', {'quantity': 7}),
            ('PATCH', 'add', {'quantity': 1}),
            ('PATCH', 'consume', {'quantity': 1}),
            ('PATCH', 'discard', {'quantity': 1, 'reason': 'expired'}),
        ],
    )
    @pytest.mark.parametrize('record', ['doc_stock_item', 'doc_item'])
    def test_a_quantity_is_not_changed(
        self,
        client: TestClient,
        request: pytest.FixtureRequest,
        assistant: dict[str, str],
        stock: Callable[[], Any],
        record: str,
        method: str,
        path: str,
        body: dict[str, Any],
    ) -> None:
        """On a record with a product card, and on one without."""
        item: Item = request.getfixturevalue(record)
        before = stock()

        answer = client.request(
            method, f'{ITEMS}/{item.id}/{path}', headers=assistant, json=body
        )

        _refused(answer)
        assert stock() == before

    @pytest.mark.parametrize('record', ['doc_stock_item', 'doc_item'])
    def test_goods_are_not_moved_or_deleted(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        request: pytest.FixtureRequest,
        assistant: dict[str, str],
        doc_org: Organization,
        doc_storage_type: Any,
        doc_user: User,
        stock: Callable[[], Any],
        record: str,
    ) -> None:
        item: Item = request.getfixturevalue(record)
        other = h.create_storage_location(
            doc_org, doc_storage_type, doc_user, name='Elsewhere'
        )
        before = stock()

        moved = client.patch(
            f'{ITEMS}/{item.id}/move',
            headers=assistant,
            json={'to_location_id': str(other.id)},
        )
        edited = client.put(
            f'{ITEMS}/{item.id}',
            headers=assistant,
            json={'location_id': str(other.id)},
        )
        deleted = client.delete(f'{ITEMS}/{item.id}', headers=assistant)

        for answer in (moved, edited, deleted):
            _refused(answer)
        assert stock() == before

    def test_a_deleted_record_is_not_brought_back(
        self,
        client: TestClient,
        assistant: dict[str, str],
        doc_auth_headers: dict[str, str],
        doc_stock_item: Item,
        stock: Callable[[], Any],
    ) -> None:
        gone = client.delete(f'{ITEMS}/{doc_stock_item.id}', headers=doc_auth_headers)
        assert gone.status_code == status.HTTP_204_NO_CONTENT, gone.text
        before = stock()

        _refused(client.post(f'{ITEMS}/{doc_stock_item.id}/restore', headers=assistant))

        assert stock() == before

    def test_no_stock_is_added(
        self,
        client: TestClient,
        assistant: dict[str, str],
        doc_target_location: StorageLocation,
        stock: Callable[[], Any],
    ) -> None:
        before = stock()

        created = client.post(
            ITEMS,
            headers=assistant,
            json={
                'name': 'Flour',
                'quantity': 3,
                'location_id': str(doc_target_location.id),
            },
        )
        imported = client.post(
            f'{ITEMS}/import',
            headers=assistant,
            files={'file': ('stock.csv', b'name,qty,place\nRice,5,Target Warehouse\n')},
            data={
                'mapping_json': json.dumps(
                    {'name': 'name', 'quantity': 'qty', 'location': 'place'}
                ),
                'create_missing_locations': 'false',
                'create_missing_categories': 'false',
            },
        )

        _refused(created)
        assert imported.status_code == status.HTTP_200_OK, imported.text
        assert imported.json()['imported'] == 0
        assert len(imported.json()['errors']) == 1
        assert stock() == before

    def test_a_person_still_does_all_of_it(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_stock_item: Item,
    ) -> None:
        answer = client.patch(
            f'{ITEMS}/{doc_stock_item.id}/quantity',
            headers=doc_auth_headers,
            json={'quantity': 7},
        )

        assert answer.status_code == status.HTTP_200_OK, answer.text
        assert Decimal(str(answer.json()['quantity'])) == 7


class TestTheDocumentsDoors:
    def test_its_own_document_is_neither_confirmed_nor_posted(
        self,
        client: TestClient,
        assistant: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        stock: Callable[[], Any],
    ) -> None:
        draft = create_document(
            client, assistant, _receipt(doc_partner, doc_target_location, doc_template)
        )
        before = stock()

        confirmed = ask_to_confirm(client, assistant, draft['id'])
        posted = client.post(f'{DOCUMENTS}/{draft["id"]}/post', headers=assistant)

        for answer in (confirmed, posted):
            _refused(answer, 'DOCUMENT_ASSISTANT_CANNOT_COMMIT')
        told = client.get(f'{DOCUMENTS}/{draft["id"]}', headers=assistant).json()
        assert told['status'] == 'DRAFT'
        assert stock() == before

    @pytest.mark.parametrize('done', [None, 0], ids=['as planned', 'nothing came'])
    def test_a_persons_confirmed_receipt_is_not_completed(
        self,
        client: TestClient,
        assistant: dict[str, str],
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        stock: Callable[[], Any],
        done: int | None,
    ) -> None:
        """Closing it with nothing received settles the receipt as well."""
        receipt = create_document(
            client,
            doc_auth_headers,
            _receipt(doc_partner, doc_target_location, doc_template),
        )
        confirm_document(client, doc_auth_headers, receipt['id'])
        before = stock()
        body = (
            None
            if done is None
            else {
                'lines': [{'line_id': receipt['lines'][0]['id'], 'done_quantity': done}]
            }
        )

        _refused(
            ask_to_complete(client, assistant, receipt['id'], body),
            'DOCUMENT_ASSISTANT_CANNOT_COMMIT',
        )

        told = client.get(f'{DOCUMENTS}/{receipt["id"]}', headers=assistant).json()
        assert told['status'] == 'CONFIRMED'
        assert stock() == before


class TestAPersonAnswersADraft:
    """With nothing holding documents, the draft is what a person decides on."""

    @pytest.fixture
    def draft(
        self,
        client: TestClient,
        assistant: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> UUID:
        made = create_document(
            client, assistant, _receipt(doc_partner, doc_target_location, doc_template)
        )
        assert made['created_by_assistant'] is True
        return UUID(made['id'])

    @pytest.fixture
    def clerk(self, h: ModuleTestHelper, doc_org: Organization) -> dict[str, str]:
        user = h.create_user(doc_org, email='clerk@example.com', role='viewer')
        h.grant_permissions(user, ['warehouse:read', 'warehouse:write'])
        return h.get_auth_headers(user)

    def test_a_member_refuses_it_with_a_reason(
        self, client: TestClient, clerk: dict[str, str], draft: UUID
    ) -> None:
        refused = client.patch(
            f'{DOCUMENTS}/{draft}/cancel',
            headers=clerk,
            json={'reason': 'Wrong supplier'},
        )

        assert refused.status_code == status.HTTP_200_OK, refused.text
        assert refused.json()['status'] == 'CANCELLED'

    def test_an_assistant_does_not_refuse_it(
        self, client: TestClient, assistant: dict[str, str], draft: UUID
    ) -> None:
        answer = client.patch(f'{DOCUMENTS}/{draft}/cancel', headers=assistant)

        assert answer.status_code == status.HTTP_403_FORBIDDEN, answer.text

    def test_a_member_does_not_refuse_a_draft_a_person_typed(
        self,
        client: TestClient,
        clerk: dict[str, str],
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        typed = create_document(
            client,
            doc_auth_headers,
            _receipt(doc_partner, doc_target_location, doc_template),
        )
        assert typed['created_by_assistant'] is False

        answer = client.patch(f'{DOCUMENTS}/{typed["id"]}/cancel', headers=clerk)

        assert answer.status_code == status.HTTP_403_FORBIDDEN, answer.text

    def test_confirming_it_is_the_approval(
        self, client: TestClient, clerk: dict[str, str], draft: UUID
    ) -> None:
        assert confirm_document(client, clerk, draft)['status'] == 'CONFIRMED'
        done = ask_to_complete(client, clerk, draft)
        assert done.status_code == status.HTTP_200_OK, done.text
