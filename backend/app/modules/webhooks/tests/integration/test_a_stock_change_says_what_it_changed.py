"""A receiver reads what happened to stock off the body, whatever did it.

Each case makes the write through the items service with TESTING off, so the
event goes where it goes in production: a row in the outbox, its record
serialised to JSON. The body is then built from that row the way the
dispatcher builds it.
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from decimal import Decimal
from typing import Any
from unittest.mock import patch

import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.contracts import UserContextDTO
from app.core.contracts.events import validate_event_payload
from app.models.event_outbox import EventOutbox
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from app.modules.webhooks._webhook_constants import build_outbound_payload
from app.schemas.item import (
    ItemConsumeRequest,
    ItemDiscardRequest,
    ItemQuantityUpdate,
    ItemUpdate,
)
from app.services.items import (
    delete_item,
    restore_item,
    update_item,
    update_quantity,
)
from app.services.items._open_package import use_partially_async
from app.services.items.move_service import consume_item, discard_item
from tests.integration._core_api_helpers import make_user_context
from tests.integration._shelf import put_on_shelf

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

Scene = tuple[AsyncSession, Item, UserContextDTO]


@pytest.fixture
async def scene(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_storage_location: StorageLocation,
    async_test_user: User,
) -> Scene:
    """Five pieces of one product on a shelf."""
    db = real_async_db_session
    org_id = async_test_household.id
    template = ProductTemplate(
        organization_id=org_id, name='Yoghurt', sku=f'YOG-{uuid.uuid4().hex[:8]}'
    )
    db.add(template)
    await db.flush()
    record = await put_on_shelf(
        db, async_test_user, template, async_test_storage_location.id, 5
    )
    record.uom_id = await db.scalar(select(Uom.id).where(Uom.symbol == 'pcs'))
    db.info.pop('_pending_outbox_events', None)
    await db.execute(delete(EventOutbox))
    await db.commit()
    return db, record, make_user_context(org_id, async_test_user.id)


async def _sent(db: AsyncSession) -> list[dict[str, Any]]:
    rows = await db.scalars(select(EventOutbox).order_by(EventOutbox.created_at))
    return [
        build_outbound_payload(
            row.event, validate_event_payload(row.event, row.payload)
        )
        for row in rows.all()
    ]


def _figures(body: dict[str, Any]) -> tuple[str, str | None, str | None, str | None]:
    data = body['data']
    return (
        body['event'],
        data['previous_quantity'],
        data['new_quantity'],
        data['quantity_change'],
    )


def _set_quantity(quantity: int) -> Callable[[Scene], Awaitable[Any]]:
    return lambda s: update_quantity(
        s[0], s[1], ItemQuantityUpdate(quantity=quantity), user_id=s[2].id
    )


CASES: dict[str, tuple[Callable[[Scene], Awaitable[Any]], list[tuple[str, ...]]]] = {
    'added': (_set_quantity(8), [('item.updated', '5.000', '8.000', '3.000')]),
    'counted down': (_set_quantity(2), [('item.updated', '5.000', '2.000', '-3.000')]),
    'renamed': (
        lambda s: update_item(s[0], s[1], ItemUpdate(name='Skyr'), s[2]),
        [('item.updated', '5.000', '5.000', '0.000')],
    ),
    'used': (
        lambda s: consume_item(
            s[0], s[1], ItemConsumeRequest(quantity=Decimal('2')), s[2]
        ),
        [('item.used', '5.000', '3.000', '-2.000')],
    ),
    'thrown away': (
        lambda s: discard_item(
            s[0],
            s[1],
            ItemDiscardRequest(quantity=Decimal('1'), reason='damaged'),
            s[2],
        ),
        [('item.disposed', '5.000', '4.000', '-1.000')],
    ),
    'deleted': (
        lambda s: delete_item(s[0], s[1], s[2]),
        [('item.deleted', '5.000', '0.000', '-5.000')],
    ),
    # The pack that is opened gets a record of its own. The record it came
    # from has to say it gave one up, or a listener counts six.
    'one pack opened': (
        lambda s: use_partially_async(s[0], s[1], s[2], left=None),
        [
            ('item.created', '0.000', '1.000', '1.000'),
            ('item.updated', '5.000', '4.000', '-1.000'),
        ],
    ),
}


@pytest.mark.parametrize('case', CASES)
async def test_the_body_carries_the_quantity_before_after_and_the_change(
    scene: Scene, case: str
) -> None:
    write, expected = CASES[case]
    db = scene[0]

    with patch.object(settings, 'TESTING', False):
        await write(scene)
        await db.commit()

    assert [_figures(body) for body in await _sent(db)] == expected


async def test_a_restored_record_says_what_came_back(scene: Scene) -> None:
    db, record, user = scene
    await delete_item(db, record, user)
    db.info.pop('_pending_outbox_events', None)
    await db.commit()

    with patch.object(settings, 'TESTING', False):
        await restore_item(db, record, user)
        await db.commit()

    [body] = await _sent(db)
    assert _figures(body) == ('item.updated', '0.000', '5.000', '5.000')


@pytest.mark.parametrize('case', ['added', 'used'])
async def test_the_record_in_the_body_has_one_quantity_type_and_no_internal_columns(
    scene: Scene, case: str
) -> None:
    db, _, user = scene

    with patch.object(settings, 'TESTING', False):
        await CASES[case][0](scene)
        await db.commit()

    [body] = await _sent(db)
    record = body['data']['item']
    assert record['quantity'] == body['data']['new_quantity']
    assert not {'organization_id', 'deleted_by', 'uom_id'} & record.keys()
    # What changed is in the same type as what there is.
    changed = body['data'].get('changes', body['data'])['quantity']
    assert isinstance(changed, str)
    # The organization is still said, once.
    assert body['organization_id'] == str(user.organization_id)
