"""Inspection plans by time: the due list, recording, and leaving use.

A plan gives every asset it covers a term of its own. Recording a passed
inspection moves the term by the plan's interval from the day it was done; a
failed one takes the asset out of use until a passing one is recorded.
"""

from __future__ import annotations

import json
import uuid
from datetime import date, timedelta
from typing import Any

import pytest
import time_machine
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.equipment._inspection_terms import add_months

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

PLANS = '/api/v1/equipment/inspections/plans'
TERMS = '/api/v1/equipment/inspections/terms'
RECORDS = '/api/v1/equipment/inspections/records'
ASSIGNMENTS = '/api/v1/equipment/assignments'
BULK = '/api/v1/equipment/assets/bulk'

PDF = b'%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\n%%EOF\n'


def _asset(
    db: Session,
    org: Organization,
    location: StorageLocation,
    category: Category,
    name: str,
) -> Item:
    item = Item(
        name=name,
        organization_id=org.id,
        storage_location_id=location.id,
        category_id=category.id,
        quantity=1,
        meta_data={'equipment': {'equipment_status': 'AVAILABLE'}},
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@pytest.fixture
def second_item(
    db_session: Session,
    eq_org: Organization,
    eq_storage_location: StorageLocation,
    eq_category: Category,
) -> Item:
    return _asset(db_session, eq_org, eq_storage_location, eq_category, 'Boiler')


def _plan(client: TestClient, headers: dict[str, str], **fields: Any) -> dict[str, Any]:
    body = {
        'name': 'Electrical test',
        'interval_months': 12,
        'first_due_date': str(date.today() - timedelta(days=10)),
        'reminder_days': 30,
        **fields,
    }
    response = client.post(PLANS, headers=headers, json=body)
    assert response.status_code == 201, response.text
    payload: dict[str, Any] = response.json()
    return payload


def _terms(
    client: TestClient, headers: dict[str, str], **params: Any
) -> dict[str, Any]:
    response = client.get(TERMS, headers=headers, params=params)
    assert response.status_code == 200, response.text
    payload: dict[str, Any] = response.json()
    return payload


def _record(
    client: TestClient,
    headers: dict[str, str],
    plan: dict[str, Any],
    items: list[Item],
    *,
    result: str = 'PASSED',
    key: uuid.UUID | None = None,
    file: tuple[str, bytes, str] | None = None,
    entries: list[str] | None = None,
    **fields: str,
) -> Any:
    data: dict[str, Any] = {
        'result': result,
        'performed_at': str(date.today()),
        'record_key': str(key or uuid.uuid4()),
        'entries': entries or [f'{plan["id"]}:{item.id}' for item in items],
        **fields,
    }
    return client.post(
        RECORDS,
        headers=headers,
        data=data,
        files={'file': file} if file else None,
    )


def _history(
    client: TestClient, headers: dict[str, str], item: Item
) -> list[dict[str, Any]]:
    response = client.get(
        f'/api/v1/equipment/maintenance/item/{item.id}', headers=headers
    )
    assert response.status_code == 200, response.text
    entries: list[dict[str, Any]] = response.json()['items']
    return entries


def _status(db: Session, item: Item) -> str | None:
    db.expire_all()
    fresh = db.get(Item, item.id)
    assert fresh is not None
    namespace = (fresh.meta_data or {}).get('equipment', {})
    status: str | None = namespace.get('equipment_status')
    return status


class TestTerms:
    def test_a_category_plan_covers_every_asset_and_those_added_later(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        eq_org: Organization,
        eq_storage_location: StorageLocation,
        eq_category: Category,
        eq_item: Item,
        frozen_clock: time_machine.Traveller,
    ) -> None:
        planned_on = date.today()
        plan = _plan(client, eq_auth_headers, category_id=str(eq_category.id))
        assert plan['asset_count'] == 1
        assert plan['category_name'] == 'Laptop'
        assert plan['category_code'] == eq_category.code is not None

        frozen_clock.shift(timedelta(minutes=1))
        later = _asset(
            db_session, eq_org, eq_storage_location, eq_category, 'Added later'
        )

        terms = {t['item_id']: t for t in _terms(client, eq_auth_headers)['items']}
        assert terms[str(eq_item.id)]['due_date'] == str(
            planned_on - timedelta(days=10)
        )
        # It did not exist on the first date, so it is not overdue since then.
        assert terms[str(later.id)]['due_date'] == str(date.today())
        assert terms[str(later.id)]['plan_category_name'] == 'Laptop'
        assert terms[str(later.id)]['plan_category_code'] == eq_category.code
        assert terms[str(later.id)]['location_name'] == 'Server Room A'

    def test_the_chips_count_over_the_search_and_a_retired_asset_has_no_term(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        eq_item: Item,
        second_item: Item,
    ) -> None:
        today = date.today()
        _plan(client, eq_auth_headers, item_id=str(eq_item.id))
        _plan(
            client,
            eq_auth_headers,
            item_id=str(second_item.id),
            name='Boiler service',
            first_due_date=str(today + timedelta(days=30)),
        )
        _plan(
            client,
            eq_auth_headers,
            item_id=str(second_item.id),
            name='Chimney sweep',
            first_due_date=str(today + timedelta(days=31)),
        )

        page = _terms(client, eq_auth_headers, bucket='soon')
        assert page['counts'] == {'all': 3, 'overdue': 1, 'soon': 1, 'later': 1}
        assert [t['plan_name'] for t in page['items']] == ['Boiler service']
        assert page['total'] == 1

        by_plan = _terms(client, eq_auth_headers, search='chimney')
        assert by_plan['counts']['all'] == 1
        by_asset = _terms(client, eq_auth_headers, search='thinkpad')
        assert [t['item_id'] for t in by_asset['items']] == [str(eq_item.id)]

        second_item.meta_data = {'equipment': {'equipment_status': 'RETIRED'}}
        db_session.commit()
        assert _terms(client, eq_auth_headers)['counts']['all'] == 1

    def test_the_terms_of_several_named_assets_come_in_one_answer(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
        second_item: Item,
        db_session: Session,
        eq_org: Organization,
        eq_storage_location: StorageLocation,
        eq_category: Category,
    ) -> None:
        _asset(db_session, eq_org, eq_storage_location, eq_category, 'UPS')
        _plan(client, eq_auth_headers, category_id=str(eq_category.id))
        named = {str(eq_item.id), str(second_item.id)}

        page = _terms(client, eq_auth_headers, item_id=sorted(named))

        assert {t['item_id'] for t in page['items']} == named
        assert page['total'] == 2

    def test_a_term_says_which_of_two_assets_of_one_name_it_is(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        second_item: Item,
    ) -> None:
        second_item.meta_data = {
            'equipment': {'serial_number': 'SN-100042', 'asset_tag': 'IT-8'}
        }
        db_session.commit()
        _plan(client, eq_auth_headers, item_id=str(second_item.id))

        [term] = _terms(client, eq_auth_headers)['items']
        assert (term['serial_number'], term['asset_tag']) == ('SN-100042', 'IT-8')

    def test_editing_a_plan_moves_its_term(
        self, client: TestClient, eq_auth_headers: dict[str, str], eq_item: Item
    ) -> None:
        plan = _plan(client, eq_auth_headers, item_id=str(eq_item.id))
        moved = str(date.today() + timedelta(days=90))

        response = client.put(
            f'{PLANS}/{plan["id"]}',
            headers=eq_auth_headers,
            json={
                'name': 'Renamed',
                'item_id': str(eq_item.id),
                'interval_months': 6,
                'first_due_date': moved,
                'reminder_days': 7,
            },
        )

        assert response.status_code == 200, response.text
        assert response.json()['next_due_date'] == moved
        (term,) = _terms(client, eq_auth_headers)['items']
        assert (term['plan_name'], term['due_date']) == ('Renamed', moved)

    @pytest.mark.parametrize('targets', ['neither', 'both'])
    def test_a_plan_names_one_category_or_one_asset(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_category: Category,
        eq_item: Item,
        targets: str,
    ) -> None:
        both = {'category_id': str(eq_category.id), 'item_id': str(eq_item.id)}

        response = client.post(
            PLANS,
            headers=eq_auth_headers,
            json={
                'name': 'Electrical test',
                'interval_months': 12,
                'first_due_date': str(date.today()),
                **(both if targets == 'both' else {}),
            },
        )

        assert response.status_code == 400, response.text
        assert response.json()['detail']['code'] == 'EQUIPMENT_INSPECTION_PLAN_TARGET'

    def test_another_organization_sees_no_plan_and_cannot_edit_one(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
    ) -> None:
        plan = _plan(client, eq_auth_headers, item_id=str(eq_item.id))
        other = h.create_org(
            'Other Org', ['core', 'items', 'locations', 'categories', 'equipment']
        )
        theirs = h.get_auth_headers(
            h.create_user(other, email='other-equipment@example.com')
        )

        assert _terms(client, theirs)['items'] == []
        assert client.get(PLANS, headers=theirs).json()['items'] == []
        response = client.put(
            f'{PLANS}/{plan["id"]}',
            headers=theirs,
            json={
                'name': 'Taken over',
                'item_id': str(eq_item.id),
                'interval_months': 1,
                'first_due_date': str(date.today()),
            },
        )
        assert response.status_code == 404, response.text
        recorded = _record(client, theirs, plan, [eq_item])
        assert recorded.json()['success_count'] == 0


class TestRecording:
    def test_a_passed_inspection_counts_the_next_term_from_that_day(
        self, client: TestClient, eq_auth_headers: dict[str, str], eq_item: Item
    ) -> None:
        plan = _plan(client, eq_auth_headers, item_id=str(eq_item.id))
        done = date.today() - timedelta(days=3)

        response = _record(
            client,
            eq_auth_headers,
            plan,
            [eq_item],
            performed_at=str(done),
            cost='120.50',
            currency='PLN',
            performed_by='Jan',
            note='All sockets checked',
            file=('report.pdf', PDF, 'application/pdf'),
        )

        assert response.status_code == 200, response.text
        assert response.json() == {'success_count': 1, 'errors': []}
        (term,) = _terms(client, eq_auth_headers)['items']
        assert term['due_date'] == str(add_months(done, 12))
        (entry,) = _history(client, eq_auth_headers, eq_item)
        assert entry['maintenance_type'] == 'INSPECTION'
        assert entry['title'] == 'Electrical test'
        assert entry['inspection_result'] == 'PASSED'
        assert entry['cost'] == '120.50'
        assert entry['performed_by'] == 'Jan'
        assert entry['description'] == 'All sockets checked'
        assert entry['attachment']['original_name'] == 'report.pdf'
        # A date of its own would be reminded of a second time.
        assert entry['next_maintenance_at'] is None

    def test_one_visit_over_several_assets_splits_the_cost_to_the_cent(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        eq_org: Organization,
        eq_storage_location: StorageLocation,
        eq_category: Category,
        eq_item: Item,
        second_item: Item,
    ) -> None:
        third = _asset(db_session, eq_org, eq_storage_location, eq_category, 'UPS')
        yearly = _plan(client, eq_auth_headers, category_id=str(eq_category.id))
        half_yearly = _plan(
            client,
            eq_auth_headers,
            item_id=str(third.id),
            name='Battery check',
            interval_months=6,
        )
        entries = [
            f'{yearly["id"]}:{eq_item.id}',
            f'{yearly["id"]}:{second_item.id}',
            f'{half_yearly["id"]}:{third.id}',
        ]

        response = _record(
            client,
            eq_auth_headers,
            yearly,
            [],
            entries=entries,
            cost='100.00',
            file=('report.pdf', PDF, 'application/pdf'),
        )

        assert response.json() == {'success_count': 3, 'errors': []}
        entries_by_item = [
            _history(client, eq_auth_headers, item)[0]
            for item in (eq_item, second_item, third)
        ]
        assert [e['cost'] for e in entries_by_item] == ['33.34', '33.33', '33.33']
        assert all(e['attachment'] for e in entries_by_item)
        due = {
            (t['item_id'], t['plan_name']): t['due_date']
            for t in _terms(client, eq_auth_headers)['items']
        }
        assert due[str(third.id), 'Battery check'] == str(add_months(date.today(), 6))
        assert due[str(eq_item.id), 'Electrical test'] == str(
            add_months(date.today(), 12)
        )

    def test_a_row_that_cannot_be_saved_is_named_and_a_retry_adds_no_duplicate(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        eq_item: Item,
        second_item: Item,
    ) -> None:
        plan = _plan(client, eq_auth_headers, item_id=str(eq_item.id))
        other = _plan(client, eq_auth_headers, item_id=str(second_item.id))
        second_item.meta_data = {'equipment': {'equipment_status': 'RETIRED'}}
        db_session.commit()
        entries = [f'{plan["id"]}:{eq_item.id}', f'{other["id"]}:{second_item.id}']
        key = uuid.uuid4()

        first = _record(
            client, eq_auth_headers, plan, [], entries=entries, key=key, cost='10.00'
        )
        again = _record(
            client, eq_auth_headers, plan, [], entries=entries, key=key, cost='10.00'
        )

        for response in (first, again):
            body = response.json()
            assert body['success_count'] == 1, response.text
            (error,) = body['errors']
            assert error['item_id'] == str(second_item.id)
            assert error['code'] == 'EQUIPMENT_INSPECTION_NO_TERM'
            assert error['error'].startswith('Boiler:')
        (entry,) = _history(client, eq_auth_headers, eq_item)
        assert entry['cost'] == '5.00'

    def test_a_date_ahead_is_refused(
        self, client: TestClient, eq_auth_headers: dict[str, str], eq_item: Item
    ) -> None:
        plan = _plan(client, eq_auth_headers, item_id=str(eq_item.id))

        response = _record(
            client,
            eq_auth_headers,
            plan,
            [eq_item],
            performed_at=str(date.today() + timedelta(days=1)),
        )

        assert response.status_code == 400, response.text
        assert (
            response.json()['detail']['code'] == 'EQUIPMENT_INSPECTION_DATE_IN_FUTURE'
        )
        assert _history(client, eq_auth_headers, eq_item) == []

    def test_a_refused_file_refuses_the_whole_form(
        self, client: TestClient, eq_auth_headers: dict[str, str], eq_item: Item
    ) -> None:
        plan = _plan(client, eq_auth_headers, item_id=str(eq_item.id))

        response = _record(
            client,
            eq_auth_headers,
            plan,
            [eq_item],
            file=('run.exe', b'MZ\x90\x00', 'application/x-msdownload'),
        )

        assert response.status_code == 415, response.text
        assert _history(client, eq_auth_headers, eq_item) == []


class TestOutOfUse:
    @pytest.fixture
    def failed_plan(
        self, client: TestClient, eq_auth_headers: dict[str, str], eq_item: Item
    ) -> dict[str, Any]:
        plan = _plan(client, eq_auth_headers, item_id=str(eq_item.id))
        response = _record(client, eq_auth_headers, plan, [eq_item], result='FAILED')
        assert response.json() == {'success_count': 1, 'errors': []}
        return plan

    def test_a_failed_inspection_takes_the_asset_out_of_use(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        eq_item: Item,
        failed_plan: dict[str, Any],
    ) -> None:
        assert _status(db_session, eq_item) == 'OUT_OF_USE'
        (term,) = _terms(client, eq_auth_headers)['items']
        assert term['failed'] is True
        assert term['due_date'] == str(date.today())
        assert _terms(client, eq_auth_headers)['counts']['overdue'] == 1

    @pytest.mark.parametrize(
        ('method', 'url', 'body'),
        [
            ('post', ASSIGNMENTS, {'assigned_to_name': 'Anna Nowak'}),
            ('post', '/api/v1/equipment/{item}/request-approval', None),
        ],
    )
    def test_it_cannot_be_handed_out_and_says_why(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
        failed_plan: dict[str, Any],
        method: str,
        url: str,
        body: dict[str, str] | None,
    ) -> None:
        response = client.request(
            method,
            url.format(item=eq_item.id),
            headers=eq_auth_headers,
            json={'item_id': str(eq_item.id), **body} if body else None,
        )

        assert response.status_code == 409, response.text
        assert (
            response.json()['detail']['code'] == 'EQUIPMENT_CANNOT_CHECKOUT_OUT_OF_USE'
        )
        assert 'failed inspection' in response.json()['detail']['message']

    @pytest.mark.parametrize('status', ['AVAILABLE', 'MAINTENANCE'])
    def test_no_status_change_brings_it_back(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        eq_item: Item,
        failed_plan: dict[str, Any],
        status: str,
    ) -> None:
        bulk = client.patch(
            BULK,
            headers=eq_auth_headers,
            json={
                'item_ids': [str(eq_item.id)],
                'action': 'change_status',
                'data': {'status': status},
            },
        )
        edit = client.put(
            f'/api/v1/items/{eq_item.id}',
            headers=eq_auth_headers,
            json={'meta_data': {'equipment': {'equipment_status': status}}},
        )

        assert bulk.json()['errors'][0]['code'] == 'EQUIPMENT_STATUS_OUT_OF_USE'
        assert edit.status_code >= 400, edit.text
        assert _status(db_session, eq_item) == 'OUT_OF_USE'

    def test_an_edit_that_leaves_the_status_out_keeps_it(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        eq_item: Item,
        failed_plan: dict[str, Any],
    ) -> None:
        response = client.put(
            f'/api/v1/items/{eq_item.id}',
            headers=eq_auth_headers,
            json={'meta_data': {'equipment': {'serial_number': 'SN-002'}}},
        )

        assert response.status_code == 200, response.text
        assert _status(db_session, eq_item) == 'OUT_OF_USE'

    def test_a_new_asset_cannot_be_filed_as_out_of_use(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_category: Category,
        eq_storage_location: StorageLocation,
    ) -> None:
        response = client.post(
            '/api/v1/items',
            headers=eq_auth_headers,
            json={
                'name': 'Ladder',
                'category_id': str(eq_category.id),
                'storage_location_id': str(eq_storage_location.id),
                'quantity': 1,
                'meta_data': {'equipment': {'equipment_status': 'OUT_OF_USE'}},
            },
        )

        assert response.status_code >= 400, response.text

    def test_a_sheet_keeps_it_out_of_use_and_cannot_put_an_asset_there(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_storage_location: StorageLocation,
        db_session: Session,
        eq_item: Item,
        failed_plan: dict[str, Any],
    ) -> None:
        response = client.post(
            '/api/v1/equipment/import/execute',
            headers=eq_auth_headers,
            files={
                'file': (
                    'assets.csv',
                    b'name,serial,status\n'
                    b'ThinkPad renamed,SN-001,Out of Use\n'
                    b'Ladder,SN-900,Out of Use\n',
                    'text/csv',
                )
            },
            data={
                'mapping_json': json.dumps(
                    {
                        'name': 'name',
                        'serial_number': 'serial',
                        'equipment_status': 'status',
                        'duplicate_mode': 'update',
                    }
                ),
                'default_location_id': str(eq_storage_location.id),
            },
        )

        assert response.status_code == 200, response.text
        body = response.json()
        (refused,) = body['errors']
        assert refused['row'] == 2
        assert refused['code'] == 'EQUIPMENT_STATUS_OUT_OF_USE_BY_INSPECTION'
        assert _status(db_session, eq_item) == 'OUT_OF_USE'
        renamed = db_session.get(Item, eq_item.id)
        assert renamed is not None
        assert renamed.name == 'ThinkPad renamed'

    def test_a_return_leaves_it_out_of_use_and_a_pass_brings_it_back_to_the_holder(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        eq_item: Item,
        frozen_clock: time_machine.Traveller,
    ) -> None:
        plan = _plan(client, eq_auth_headers, item_id=str(eq_item.id))
        checkout = client.post(
            ASSIGNMENTS,
            headers=eq_auth_headers,
            json={'item_id': str(eq_item.id), 'assigned_to_name': 'Anna Nowak'},
        )
        assert checkout.status_code == 201, checkout.text

        _record(client, eq_auth_headers, plan, [eq_item], result='FAILED')
        assert _status(db_session, eq_item) == 'OUT_OF_USE'
        # Of two entries of one day, the later one counts.
        frozen_clock.shift(timedelta(minutes=1))
        _record(client, eq_auth_headers, plan, [eq_item])
        assert _status(db_session, eq_item) == 'DEPLOYED'

        frozen_clock.shift(timedelta(minutes=1))
        _record(client, eq_auth_headers, plan, [eq_item], result='FAILED')
        returned = client.post(
            f'{ASSIGNMENTS}/{checkout.json()["id"]}/checkin',
            headers=eq_auth_headers,
            json={'checkin_condition': 'GOOD'},
        )
        assert returned.status_code == 200, returned.text
        assert _status(db_session, eq_item) == 'OUT_OF_USE'

    def test_it_stays_out_of_use_while_any_plan_is_failed(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        eq_item: Item,
        failed_plan: dict[str, Any],
        frozen_clock: time_machine.Traveller,
    ) -> None:
        other = _plan(client, eq_auth_headers, item_id=str(eq_item.id), name='Fire')
        frozen_clock.shift(timedelta(minutes=1))

        _record(client, eq_auth_headers, other, [eq_item])
        assert _status(db_session, eq_item) == 'OUT_OF_USE'

        _record(client, eq_auth_headers, failed_plan, [eq_item])
        assert _status(db_session, eq_item) == 'AVAILABLE'

    def test_retiring_and_bringing_back_does_not_clear_the_failure(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        eq_item: Item,
        failed_plan: dict[str, Any],
    ) -> None:
        for status, stored in (('RETIRED', 'RETIRED'), ('AVAILABLE', 'OUT_OF_USE')):
            response = client.patch(
                BULK,
                headers=eq_auth_headers,
                json={
                    'item_ids': [str(eq_item.id)],
                    'action': 'change_status',
                    'data': {'status': status},
                },
            )
            assert response.json()['errors'] == [], response.text
            assert _status(db_session, eq_item) == stored

    def test_deleting_the_failed_entry_brings_it_back(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        db_session: Session,
        eq_item: Item,
        failed_plan: dict[str, Any],
    ) -> None:
        (entry,) = _history(client, eq_auth_headers, eq_item)

        response = client.delete(
            f'/api/v1/equipment/maintenance/{entry["id"]}', headers=eq_auth_headers
        )

        assert response.status_code == 204, response.text
        assert _status(db_session, eq_item) == 'AVAILABLE'


class TestPermissions:
    def test_a_reader_sees_the_list_and_cannot_write(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        eq_org: Organization,
        eq_auth_headers: dict[str, str],
        eq_item: Item,
    ) -> None:
        plan = _plan(client, eq_auth_headers, item_id=str(eq_item.id))
        reader: User = h.create_user(eq_org, email='reader@example.com', role='user')
        h.grant_permissions(reader, ['items:read', 'equipment:read'])
        headers = h.get_auth_headers(reader)

        assert len(_terms(client, headers)['items']) == 1
        assert _record(client, headers, plan, [eq_item]).status_code == 403
        response = client.post(
            PLANS,
            headers=headers,
            json={
                'name': 'Mine',
                'item_id': str(eq_item.id),
                'interval_months': 1,
                'first_due_date': str(date.today()),
            },
        )
        assert response.status_code == 403, response.text
