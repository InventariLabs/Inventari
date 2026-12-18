"""Every way a thing leaves stock is counted by what happened to it.

A delete that gave the reason "used" is a use, one that gave "expired" or
"damaged" is a disposal, and any other reason is neither. The reports read
that off the deletion's own history row, so the figure does not depend on
which button was pressed, nor on when. The waste report names each product
thrown away with its quantity, its weight or volume where one is known, and
its value where one is priced.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.item import Item
from app.models.item_history import ItemHistory
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.services.admin_metrics_service import list_org_metrics_async

pytestmark = pytest.mark.integration


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalar(
        select(Uom).where(Uom.symbol == symbol, Uom.organization_id.is_(None))
    )
    assert uom is not None, f'the {symbol} unit is seeded'
    return uom


def _add(
    client: TestClient,
    headers: dict[str, str],
    storage_id: Any,
    name: str,
    quantity: str,
    *,
    price: str | None = None,
    uom_id: Any = None,
) -> str:
    body: dict[str, Any] = {
        'name': name,
        'quantity': quantity,
        'location_id': str(storage_id),
    }
    if price is not None:
        body['purchase_price'] = price
    if uom_id is not None:
        body['uom_id'] = str(uom_id)
    response = client.post('/api/v1/items', headers=headers, json=body)
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return str(response.json()['id'])


def _delete(
    client: TestClient, headers: dict[str, str], item_id: str, reason: str | None
) -> None:
    response = client.request(
        'DELETE',
        f'/api/v1/items/{item_id}',
        headers=headers,
        json={'reason': reason} if reason else None,
    )
    assert response.status_code == status.HTTP_204_NO_CONTENT, response.text


def _get(client: TestClient, headers: dict[str, str], path: str) -> Any:
    response = client.get(path, headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    return response.json()


def _names(lines: list[dict[str, Any]]) -> dict[str, float]:
    return {line['name']: line['quantity'] for line in lines}


class TestADeletionCountsByItsReason:
    def test_each_reason_lands_in_its_kind(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_storage_location,
    ) -> None:
        for name, reason in [
            ('Milk', 'USED'),
            ('Cheese', 'EXPIRED'),
            ('Cup', 'DAMAGED'),
            ('Keys', 'LOST'),
            ('Chair', 'RETIRED'),
            ('Sample', 'TEST_DATA'),
            ('Mystery', 'OTHER'),
            ('Silent', None),
        ]:
            item_id = _add(
                client,
                auth_headers,
                test_storage_location.id,
                name,
                '2',
                price='3.00',
            )
            _delete(client, auth_headers, item_id, reason)

        report = _get(client, auth_headers, '/api/v1/stats/consumption')

        assert _names(report['most_consumed']) == {'Milk': 2.0}
        assert _names(report['most_wasted']) == {'Cheese': 2.0, 'Cup': 2.0}
        assert report['total_consumed_value'] == pytest.approx(6.0)
        assert report['total_wasted_value'] == pytest.approx(12.0)
        assert report['waste_event_rate'] == pytest.approx(2 / 3)
        assert sorted(p['name'] for p in report['waste']['products']) == [
            'Cheese',
            'Cup',
        ]

        costs = _get(client, auth_headers, '/api/v1/stats/cost-analysis')
        assert costs['total_wasted'] == pytest.approx(12.0)
        assert costs['monthly_trend'][-1]['wasted'] == pytest.approx(12.0)

    def test_a_deletion_taken_back_counts_as_nothing(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_storage_location,
    ) -> None:
        item_id = _add(
            client,
            auth_headers,
            test_storage_location.id,
            'Cheese',
            '2',
            price='3.00',
        )
        _delete(client, auth_headers, item_id, 'EXPIRED')
        response = client.post(f'/api/v1/items/{item_id}/restore', headers=auth_headers)
        assert response.status_code == status.HTTP_200_OK, response.text

        report = _get(client, auth_headers, '/api/v1/stats/consumption')

        assert report['most_wasted'] == []
        assert report['waste']['products'] == []
        costs = _get(client, auth_headers, '/api/v1/stats/cost-analysis')
        assert costs['total_wasted'] == 0
        assert costs['monthly_trend'][-1]['wasted'] == 0

    def test_a_quantity_edited_just_before_is_not_counted_with_it(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_storage_location,
    ) -> None:
        """Only the movement the deletion itself made carries its reason."""
        item_id = _add(
            client,
            auth_headers,
            test_storage_location.id,
            'Cheese',
            '4',
            price='3.00',
        )
        response = client.put(
            f'/api/v1/items/{item_id}', headers=auth_headers, json={'quantity': '2'}
        )
        assert response.status_code == status.HTTP_200_OK, response.text
        _delete(client, auth_headers, item_id, 'EXPIRED')

        report = _get(client, auth_headers, '/api/v1/stats/consumption')

        assert _names(report['most_wasted']) == {'Cheese': 2.0}
        assert report['total_wasted_value'] == pytest.approx(6.0)

    @pytest.mark.usefixtures('frozen_clock')
    def test_a_deletion_on_file_counts_without_any_rewrite(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_storage_location,
        db_session: Session,
    ) -> None:
        """A row with a number for its quantity, and no cost layer, still counts."""
        item_id = _add(client, auth_headers, test_storage_location.id, 'Old jar', '1')
        db_session.add(
            ItemHistory(
                organization_id=test_storage_location.organization_id,
                item_id=uuid.UUID(item_id),
                action='DELETED',
                changes={'reason': 'DAMAGED', 'old_quantity': 3.0},
                created_at=datetime.now(UTC) - timedelta(days=2),
            )
        )
        db_session.commit()

        report = _get(client, auth_headers, '/api/v1/stats/consumption')

        assert _names(report['most_wasted']) == {'Old jar': 3.0}
        assert report['total_wasted_value'] is None
        assert report['waste']['products'][0]['value'] is None

    def test_the_rotation_report_sees_it(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_storage_location,
        db_session: Session,
    ) -> None:
        item_id = _add(client, auth_headers, test_storage_location.id, 'Cheese', '2')
        item = db_session.get(Item, uuid.UUID(item_id))
        assert item is not None
        item.added_date = item.added_date - timedelta(days=5)
        db_session.commit()
        _delete(client, auth_headers, item_id, 'EXPIRED')

        rotation = _get(client, auth_headers, '/api/v1/stats/rotation-analysis')

        assert rotation['consumed_items_count'] == 1


class TestTheWasteReport:
    def test_a_home_without_prices_sees_quantities_and_weights(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_storage_location,
        db_session: Session,
    ) -> None:
        grams, litres, pieces = (
            _uom(db_session, 'g'),
            _uom(db_session, 'l'),
            _uom(db_session, 'pcs'),
        )
        flour = _add(
            client,
            auth_headers,
            test_storage_location.id,
            'Flour',
            '500',
            uom_id=grams.id,
        )
        juice = _add(
            client,
            auth_headers,
            test_storage_location.id,
            'Juice',
            '2',
            uom_id=litres.id,
        )
        yoghurt = _add(
            client,
            auth_headers,
            test_storage_location.id,
            'Yoghurt',
            '3',
            uom_id=pieces.id,
        )
        eggs = _add(
            client,
            auth_headers,
            test_storage_location.id,
            'Eggs',
            '4',
            uom_id=pieces.id,
        )
        record = db_session.get(Item, uuid.UUID(yoghurt))
        assert record is not None and record.template_id is not None
        template = db_session.get(ProductTemplate, record.template_id)
        assert template is not None
        template.weight_value = Decimal('150')
        template.weight_uom_id = grams.id
        db_session.commit()
        for item_id in (flour, juice, eggs):
            _delete(client, auth_headers, item_id, 'EXPIRED')
        response = client.patch(
            f'/api/v1/items/{yoghurt}/discard',
            headers=auth_headers,
            json={'quantity': '3', 'reason': 'DISPOSED'},
        )
        assert response.status_code == status.HTTP_200_OK, response.text

        waste = _get(client, auth_headers, '/api/v1/stats/consumption')['waste']

        lines = {
            p['name']: (
                [(q['quantity'], q['unit']) for q in p['quantities']],
                p['weight_kg'],
                p['volume_l'],
                p['value'],
            )
            for p in waste['products']
        }
        assert lines == {
            'Flour': ([(500.0, 'g')], 0.5, None, None),
            'Juice': ([(2.0, 'l')], None, 2.0, None),
            'Yoghurt': ([(3.0, 'pcs')], 0.45, None, None),
            'Eggs': ([(4.0, 'pcs')], None, None, None),
        }
        assert waste['product_count'] == 4
        assert waste['weight_kg'] == pytest.approx(0.95)
        assert waste['volume_l'] == pytest.approx(2.0)
        assert waste['unmeasured_count'] == 1
        assert waste['value'] is None
        assert waste['unpriced_count'] == 4

    def test_the_records_of_one_product_make_one_line(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_storage_location,
    ) -> None:
        priced = _add(
            client,
            auth_headers,
            test_storage_location.id,
            'Milk',
            '1',
            price='4.00',
        )
        another = _add(
            client,
            auth_headers,
            test_storage_location.id,
            'Milk',
            '2',
            price='4.00',
        )
        _delete(client, auth_headers, priced, 'EXPIRED')
        _delete(client, auth_headers, another, 'DAMAGED')

        waste = _get(client, auth_headers, '/api/v1/stats/consumption?days=7')['waste']

        (line,) = waste['products']
        assert [q['quantity'] for q in line['quantities']] == [3.0]
        assert line['value'] == pytest.approx(12.0)
        assert line['partly_unpriced'] is False
        assert waste['value'] == pytest.approx(12.0)
        assert waste['unpriced_count'] == 0


@pytest.mark.asyncio
async def test_the_platform_figures_count_damaged_goods_as_waste(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_storage_location: StorageLocation,
) -> None:
    db = real_async_db_session
    for reason in ('DAMAGED', 'EXPIRED', 'LOST', 'USED'):
        db.add(
            Item(
                organization_id=async_test_household.id,
                storage_location_id=async_test_storage_location.id,
                name=reason,
                quantity=Decimal('0'),
                is_deleted=True,
                deletion_reason=reason,
            )
        )
    await db.commit()

    metrics = {m.id: m for m in await list_org_metrics_async(db)}

    assert metrics[async_test_household.id].waste_count == 2


@pytest.mark.parametrize('door', ['consume', 'discard'])
def test_the_whole_of_an_opened_package_can_leave(
    client: TestClient,
    auth_headers: dict[str, str],
    test_storage_location,
    db_session: Session,
    door: str,
) -> None:
    """What a record holds can always be taken, a fraction of a piece included."""
    item_id = _add(
        client,
        auth_headers,
        test_storage_location.id,
        'Cream',
        '1',
        uom_id=_uom(db_session, 'pcs').id,
    )
    opened = client.post(
        f'/api/v1/items/{item_id}/use-partially',
        headers=auth_headers,
        json={'left': '0.75'},
    )
    assert opened.status_code == status.HTTP_200_OK, opened.text

    response = client.patch(
        f'/api/v1/items/{item_id}/{door}',
        headers=auth_headers,
        json={'quantity': 0.75, 'reason': 'USED'},
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    assert Decimal(response.json()['quantity']) == 0

    # A fraction that is not all of it is still refused.
    other = _add(
        client,
        auth_headers,
        test_storage_location.id,
        'Butter',
        '2',
        uom_id=_uom(db_session, 'pcs').id,
    )
    refused = client.patch(
        f'/api/v1/items/{other}/{door}',
        headers=auth_headers,
        json={'quantity': 0.5, 'reason': 'USED'},
    )
    assert refused.status_code == status.HTTP_400_BAD_REQUEST, refused.text


@pytest.mark.parametrize('door', ['consume', 'discard'])
def test_part_of_an_opened_package_can_leave(
    client: TestClient,
    auth_headers: dict[str, str],
    test_storage_location,
    db_session: Session,
    door: str,
) -> None:
    """The opened record is the remainder, so a part of it is stock too.

    Taking 0.5 of the 0.8 pcs left in the bag leaves 0.3 on the shelf; the
    sealed record beside it still refuses the same part.
    """
    item_id = _add(
        client,
        auth_headers,
        test_storage_location.id,
        'Yoghurt',
        '1',
        uom_id=_uom(db_session, 'pcs').id,
    )
    opened = client.post(
        f'/api/v1/items/{item_id}/use-partially',
        headers=auth_headers,
        json={'left': '0.8'},
    )
    assert opened.status_code == status.HTTP_200_OK, opened.text

    response = client.patch(
        f'/api/v1/items/{item_id}/{door}',
        headers=auth_headers,
        json={'quantity': 0.5, 'reason': 'USED'},
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    assert Decimal(response.json()['quantity']) == Decimal('0.3')
