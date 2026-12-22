"""A move may give the goods a new date, and the history and journal say so.

Goods carried into a freezer keep longer than they did on the shelf; the
move screen proposes the date from the card's frozen days, and the move
carries the date the person settled on. A move that names no date leaves the
record's own as it is.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.item_history import ItemAction, ItemHistory
from app.models.storage_location import StorageLocation
from app.models.user import User

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _day(offset: int) -> str:
    return (date.today() + timedelta(days=offset)).isoformat()


def _record_and_freezer(
    client: TestClient,
    headers: dict[str, str],
    db: Session,
    user: User,
    shelf: StorageLocation,
) -> tuple[dict[str, Any], StorageLocation]:
    created = client.post(
        '/api/v1/items',
        headers=headers,
        json={
            'name': 'Minced meat',
            'location_id': str(shelf.id),
            'quantity': '2',
            'expiry_date': _day(2),
        },
    )
    assert created.status_code == 201, created.text
    freezer = StorageLocation(
        organization_id=user.organization_id, name='Freezer', created_by=user.id
    )
    db.add(freezer)
    db.commit()
    return created.json(), freezer


def test_the_move_writes_the_new_date_and_says_so(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_user: User,
    test_storage_location: StorageLocation,
) -> None:
    record, freezer = _record_and_freezer(
        client, auth_headers, db_session, test_user, test_storage_location
    )

    moved = client.patch(
        f'/api/v1/items/{record["id"]}/move',
        headers=auth_headers,
        json={'to_location_id': str(freezer.id), 'expiry_date': _day(90)},
    )

    assert moved.status_code == 200, moved.text
    assert moved.json()['expiry_date'] == _day(90)
    db_session.expire_all()
    history = db_session.scalars(
        select(ItemHistory).where(
            ItemHistory.item_id == record['id'],
            ItemHistory.action == ItemAction.MOVED,
        )
    ).one()
    assert history is not None
    assert history.changes['expiry_date'] == {'old': _day(2), 'new': _day(90)}
    entry = db_session.scalars(
        select(AuditLog)
        .where(AuditLog.target_id == record['id'], AuditLog.action == 'MOVE')
        .order_by(AuditLog.created_at.desc())
    ).first()
    assert entry is not None
    assert entry.snapshot['before']['expiry_date'] == _day(2)
    assert entry.snapshot['after'] == {
        'storage_location_id': str(freezer.id),
        'storage_location_name': 'Freezer',
        'expiry_date': _day(90),
    }


def test_a_move_without_a_date_keeps_the_records_own(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_user: User,
    test_storage_location: StorageLocation,
) -> None:
    record, freezer = _record_and_freezer(
        client, auth_headers, db_session, test_user, test_storage_location
    )

    moved = client.patch(
        f'/api/v1/items/{record["id"]}/move',
        headers=auth_headers,
        json={'to_location_id': str(freezer.id)},
    )

    assert moved.status_code == 200, moved.text
    db_session.expire_all()
    stored = db_session.get(Item, record['id'])
    assert stored is not None and stored.expiry_date == date.fromisoformat(_day(2))
