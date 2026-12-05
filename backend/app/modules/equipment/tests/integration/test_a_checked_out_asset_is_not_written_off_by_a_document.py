"""A warehouse document does not take a held asset off the register.

A document posts its stock through the warehouse executor, which the item
consume and discard doors never see. The posting asks the equipment module's
pre-post check instead, so an open assignment refuses a dispatch or a
write-off exactly as it refuses those doors: the record stays in stock, with
its assignment, until the asset is returned.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.i18n.service import get_error_message
from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.equipment.models import EquipmentAssignment
from app.modules.warehouse.tests.integration._documents import (
    ask_to_complete,
    ask_to_confirm,
    confirm_document,
    create_document,
)
from app.modules.warehouse.tests.integration._records import sow

pytestmark = pytest.mark.integration


@pytest.fixture
def eq_partner(h: ModuleTestHelper, eq_org: Organization, eq_user: User) -> Partner:
    return h.create_partner(eq_org, eq_user, name='Acme Customer')


def _enable_warehouse(db_session: Session, org: Organization) -> None:
    """Turn the document module on for an organization the fixtures built."""
    org.enabled_modules = [*org.enabled_modules, 'warehouse']
    db_session.commit()


def _check_out(client: TestClient, headers: dict[str, str], item: Item) -> str:
    resp = client.post(
        '/api/v1/equipment/assignments',
        headers=headers,
        json={'item_id': str(item.id), 'assigned_to_name': 'Alex Doe'},
    )
    assert resp.status_code == 201, resp.text
    return str(resp.json()['id'])


def _scrap_body(item: Item, shelf: StorageLocation) -> dict[str, Any]:
    return {
        'type': 'SCRAP',
        'source_location_id': str(shelf.id),
        'reason_code': 'DAMAGED',
        'lines': [{'item_id': str(item.id), 'expected_quantity': 1}],
    }


def _issue_body(
    item: Item, shelf: StorageLocation, doc_type: str, partner: Partner
) -> dict[str, Any]:
    body: dict[str, Any] = {
        'type': doc_type,
        'source_location_id': str(shelf.id),
        'lines': [{'item_id': str(item.id), 'expected_quantity': 1}],
    }
    if doc_type == 'OUT':
        body['partner_id'] = str(partner.id)
    return body


def _units_on_one_shelf(
    db_session: Session,
    engine: AsyncEngine,
    org: Organization,
    shelf: StorageLocation,
    category: Category,
    count: int,
) -> list[Item]:
    """Free units of one product on one shelf, in removal order.

    They are records of one product, as several deliveries of a batchless
    product are: the shelf holds them in one grain, and the removal order
    takes the oldest one first whatever a document line names.
    """
    h = ModuleTestHelper(db_session)
    template = h.create_template(org, name=f'Spare Laptop {uuid4().hex[:6]}')
    units = [
        sow(
            db_session,
            engine,
            org,
            template,
            shelf.id,
            Decimal('1'),
            backdate_days=count - index,
        )
        for index in range(count)
    ]
    for record in units:
        record.category_id = category.id
        record.meta_data = {
            **(record.meta_data or {}),
            'equipment': {'equipment_status': 'AVAILABLE'},
        }
    db_session.commit()
    return units


def _two_units_on_one_shelf(
    db_session: Session,
    engine: AsyncEngine,
    org: Organization,
    shelf: StorageLocation,
    category: Category,
) -> tuple[Item, Item]:
    older, newer = _units_on_one_shelf(db_session, engine, org, shelf, category, 2)
    return older, newer


def _three_units_on_one_shelf(
    db_session: Session,
    engine: AsyncEngine,
    org: Organization,
    shelf: StorageLocation,
    category: Category,
) -> tuple[Item, Item, Item]:
    first, second, third = _units_on_one_shelf(
        db_session, engine, org, shelf, category, 3
    )
    return first, second, third


def _multi_line_body(
    first: Item,
    second: Item,
    shelf: StorageLocation,
    doc_type: str,
    partner: Partner | None = None,
) -> dict[str, Any]:
    body: dict[str, Any] = {
        'type': doc_type,
        'source_location_id': str(shelf.id),
        'lines': [
            {'item_id': str(first.id), 'expected_quantity': 1},
            {'item_id': str(second.id), 'expected_quantity': 1},
        ],
    }
    if doc_type == 'SCRAP':
        body['reason_code'] = 'DAMAGED'
    if doc_type == 'OUT' and partner is not None:
        body['partner_id'] = str(partner.id)
    return body


def _assert_refused(
    response: Any, key: str = 'equipment_still_assigned', **details: Any
) -> None:
    assert response.status_code == 422, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'EQUIPMENT_ASSIGNED'
    assert detail['message'] == get_error_message(key, 'en', **details)


def _open_assignments(db_session: Session, org_id: Any) -> int:
    return db_session.execute(
        select(func.count())
        .select_from(EquipmentAssignment)
        .where(
            EquipmentAssignment.organization_id == org_id,
            EquipmentAssignment.checked_in_at.is_(None),
        )
    ).scalar_one()


class TestDocumentOutflows:
    def test_a_checked_out_asset_is_not_written_off(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_item: Item,
        eq_storage_location: StorageLocation,
        db_session: Session,
    ) -> None:
        _enable_warehouse(db_session, eq_org)
        _check_out(client, eq_auth_headers, eq_item)
        document = create_document(
            client, eq_auth_headers, _scrap_body(eq_item, eq_storage_location)
        )

        _assert_refused(ask_to_confirm(client, eq_auth_headers, document['id']))

        db_session.expire_all()
        assert eq_item.quantity == Decimal('1')
        assert _open_assignments(db_session, eq_org.id) == 1

    def test_a_posting_is_refused_when_the_asset_is_checked_out_first(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_item: Item,
        eq_storage_location: StorageLocation,
        db_session: Session,
    ) -> None:
        """The later stage refuses too: a draft confirmed while the asset was
        free is not posted once somebody holds it."""
        _enable_warehouse(db_session, eq_org)
        document = create_document(
            client, eq_auth_headers, _scrap_body(eq_item, eq_storage_location)
        )
        confirm_document(client, eq_auth_headers, document['id'])
        _check_out(client, eq_auth_headers, eq_item)

        _assert_refused(ask_to_complete(client, eq_auth_headers, document['id']))

        db_session.expire_all()
        assert eq_item.quantity == Decimal('1')
        assert _open_assignments(db_session, eq_org.id) == 1

    @pytest.mark.parametrize('doc_type', ['OUT', 'INTERNAL_OUT'])
    def test_a_checked_out_asset_is_not_issued_by_a_document(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_item: Item,
        eq_partner: Partner,
        eq_storage_location: StorageLocation,
        db_session: Session,
        doc_type: str,
    ) -> None:
        _enable_warehouse(db_session, eq_org)
        _check_out(client, eq_auth_headers, eq_item)
        document = create_document(
            client,
            eq_auth_headers,
            _issue_body(eq_item, eq_storage_location, doc_type, eq_partner),
        )

        _assert_refused(ask_to_confirm(client, eq_auth_headers, document['id']))

        db_session.expire_all()
        assert eq_item.quantity == Decimal('1')
        assert _open_assignments(db_session, eq_org.id) == 1

    @pytest.mark.parametrize('doc_type', ['SCRAP', 'INTERNAL_OUT', 'OUT'])
    def test_a_posting_is_refused_for_the_record_the_draw_takes(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_category: Category,
        eq_partner: Partner,
        eq_storage_location: StorageLocation,
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        doc_type: str,
    ) -> None:
        """The record leaving the shelf must be free, whichever twin the line names.

        Two units of one product stand on the shelf; the line names the free
        one, but the removal order takes the older, lent one. The refusal
        names that unit and the order that reached it, so the reader knows
        why the free twin the line picked cannot leave.
        """
        _enable_warehouse(db_session, eq_org)
        lent, free = _two_units_on_one_shelf(
            db_session, async_engine_fixture, eq_org, eq_storage_location, eq_category
        )
        _check_out(client, eq_auth_headers, lent)
        body = (
            _scrap_body(free, eq_storage_location)
            if doc_type == 'SCRAP'
            else _issue_body(free, eq_storage_location, doc_type, eq_partner)
        )
        document = create_document(client, eq_auth_headers, body)
        confirm_document(client, eq_auth_headers, document['id'])

        _assert_refused(
            ask_to_complete(client, eq_auth_headers, document['id']),
            key='equipment_still_assigned_by_removal_order',
            asset=lent.name,
        )

        db_session.expire_all()
        assert lent.quantity == Decimal('1')
        assert free.quantity == Decimal('1')
        assert _open_assignments(db_session, eq_org.id) == 1

    @pytest.mark.parametrize('doc_type', ['SCRAP', 'INTERNAL_OUT', 'OUT'])
    def test_a_later_line_is_checked_against_what_earlier_lines_took(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_category: Category,
        eq_partner: Partner,
        eq_storage_location: StorageLocation,
        async_engine_fixture: AsyncEngine,
        db_session: Session,
        doc_type: str,
    ) -> None:
        """Each line is planned against the shelf the earlier lines left.

        Three units stand in removal order: a free one, a lent one, then a
        free one. The document names the two free units; the first line takes
        the first unit, which puts the lent one next for the second line's
        draw. Refusing keeps both free units and the lent one in stock.
        """
        _enable_warehouse(db_session, eq_org)
        first, lent, last = _three_units_on_one_shelf(
            db_session, async_engine_fixture, eq_org, eq_storage_location, eq_category
        )
        _check_out(client, eq_auth_headers, lent)
        body = _multi_line_body(first, last, eq_storage_location, doc_type, eq_partner)
        document = create_document(client, eq_auth_headers, body)
        confirm_document(client, eq_auth_headers, document['id'])

        _assert_refused(
            ask_to_complete(client, eq_auth_headers, document['id']),
            key='equipment_still_assigned_by_removal_order',
            asset=lent.name,
        )

        db_session.expire_all()
        assert first.quantity == Decimal('1')
        assert lent.quantity == Decimal('1')
        assert last.quantity == Decimal('1')
        assert _open_assignments(db_session, eq_org.id) == 1

    def test_two_lines_take_the_free_units_in_removal_order(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_category: Category,
        eq_storage_location: StorageLocation,
        async_engine_fixture: AsyncEngine,
        db_session: Session,
    ) -> None:
        """Three free units: the lines take the first two, as the executor does.

        The check follows the draws line by line, so a posting whose records
        are all free still goes through and the leftover is the newest unit.
        """
        _enable_warehouse(db_session, eq_org)
        first, second, last = _three_units_on_one_shelf(
            db_session, async_engine_fixture, eq_org, eq_storage_location, eq_category
        )
        document = create_document(
            client,
            eq_auth_headers,
            _multi_line_body(first, last, eq_storage_location, 'SCRAP'),
        )
        confirm_document(client, eq_auth_headers, document['id'])

        completed = ask_to_complete(client, eq_auth_headers, document['id'])

        assert completed.status_code == 200, completed.text
        db_session.expire_all()
        assert first.quantity == Decimal('0')
        assert second.quantity == Decimal('0')
        assert last.quantity == Decimal('1')

    def test_a_returned_asset_may_be_written_off(
        self,
        client: TestClient,
        eq_auth_headers: dict[str, str],
        eq_org: Organization,
        eq_item: Item,
        eq_storage_location: StorageLocation,
        db_session: Session,
    ) -> None:
        """Holds with and without the refusal: it guards only the open
        assignment, not an asset's past ones."""
        _enable_warehouse(db_session, eq_org)
        document = create_document(
            client, eq_auth_headers, _scrap_body(eq_item, eq_storage_location)
        )
        confirm_document(client, eq_auth_headers, document['id'])
        assignment_id = _check_out(client, eq_auth_headers, eq_item)
        returned = client.post(
            f'/api/v1/equipment/assignments/{assignment_id}/checkin',
            headers=eq_auth_headers,
            json={},
        )
        assert returned.status_code == 200, returned.text

        completed = ask_to_complete(client, eq_auth_headers, document['id'])

        assert completed.status_code == 200, completed.text
        db_session.expire_all()
        assert eq_item.quantity == Decimal('0')
        assert _open_assignments(db_session, eq_org.id) == 0
