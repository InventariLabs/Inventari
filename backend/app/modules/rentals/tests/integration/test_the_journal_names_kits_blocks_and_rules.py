"""The journal of kits, blocks and buffer rules reads without looking ids up.

Every reference is written with its name, an edit records the two sides of
what moved, and saving the same values again records nothing.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.category import Category
from app.models.item import Item
from app.modules.rentals.tests.conftest import END, START

pytestmark = pytest.mark.integration

RENTALS = '/api/v1/rentals'


def _entries(
    client: TestClient, auth: dict[str, str], target_type: str, target_id: str
) -> list[tuple[str, dict[str, Any]]]:
    """Action and snapshot of each entry about the record, oldest first."""
    response = client.get(
        '/api/v1/audit-log',
        headers=auth,
        params={'target_type': target_type, 'target_id': target_id},
    )
    assert response.status_code == 200, response.text
    items = sorted(response.json()['items'], key=lambda row: row['created_at'])
    return [(row['action'], row['snapshot']) for row in items]


def _retire(db: Session, asset: Item) -> None:
    meta = asset.meta_data or {}
    equipment = {**meta['equipment'], 'equipment_status': 'RETIRED'}
    asset.meta_data = {**meta, 'equipment': equipment}
    db.commit()


@pytest.fixture
def kit(
    client: TestClient, rental_auth: dict[str, str], projectors, screen
) -> dict[str, Any]:
    response = client.post(
        f'{RENTALS}/kits',
        headers=rental_auth,
        json={
            'name': 'Zestaw konferencyjny',
            'members': [
                {'model': 'Projektor 4K', 'quantity': 2},
                {'item_id': str(screen.id)},
            ],
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_a_kit_entry_names_its_members(
    client: TestClient, rental_auth: dict[str, str], kit, screen
) -> None:
    [(action, snapshot)] = _entries(client, rental_auth, 'rental_kit', kit['id'])

    assert action == 'CREATE'
    assert snapshot == {
        'name': 'Zestaw konferencyjny',
        'code': kit['code'],
        'members': [
            {
                'name': 'Ekran 2 m #1',
                'quantity': 1,
                'item_id': str(screen.id),
                'model': None,
            },
            {
                'name': 'Projektor 4K',
                'quantity': 2,
                'item_id': None,
                'model': 'Projektor 4K',
            },
        ],
        'note': None,
    }


def test_a_kit_edit_records_only_what_moved(
    client: TestClient, rental_auth: dict[str, str], kit, screen
) -> None:
    def save(**changes) -> None:
        response = client.put(
            f'{RENTALS}/kits/{kit["id"]}',
            headers=rental_auth,
            json={
                'name': 'Zestaw konferencyjny',
                'members': [
                    {'item_id': str(screen.id)},
                    {'model': 'Projektor 4K', 'quantity': 2},
                ],
                **changes,
            },
        )
        assert response.status_code == 200, response.text

    # The same members in another order are the same kit.
    save()
    assert len(_entries(client, rental_auth, 'rental_kit', kit['id'])) == 1

    save(note='Bez pilota')
    save(note='Bez pilota', members=[{'item_id': str(screen.id)}])

    _create, (_, noted), (_, trimmed) = _entries(
        client, rental_auth, 'rental_kit', kit['id']
    )
    assert noted == {
        'name': 'Zestaw konferencyjny',
        'code': kit['code'],
        'before': {'note': None},
        'after': {'note': 'Bez pilota'},
    }
    assert set(trimmed['after']) == {'members'}
    assert [m['name'] for m in trimmed['before']['members']] == [
        'Ekran 2 m #1',
        'Projektor 4K',
    ]
    assert [m['name'] for m in trimmed['after']['members']] == ['Ekran 2 m #1']


def test_a_deleted_kit_names_a_member_retired_since(
    client: TestClient,
    db_session: Session,
    rental_auth: dict[str, str],
    kit,
    screen,
) -> None:
    _retire(db_session, screen)
    response = client.delete(f'{RENTALS}/kits/{kit["id"]}', headers=rental_auth)
    assert response.status_code == 204, response.text

    action, snapshot = _entries(client, rental_auth, 'rental_kit', kit['id'])[-1]
    assert action == 'HARD_DELETE'
    assert [m['name'] for m in snapshot['members']] == ['Ekran 2 m #1', 'Projektor 4K']


def test_a_block_entry_is_titled_by_its_unit(
    client: TestClient, rental_auth: dict[str, str], screen
) -> None:
    created = client.post(
        f'{RENTALS}/blocks',
        headers=rental_auth,
        json={
            'item_id': str(screen.id),
            'starts_at': START.isoformat(),
            'ends_at': END.isoformat(),
            'reason': 'Przegląd',
        },
    )
    assert created.status_code == 201, created.text
    path = f'{RENTALS}/blocks/{created.json()["id"]}'

    def save(ends_at: datetime) -> None:
        # The same instants, written in another offset than they were stored.
        warsaw = timezone(timedelta(hours=1))
        response = client.patch(
            path,
            headers=rental_auth,
            json={
                'starts_at': START.astimezone(warsaw).isoformat(),
                'ends_at': ends_at.astimezone(warsaw).isoformat(),
                'reason': 'Przegląd',
            },
        )
        assert response.status_code == 200, response.text

    save(END)
    later = END + timedelta(days=1)
    save(later)
    assert client.delete(path, headers=rental_auth).status_code == 204

    unit = {
        'name': 'Ekran 2 m #1',
        'source': 'MANUAL',
        'item_id': str(screen.id),
        'item_name': 'Ekran 2 m #1',
    }
    assert _entries(client, rental_auth, 'rental_block', created.json()['id']) == [
        (
            'CREATE',
            {
                **unit,
                'starts_at': START.isoformat(),
                'ends_at': END.isoformat(),
                'reason': 'Przegląd',
            },
        ),
        (
            'UPDATE',
            {
                **unit,
                'before': {'ends_at': END.isoformat()},
                'after': {'ends_at': later.isoformat()},
            },
        ),
        (
            'HARD_DELETE',
            {
                **unit,
                'starts_at': START.isoformat(),
                'ends_at': later.isoformat(),
                'reason': 'Przegląd',
            },
        ),
    ]


@pytest.mark.parametrize('kind', ['category', 'model'])
def test_a_buffer_rule_entry_names_what_the_rule_is_for(
    client: TestClient,
    rental_auth: dict[str, str],
    rental_category: Category,
    projectors,
    kind: str,
) -> None:
    if kind == 'category':
        subject: dict[str, Any] = {'category_id': str(rental_category.id)}
        named = {
            'name': 'Projector',
            'model': None,
            'category_id': str(rental_category.id),
            'category_name': 'Projector',
            'category_code': 'PROJECTOR',
        }
    else:
        subject = {'model': 'Projektor 4K'}
        named = {
            'name': 'Projektor 4K',
            'model': 'Projektor 4K',
            'category_id': None,
            'category_name': None,
            'category_code': None,
        }

    def save(before: int, after: int) -> str:
        response = client.put(
            f'{RENTALS}/buffer-rules',
            headers=rental_auth,
            json={**subject, 'hours_before': before, 'hours_after': after},
        )
        assert response.status_code == 200, response.text
        return response.json()['id']

    rule_id = save(1, 2)
    save(1, 2)
    save(1, 4)
    deleted = client.delete(f'{RENTALS}/buffer-rules/{rule_id}', headers=rental_auth)
    assert deleted.status_code == 204, deleted.text

    assert _entries(client, rental_auth, 'rental_buffer_rule', rule_id) == [
        ('CREATE', {**named, 'hours_before': 1, 'hours_after': 2}),
        (
            'UPDATE',
            {**named, 'before': {'hours_after': 2}, 'after': {'hours_after': 4}},
        ),
        ('HARD_DELETE', {**named, 'hours_before': 1, 'hours_after': 4}),
    ]
