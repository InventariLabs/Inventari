"""An assistant writes a supplier's document down; a person decides about it.

Stock changes when a person says so, whatever the organization set up: with a
workflow the receipt waits for its approver, without one it stays a draft
somebody confirms. The assistant reads the decision afterwards.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.mcp_server.tests.conftest import issue_key

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

DOCUMENTS = '/api/v1/warehouse/documents'
APPROVALS = '/api/v1/approvals'

_MODULES = [
    'core',
    'items',
    'locations',
    'categories',
    'partners',
    'warehouse',
    'approvals',
    'api_keys',
    'mcp_server',
]

Tool = Callable[..., dict[str, Any]]


@pytest.fixture
def org(h: ModuleTestHelper) -> Organization:
    org = h.create_org('Receipts Org', _MODULES)
    h.set_module_settings(org, 'mcp_server', {'allowed_hosts': ['testserver']})
    return org


@pytest.fixture
def admin(h: ModuleTestHelper, org: Organization) -> User:
    return h.create_user(org, email='boss@example.com')


@pytest.fixture
def boss(h: ModuleTestHelper, admin: User) -> dict[str, str]:
    return h.get_auth_headers(admin)


@pytest.fixture
def key(client: TestClient, boss: dict[str, str]) -> str:
    """An assistant's key, with all an assistant of the member level may hold."""
    added = client.post(
        '/api/v1/api-keys/assistants',
        headers=boss,
        json={'name': 'Reader', 'role': 'user'},
    )
    assert added.status_code == 201, added.text
    raw: str = added.json()['key']['raw_key']
    return raw


@pytest.fixture
def dock(h: ModuleTestHelper, org: Organization, admin: User) -> StorageLocation:
    kind = h.create_storage_type('Warehouse', 'WAREHOUSE', organization_id=org.id)
    return h.create_storage_location(org, kind, admin, name='Dock')


@pytest.fixture
def supplier(
    db_session: Session, h: ModuleTestHelper, org: Organization, admin: User
) -> Partner:
    partner = h.create_partner(org, admin, name='Mill and Sons')
    partner.tax_id = 'PL 525-000-10-90'
    db_session.commit()
    return partner


@pytest.fixture
def flour(h: ModuleTestHelper, org: Organization) -> ProductTemplate:
    return h.create_template(
        org, name='Wheat flour 25 kg', barcode='5901234123457', sku='FL-25'
    )


@pytest.fixture
def paper(
    dock: StorageLocation, supplier: Partner, flour: ProductTemplate
) -> dict[str, Any]:
    """What the assistant read, every line of it a known product."""
    return {
        'supplier': 'mill and  sons',
        'document_number': 'DN 114/2026',
        'location_id': str(dock.id),
        'lines': [
            {
                'name': 'WHEAT FL. 25KG',
                'quantity': 4,
                'barcode': '5901234123457',
                'batch_number': 'L-77',
                'expiry_date': (date.today() + timedelta(days=150)).isoformat(),
            },
            {'name': 'Wheat flour 25 kg', 'quantity': '2', 'sku': 'FL-25'},
        ],
    }


@pytest.fixture
def workflow(client: TestClient, boss: dict[str, str]) -> dict[str, Any]:
    """An approval that names somebody else's documents, not the assistant's."""
    made = client.post(
        f'{APPROVALS}/workflows',
        headers=boss,
        json={
            'target_type': 'document',
            'name': 'Documents',
            'stages': [
                {'order': 1, 'role': 'manager', 'label': 'M', 'approver_user_ids': []}
            ],
            'is_active': True,
            'expected_scope': {'holds': 'all'},
            'requester_scope': {
                'everyone': False,
                'user_ids': [_someone(client, boss)],
                'role_ids': [],
            },
        },
    )
    assert made.status_code == 201, made.text
    answer: dict[str, Any] = made.json()
    return answer


def _someone(client: TestClient, boss: dict[str, str]) -> str:
    return str(client.get('/api/v1/auth/me', headers=boss).json()['id'])


def _prepared(mcp_tool: Tool, key: str, paper: dict[str, Any]) -> dict[str, Any]:
    result = mcp_tool(key, 'prepare_receipt', paper)
    assert result['isError'] is False, result
    receipt: dict[str, Any] = result['structuredContent']
    return receipt


def _status(mcp_tool: Tool, key: str, receipt: dict[str, Any]) -> dict[str, Any]:
    result = mcp_tool(
        key, 'get_receipt_status', {'document_id': receipt['document_id']}
    )
    assert result['isError'] is False, result
    now: dict[str, Any] = result['structuredContent']
    return now


def _refusal(result: dict[str, Any]) -> str:
    assert result['isError'] is True
    text: str = result['content'][0]['text']
    return text


def _document(
    client: TestClient, headers: dict[str, str], receipt: dict[str, Any]
) -> dict[str, Any]:
    answer = client.get(f'{DOCUMENTS}/{receipt["document_id"]}', headers=headers)
    assert answer.status_code == 200, answer.text
    document: dict[str, Any] = answer.json()
    return document


def _documents(client: TestClient, headers: dict[str, str]) -> int:
    total: int = client.get(DOCUMENTS, headers=headers).json()['total']
    return total


def _records(db: Session, org: Organization) -> int | None:
    return db.scalar(select(func.count(Item.id)).where(Item.organization_id == org.id))


class TestAReceiptIsPrepared:
    def test_one_document_holds_the_whole_paper_and_no_stock_moves(
        self,
        client: TestClient,
        db_session: Session,
        mcp_tool: Tool,
        org: Organization,
        boss: dict[str, str],
        key: str,
        paper: dict[str, Any],
        supplier: Partner,
        flour: ProductTemplate,
    ) -> None:
        receipt = _prepared(mcp_tool, key, paper)

        document = _document(client, boss, receipt)
        assert document['type'] == 'IN'
        assert document['partner_id'] == str(supplier.id)
        assert document['external_reference'] == 'DN 114/2026'
        assert document['created_by_assistant'] is True
        first, second = document['lines']
        assert {first['product_template_id'], second['product_template_id']} == {
            str(flour.id)
        }
        assert (float(first['expected_quantity']), first['batch_number']) == (4, 'L-77')
        assert first['expiry_date'] == paper['lines'][0]['expiry_date']
        # The paper's own wording stays for whoever checks the match.
        assert first['notes'] == 'WHEAT FL. 25KG'
        assert float(second['expected_quantity']) == 2
        assert receipt['outcome'] == 'waiting'
        assert _documents(client, boss) == 1
        assert _records(db_session, org) == 0

    def test_a_line_nobody_can_match_is_marked_and_founds_no_product(
        self,
        client: TestClient,
        db_session: Session,
        mcp_tool: Tool,
        org: Organization,
        boss: dict[str, str],
        key: str,
        workflow: dict[str, Any],
        paper: dict[str, Any],
        flour: ProductTemplate,
    ) -> None:
        paper['lines'].append({'name': 'Wheat flour', 'quantity': 1})

        receipt = _prepared(mcp_tool, key, paper)

        marked = receipt['lines'][2]
        assert [line['needs_product'] for line in receipt['lines']] == [
            False,
            False,
            True,
        ]
        assert [c['id'] for c in marked['candidates']] == [str(flour.id)]
        # An approver could not settle the line, so it waits as a draft.
        document = _document(client, boss, receipt)
        assert document['status'] == 'DRAFT'
        assert document['lines'][2]['product_template_id'] is None
        cards = db_session.scalar(
            select(func.count(ProductTemplate.id)).where(
                ProductTemplate.organization_id == org.id
            )
        )
        assert cards == 1

    @pytest.mark.parametrize(
        ('change', 'said'),
        [
            ({'supplier': 'Mill'}, 'Mill and Sons'),
            ({'supplier': 'Nobody Ltd'}, 'Nobody Ltd'),
            ({'lines': [{'name': 'X', 'quantity': 0}]}, 'QUANTITY_INVALID'),
            ({'lines': [{'name': 'X', 'quantity': 1, 'unit': 'hug'}]}, 'hug'),
            ({'lines': [{'name': 'X', 'quantity': 1, 'lot': 'L'}]}, "'lot'"),
            ({'lines': [{'name': 'X', 'quantity': '1,5'}]}, 'lines[0].quantity'),
            ({'lines': []}, 'lines'),
        ],
    )
    def test_what_cannot_be_written_down_is_refused_by_name(
        self,
        client: TestClient,
        mcp_tool: Tool,
        boss: dict[str, str],
        key: str,
        paper: dict[str, Any],
        change: dict[str, Any],
        said: str,
    ) -> None:
        text = _refusal(mcp_tool(key, 'prepare_receipt', {**paper, **change}))

        assert said in text
        assert _documents(client, boss) == 0

    @pytest.mark.parametrize('named', ['Mill and Sons', 'pl5250001090'])
    def test_the_same_paper_again_is_the_first_receipt(
        self,
        client: TestClient,
        mcp_tool: Tool,
        boss: dict[str, str],
        key: str,
        paper: dict[str, Any],
        named: str,
    ) -> None:
        first = _prepared(mcp_tool, key, paper)
        again = _prepared(
            mcp_tool,
            key,
            {**paper, 'supplier': named, 'document_number': ' dn 114/2026 '},
        )

        assert first['already_prepared'] is False
        assert again['already_prepared'] is True
        assert again['document_id'] == first['document_id']
        assert _documents(client, boss) == 1

    def test_a_paper_a_person_typed_before_is_not_written_again(
        self,
        client: TestClient,
        mcp_tool: Tool,
        boss: dict[str, str],
        key: str,
        paper: dict[str, Any],
        supplier: Partner,
        dock: StorageLocation,
        flour: ProductTemplate,
    ) -> None:
        typed = client.post(
            DOCUMENTS,
            headers=boss,
            json={
                'type': 'IN',
                'partner_id': str(supplier.id),
                'target_location_id': str(dock.id),
                'external_reference': 'dn 114/2026',
                'lines': [
                    {'product_template_id': str(flour.id), 'expected_quantity': 4}
                ],
            },
        )
        assert typed.status_code == 201, typed.text

        receipt = _prepared(mcp_tool, key, paper)

        assert receipt['already_prepared'] is True
        assert receipt['document_id'] == typed.json()['id']


class TestAPersonDecides:
    def test_a_workflow_that_skips_the_assistant_holds_its_receipt_all_the_same(
        self,
        client: TestClient,
        db_session: Session,
        mcp_tool: Tool,
        org: Organization,
        boss: dict[str, str],
        key: str,
        workflow: dict[str, Any],
        paper: dict[str, Any],
    ) -> None:
        receipt = _prepared(mcp_tool, key, paper)
        assert receipt['status'] == 'PENDING_APPROVAL'
        assert _status(mcp_tool, key, receipt)['outcome'] == 'waiting'

        approved = client.post(
            f'{APPROVALS}/documents/{receipt["document_id"]}/approve',
            headers=boss,
            json={},
        )
        assert approved.status_code < 300, approved.text

        now = _status(mcp_tool, key, receipt)
        assert (now['outcome'], now['status']) == ('approved', 'CONFIRMED')
        # Approving is not receiving: the goods are counted in by a person.
        assert _records(db_session, org) == 0
        done = client.patch(
            f'{DOCUMENTS}/{receipt["document_id"]}/complete',
            headers=boss,
            json={'complete_as_planned': True},
        )
        assert done.status_code == 200, done.text
        assert _status(mcp_tool, key, receipt)['status'] == 'COMPLETED'

    def test_a_rejection_is_read_with_its_reason(
        self,
        client: TestClient,
        mcp_tool: Tool,
        boss: dict[str, str],
        key: str,
        workflow: dict[str, Any],
        paper: dict[str, Any],
    ) -> None:
        receipt = _prepared(mcp_tool, key, paper)
        rejected = client.post(
            f'{APPROVALS}/documents/{receipt["document_id"]}/reject',
            headers=boss,
            json={'notes': 'We never ordered this'},
        )
        assert rejected.status_code < 300, rejected.text

        now = _status(mcp_tool, key, receipt)

        assert now['outcome'] == 'rejected'
        assert now['rejection_reason'] == 'We never ordered this'

    def test_without_a_workflow_a_person_confirms_the_draft(
        self,
        client: TestClient,
        mcp_tool: Tool,
        boss: dict[str, str],
        key: str,
        paper: dict[str, Any],
    ) -> None:
        receipt = _prepared(mcp_tool, key, paper)
        assert (receipt['status'], receipt['draft_reason']) == ('DRAFT', None)

        confirmed = client.patch(
            f'{DOCUMENTS}/{receipt["document_id"]}/confirm', headers=boss
        )
        assert confirmed.status_code == 200, confirmed.text

        assert _status(mcp_tool, key, receipt)['outcome'] == 'approved'

    def test_a_draft_refused_by_cancelling_reads_as_rejected(
        self,
        client: TestClient,
        mcp_tool: Tool,
        boss: dict[str, str],
        key: str,
        paper: dict[str, Any],
    ) -> None:
        receipt = _prepared(mcp_tool, key, paper)
        client.patch(
            f'{DOCUMENTS}/{receipt["document_id"]}/cancel',
            headers=boss,
            json={'reason': 'Two pallets missing'},
        )

        now = _status(mcp_tool, key, receipt)

        assert (now['outcome'], now['rejection_reason']) == (
            'rejected',
            'Two pallets missing',
        )

    def test_a_waiting_receipt_is_taken_back_corrected_and_confirmed(
        self,
        client: TestClient,
        mcp_tool: Tool,
        boss: dict[str, str],
        key: str,
        workflow: dict[str, Any],
        paper: dict[str, Any],
    ) -> None:
        receipt = _prepared(mcp_tool, key, paper)

        taken = client.post(
            f'{APPROVALS}/documents/{receipt["document_id"]}/take-back', headers=boss
        )

        assert taken.status_code == 204, taken.text
        document = _document(client, boss, receipt)
        assert document['status'] == 'DRAFT'
        # Nobody said no: it is being corrected.
        assert _status(mcp_tool, key, receipt)['outcome'] == 'waiting'
        line = document['lines'][0]
        corrected = client.put(
            f'{DOCUMENTS}/{receipt["document_id"]}',
            headers=boss,
            json={
                'lines': [
                    {
                        'id': line['id'],
                        'product_template_id': line['product_template_id'],
                        'expected_quantity': 3,
                    }
                ]
            },
        )
        assert corrected.status_code == 200, corrected.text
        confirmed = client.patch(
            f'{DOCUMENTS}/{receipt["document_id"]}/confirm', headers=boss
        )
        assert confirmed.status_code == 200, confirmed.text
        now = _status(mcp_tool, key, receipt)
        assert [float(line['quantity']) for line in now['lines']] == [3]

    def test_a_persons_waiting_document_is_not_taken_back_by_somebody_else(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        org: Organization,
        mcp_tool: Tool,
        boss: dict[str, str],
        supplier: Partner,
        dock: StorageLocation,
        flour: ProductTemplate,
        workflow: dict[str, Any],
    ) -> None:
        made = client.post(
            DOCUMENTS,
            headers=boss,
            json={
                'type': 'IN',
                'partner_id': str(supplier.id),
                'target_location_id': str(dock.id),
                'lines': [
                    {'product_template_id': str(flour.id), 'expected_quantity': 4}
                ],
            },
        ).json()
        client.patch(f'{DOCUMENTS}/{made["id"]}/confirm', headers=boss)

        answer = client.post(
            f'{APPROVALS}/documents/{made["id"]}/take-back', headers=boss
        )

        assert answer.json()['detail']['code'] == 'DOCUMENT_TAKE_BACK_NOT_ASSISTANT'

    def test_a_workflow_deleted_meanwhile_does_not_approve_it(
        self,
        client: TestClient,
        mcp_tool: Tool,
        boss: dict[str, str],
        key: str,
        workflow: dict[str, Any],
        paper: dict[str, Any],
    ) -> None:
        receipt = _prepared(mcp_tool, key, paper)
        gone = client.delete(f'{APPROVALS}/workflows/{workflow["id"]}', headers=boss)
        assert gone.status_code < 300, gone.text

        # The queue still holds the request, or the receipt is a draft again;
        # it is never through without a person.
        assert _document(client, boss, receipt)['status'] in {
            'PENDING_APPROVAL',
            'DRAFT',
        }
        assert _status(mcp_tool, key, receipt)['outcome'] == 'waiting'

    def test_approvals_switched_off_leave_it_to_a_person(
        self,
        client: TestClient,
        db_session: Session,
        mcp_tool: Tool,
        org: Organization,
        boss: dict[str, str],
        key: str,
        workflow: dict[str, Any],
        paper: dict[str, Any],
    ) -> None:
        receipt = _prepared(mcp_tool, key, paper)
        org.enabled_modules = [m for m in _MODULES if m != 'approvals']
        db_session.commit()

        by_the_assistant = client.patch(
            f'{DOCUMENTS}/{receipt["document_id"]}/complete',
            headers={'X-API-Key': key},
            json={'complete_as_planned': True},
        )
        by_a_person = client.patch(
            f'{DOCUMENTS}/{receipt["document_id"]}/complete',
            headers=boss,
            json={'complete_as_planned': True},
        )

        assert by_the_assistant.status_code == 403, by_the_assistant.text
        assert by_a_person.status_code == 200, by_a_person.text


class TestTheTwoKindsOfKey:
    def test_an_assistant_is_offered_no_direct_write_and_is_refused_one(
        self,
        mcp_call: Any,
        mcp_tool: Tool,
        key: str,
        dock: StorageLocation,
    ) -> None:
        answer = mcp_call(key, 'tools/list', language='en').json()
        offered = {tool['name'] for tool in answer['result']['tools']}
        refused = _refusal(
            mcp_tool(
                key,
                'create_item',
                {'name': 'Oil', 'quantity': 1, 'location_id': str(dock.id)},
            )
        )

        assert {'prepare_receipt', 'get_receipt_status', 'search_items'} <= offered
        assert not offered & {'create_item', 'correct_stock'}
        assert refused.startswith('ASSISTANT_NOT_ALLOWED: ')
        told = mcp_call(key, 'server/discover', language='en').json()
        assert 'correct_stock' not in told['result']['instructions']

    def test_a_persons_key_keeps_them_and_prepares_a_draft(
        self,
        db_session: Session,
        mcp_call: Any,
        mcp_tool: Tool,
        org: Organization,
        admin: User,
        paper: dict[str, Any],
        workflow: dict[str, Any],
        dock: StorageLocation,
    ) -> None:
        raw = issue_key(
            db_session,
            org,
            admin,
            permissions=[
                'mcp_server:use',
                'items:write',
                'warehouse:read',
                'warehouse:write',
            ],
        )

        answer = mcp_call(raw, 'tools/list', language='en').json()
        created = mcp_tool(
            raw,
            'create_item',
            {'name': 'Oil', 'quantity': 1, 'location_id': str(dock.id)},
        )

        assert {tool['name'] for tool in answer['result']['tools']} == {
            'create_item',
            'correct_stock',
            'prepare_receipt',
            'get_receipt_status',
        }
        assert created['isError'] is False, created
        assert _prepared(mcp_tool, raw, paper)['status'] == 'DRAFT'

    def test_without_the_warehouse_there_is_nothing_to_prepare(
        self,
        db_session: Session,
        mcp_tool: Tool,
        org: Organization,
        key: str,
        paper: dict[str, Any],
    ) -> None:
        org.enabled_modules = [m for m in _MODULES if m != 'warehouse']
        db_session.commit()

        text = _refusal(mcp_tool(key, 'prepare_receipt', paper))

        assert text.startswith('WAREHOUSE_OFF: ')

    def test_a_receipt_of_another_workspace_is_not_found(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        mcp_tool: Tool,
        key: str,
        paper: dict[str, Any],
    ) -> None:
        receipt = _prepared(mcp_tool, key, paper)
        other = h.create_org('Elsewhere', _MODULES)
        h.set_module_settings(other, 'mcp_server', {'allowed_hosts': ['testserver']})
        headers = h.get_auth_headers(h.create_user(other, email='other@example.com'))
        added = client.post(
            '/api/v1/api-keys/assistants',
            headers=headers,
            json={'name': 'Reader', 'role': 'user'},
        ).json()

        text = _refusal(
            mcp_tool(
                added['key']['raw_key'],
                'get_receipt_status',
                {'document_id': receipt['document_id']},
            )
        )

        assert text.startswith('RECEIPT_NOT_FOUND: ')
