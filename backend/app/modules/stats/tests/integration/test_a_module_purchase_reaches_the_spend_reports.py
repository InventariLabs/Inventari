"""A module's own inflow is spending when the module says it was bought.

A module brings stock in through CoreAPI, beside the doors a person uses.
The cost analysis and the spending forecast read a category's spend as what
was bought in the window, and a module declares that by putting
``purchase: true`` in the history it writes: on the birth of a record the
inflow opens, or on the change that tops up a record already standing. The
goods then stay in their category when they are opened, used or moved, and a
top-up counts in the window it happened. A top-up the module does not mark,
and a new record it gives another reason for, is stock, not spending; a new
record whose history names no reason is read as bought, as a hand entry is.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import status
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemCreateDTO, RecordPostDTO, UserContextDTO
from app.core.public_api import core_api
from app.core.testing import (
    ModuleTestHelper,
    auth_headers_for,
    seed_org_storage_types,
)
from app.models.category import Category
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

_MODULES = ['core', 'items', 'locations', 'categories', 'stats', 'warehouse']


class _Room:
    """One organization, one buyer, two shelves and a category."""

    def __init__(self) -> None:
        self.org_id: UUID
        self.user_id: UUID
        self.headers: dict[str, str]
        self.shelf_id: UUID
        self.other_shelf_id: UUID
        self.category_id: UUID


async def _room(db: AsyncSession) -> _Room:
    org = Organization(
        name=f'Module spend {uuid4().hex[:6]}',
        enabled_modules=_MODULES,
        currency='USD',
    )
    db.add(org)
    await db.flush()
    await db.run_sync(lambda session: seed_org_storage_types(session, org.id))
    user = await ModuleTestHelper.create_user_async(
        db, org, email=f'module_spend_{uuid4().hex[:8]}@test.com'
    )
    room = _Room()
    room.org_id = org.id
    room.user_id = user.id
    room.headers = auth_headers_for(user)

    storage_type = StorageType(
        name='Shelf',
        type_code=f'SHELF_{uuid4().hex[:6]}',
        behavior_mode='NONE',
    )
    db.add(storage_type)
    await db.flush()
    for name in ('Receiving', 'Overflow'):
        shelf = StorageLocation(
            name=name,
            organization_id=org.id,
            storage_type_id=storage_type.id,
            created_by=user.id,
        )
        db.add(shelf)
        await db.flush()
        if name == 'Receiving':
            room.shelf_id = shelf.id
        else:
            room.other_shelf_id = shelf.id

    category = Category(name='Oils', organization_id=org.id)
    db.add(category)
    await db.flush()
    room.category_id = category.id
    await db.commit()
    return room


async def _module_purchase(
    db: AsyncSession,
    room: _Room,
    *,
    quantity: str = '4',
    name: str = 'Olive oil',
    mark: bool = True,
) -> UUID:
    """A record a module brings in; *mark* says the module bought it."""
    history: dict[str, Any] = {'reason': 'supplier_invoice'}
    if mark:
        history['purchase'] = True
    item = await core_api.items.create_async(
        db,
        room.org_id,
        ItemCreateDTO(
            name=name,
            quantity=Decimal(quantity),
            purchase_price=Decimal('30.00'),
            currency='USD',
            location_id=room.shelf_id,
            category_id=room.category_id,
        ),
        UserContextDTO(id=room.user_id, organization_id=room.org_id),
        history_changes=history,
    )
    await db.commit()
    return item.id


async def _spent(
    client: AsyncClient, room: _Room
) -> tuple[dict[str, Any], dict[str, Any]]:
    """``(the cost analysis, the spending forecast)`` as the stats screens ask."""
    analysis = await client.get('/api/v1/stats/cost-analysis', headers=room.headers)
    assert analysis.status_code == status.HTTP_200_OK, analysis.text
    forecast = await client.get('/api/v1/stats/expense-forecast', headers=room.headers)
    assert forecast.status_code == status.HTTP_200_OK, forecast.text
    return analysis.json(), forecast.json()


def _category_row(data: dict[str, Any], name: str = 'Oils') -> dict[str, Any]:
    return next(
        (r for r in data['top_expensive_categories'] if r['category_name'] == name),
        {},
    )


def _forecast_row(data: dict[str, Any], name: str = 'Oils') -> dict[str, Any]:
    return next((r for r in data['top_cost_drivers'] if r['category_name'] == name), {})


async def _send(
    client: AsyncClient, room: _Room, method: str, path: str, body: dict[str, Any]
) -> None:
    response = await client.request(
        method, f'/api/v1/items/{path}', headers=room.headers, json=body
    )
    assert response.status_code == status.HTTP_200_OK, response.text


async def test_a_module_purchase_stays_in_its_category_whatever_happens(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
) -> None:
    room = await _room(real_async_db_session)
    item_id = await _module_purchase(real_async_db_session, room)

    await _send(real_async_client, room, 'PATCH', f'{item_id}/consume', {'quantity': 1})
    after_use, after_use_forecast = await _spent(real_async_client, room)
    opened = await real_async_client.post(
        f'/api/v1/items/{item_id}/use-partially', headers=room.headers, json={}
    )
    assert opened.status_code == status.HTTP_200_OK, opened.text
    after_opening, _ = await _spent(real_async_client, room)
    await _send(
        real_async_client,
        room,
        'PATCH',
        f'{item_id}/move',
        {'to_location_id': str(room.other_shelf_id)},
    )
    after_move, after_move_forecast = await _spent(real_async_client, room)
    await _send(
        real_async_client,
        room,
        'PATCH',
        f'{item_id}/discard',
        {'quantity': 1, 'reason': 'expired'},
    )
    after_discard, _ = await _spent(real_async_client, room)
    await _send(real_async_client, room, 'PATCH', f'{item_id}/consume', {'quantity': 1})
    used_up, used_up_forecast = await _spent(real_async_client, room)

    for row in (after_use, after_opening, after_move, after_discard, used_up):
        assert _category_row(row)['total_spent'] == 120.0
        # The opened unit is a record of its own, and no second purchase.
        assert _category_row(row)['items_count'] == 1
    for row in (after_use_forecast, after_move_forecast, used_up_forecast):
        assert _forecast_row(row)['total_spent'] == 120.0


async def test_a_module_top_up_counts_in_the_window_it_happened(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
) -> None:
    room = await _room(real_async_db_session)
    item_id = await _module_purchase(real_async_db_session, room)

    updated = await core_api.items.update_quantity_async(
        real_async_db_session,
        room.org_id,
        item_id,
        quantity=Decimal('10'),
        user_id=room.user_id,
        history_changes={'reason': 'supplier_invoice', 'purchase': True},
    )
    assert updated is not None
    await real_async_db_session.commit()

    analysis, forecast = await _spent(real_async_client, room)
    assert _category_row(analysis)['total_spent'] == 300.0
    assert _forecast_row(forecast)['total_spent'] == 300.0
    # The cost ledger takes the top-up as bought, not as a number corrected.
    assert analysis['total_spent'] == 300.0


async def test_a_record_born_before_the_window_counts_its_top_up(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
) -> None:
    room = await _room(real_async_db_session)
    item_id = await _module_purchase(real_async_db_session, room)
    # The birth is older than both windows: the cost analysis's month and the
    # spending forecast's ninety days.
    from app.models.item import Item

    record = await real_async_db_session.get(Item, item_id)
    assert record is not None
    record.created_at = datetime.now(UTC) - timedelta(days=100)
    await real_async_db_session.commit()

    await core_api.items.update_quantity_async(
        real_async_db_session,
        room.org_id,
        item_id,
        quantity=Decimal('6'),
        user_id=room.user_id,
        history_changes={'reason': 'supplier_invoice', 'purchase': True},
    )
    await real_async_db_session.commit()

    analysis, forecast = await _spent(real_async_client, room)
    for row in (_category_row(analysis), _forecast_row(forecast)):
        assert row['total_spent'] == 60.0
        assert row['items_count'] == 1


async def test_an_unmarked_module_inflow_is_stock_not_spending(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
) -> None:
    room = await _room(real_async_db_session)
    await _module_purchase(real_async_db_session, room, mark=False)

    analysis, forecast = await _spent(real_async_client, room)
    # The receipt layer is in the organization's total, but no category says
    # the goods were bought.
    assert analysis['total_spent'] == 120.0
    assert _category_row(analysis) == {}
    assert _forecast_row(forecast) == {}


async def test_a_birth_that_names_no_reason_is_read_as_bought(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
) -> None:
    room = await _room(real_async_db_session)
    await core_api.items.create_async(
        real_async_db_session,
        room.org_id,
        ItemCreateDTO(
            name='Olive oil',
            quantity=Decimal('4'),
            purchase_price=Decimal('30.00'),
            currency='USD',
            location_id=room.shelf_id,
            category_id=room.category_id,
        ),
        UserContextDTO(id=room.user_id, organization_id=room.org_id),
    )
    await real_async_db_session.commit()

    analysis, forecast = await _spent(real_async_client, room)
    assert _category_row(analysis)['total_spent'] == 120.0
    assert _forecast_row(forecast)['total_spent'] == 120.0


async def test_purchase_patterns_count_a_module_purchase(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
) -> None:
    room = await _room(real_async_db_session)
    for _ in range(2):
        await _module_purchase(real_async_db_session, room)

    response = await real_async_client.get(
        '/api/v1/stats/purchase-patterns', headers=room.headers
    )
    assert response.status_code == status.HTTP_200_OK, response.text
    product = next(
        p for p in response.json()['top_recurring_products'] if p['name'] == 'Olive oil'
    )
    assert product['total_purchases_last_6_months'] == 2
    assert product['total_spent'] == 240.0


@pytest.mark.parametrize('value', ['PO-2024-7', {'order': 7}, False])
async def test_any_other_value_under_the_key_is_not_a_declaration(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
    value: object,
) -> None:
    """A module's own word under the key leaves the reports answering."""
    room = await _room(real_async_db_session)
    item_id = await _module_purchase(real_async_db_session, room, mark=False)
    await core_api.items.create_async(
        real_async_db_session,
        room.org_id,
        ItemCreateDTO(
            name='Vinegar',
            quantity=Decimal('2'),
            purchase_price=Decimal('30.00'),
            currency='USD',
            location_id=room.shelf_id,
            category_id=room.category_id,
        ),
        UserContextDTO(id=room.user_id, organization_id=room.org_id),
        history_changes={'reason': 'supplier_invoice', 'purchase': value},
    )
    await core_api.items.update_quantity_async(
        real_async_db_session,
        room.org_id,
        item_id,
        quantity=Decimal('6'),
        user_id=room.user_id,
        history_changes={'purchase': value},
    )
    await real_async_db_session.commit()

    analysis, forecast = await _spent(real_async_client, room)
    assert _category_row(analysis) == {}
    assert _forecast_row(forecast) == {}
    # The two births are receipts; the unmarked raise is a correction.
    assert analysis['total_spent'] == 180.0


async def test_a_top_up_stated_beside_a_movement_counts(
    real_async_db_session: AsyncSession,
    real_async_client: AsyncClient,
) -> None:
    room = await _room(real_async_db_session)
    item_id = await _module_purchase(real_async_db_session, room, mark=False)
    record = await core_api.items.get_async(real_async_db_session, room.org_id, item_id)
    assert record is not None
    assert record.template_id is not None

    await core_api.stock.post_movement_async(
        real_async_db_session,
        room.org_id,
        record.template_id,
        Decimal('6'),
        to_location_id=room.shelf_id,
        reference_type='supplier_invoice',
        reference_id=uuid4(),
        created_by=room.user_id,
        records=[
            RecordPostDTO(
                item_id=item_id,
                new_quantity=Decimal('10'),
                history={'purchase': True},
            )
        ],
    )
    await real_async_db_session.commit()

    analysis, forecast = await _spent(real_async_client, room)
    assert _category_row(analysis)['total_spent'] == 180.0
    assert _forecast_row(forecast)['total_spent'] == 180.0
    # The movement leaves the cost to its caller: nothing is posted for it.
    assert analysis['total_spent'] == 120.0


async def test_the_marker_lands_on_the_history_row(
    real_async_db_session: AsyncSession,
) -> None:
    """The CoreAPI door keeps the declaration the module writes."""
    from app.models.item_history import ItemAction, ItemHistory

    room = await _room(real_async_db_session)
    item_id = await _module_purchase(real_async_db_session, room)

    history = await real_async_db_session.scalar(
        select(ItemHistory.changes).where(
            ItemHistory.item_id == item_id,
            ItemHistory.action == ItemAction.CREATED.value,
        )
    )
    assert history == {
        'created': True,
        'initial_quantity': '4.000',
        'reason': 'supplier_invoice',
        'purchase': True,
    }
