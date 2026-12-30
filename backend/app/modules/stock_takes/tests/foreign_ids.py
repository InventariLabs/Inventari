"""Stock takes' cases: every id its request bodies carry, of another organization."""

from __future__ import annotations

from typing import Any

from tests.integration._foreign_ids import Case, Org, Own, R, record

_API = '/api/v1/stock-takes'
_SCHEDULES = f'{_API}/cycle-count-schedules'


async def _item_on(org: Org, place: str, product: str) -> Any:
    made = await org.post(
        '/api/v1/items',
        {
            'name': 'Counted',
            'template_id': await org.get(product),
            'location_id': place,
            'quantity': 100,
            'uom_id': await org.get('gram'),
        },
    )
    return made['id']


@record('counted_place')
async def _counted_place(org: Org) -> Any:
    """A place with a count open on it, apart from the other records' places."""
    made = await org.post('/api/v1/locations', {'name': 'Counted Shelf'})
    return made['id']


@record('open_count')
async def _open_count(org: Org) -> Any:
    place = await org.get('counted_place')
    await _item_on(org, place, 'product')
    made = await org.post(_API, {'name': 'Open count', 'location_id': place})
    if made['status'] != 'in_progress':
        await org.call(
            'PATCH', f'{_API}/{made["id"]}/status', json={'status': 'in_progress'}
        )
    return made['id']


@record('count_row')
async def _count_row(org: Org) -> Any:
    rows = await org.call('GET', f'{_API}/{await org.get("open_count")}/items')
    return rows['items'][0]['id']


@record('late_item')
async def _late_item(org: Org) -> Any:
    """A record that appeared on the counted place after the count opened."""
    await org.get('open_count')
    return await _item_on(org, await org.get('counted_place'), 'product2')


@record('count_schedule')
async def _count_schedule(org: Org) -> Any:
    made = await org.post(
        _SCHEDULES,
        {'name': 'Weekly', 'location_id': await org.get('counted_place')},
    )
    return made['id']


_SCOPE = {'storage_location_id': R('location'), 'category_id': R('category')}
_COUNTED = {
    'counted_quantity': 100,
    'assignee_id': R('member'),
    'lot_id': R('lot'),
}

CASES = [
    Case(f'POST {_API}', {'name': 'Full count', 'location_id': R('location')}),
    Case(f'POST {_SCHEDULES}', {'name': 'By place', 'location_id': R('location')}),
    Case(
        f'POST {_SCHEDULES}',
        {'name': 'By category', 'scope': 'category', 'scope_filter': _SCOPE},
    ),
    Case(
        f'PATCH {_SCHEDULES}/{{schedule_id}}',
        {'scope_filter': _SCOPE},
        at={'schedule_id': 'count_schedule'},
    ),
    Case(
        f'POST {_API}/{{stock_take_id}}/items',
        {
            'item_id': R('late_item'),
            'location_id': R('counted_place'),
            'counted_quantity': 100,
        },
        at={'stock_take_id': 'open_count'},
    ),
    Case(
        f'PATCH {_API}/{{stock_take_id}}/items/bulk-count',
        [{'item_id': R('count_row'), **_COUNTED}],
        at={'stock_take_id': 'open_count'},
    ),
    Case(
        f'PATCH {_API}/{{stock_take_id}}/items/{{item_id}}/count',
        {'item_id': Own('count_row'), **_COUNTED},
        at={'stock_take_id': 'open_count', 'item_id': 'count_row'},
    ),
]

_NOT_READ = 'not read when a row is added to a count, so it is never stored'

NO_CASE = {
    (f'PATCH {_API}/{{stock_take_id}}/items/{{item_id}}/count', 'item_id'): (
        'the row is the one the path names; this one is never read'
    ),
    (f'POST {_API}/{{stock_take_id}}/items', 'assignee_id'): _NOT_READ,
    (f'POST {_API}/{{stock_take_id}}/items', 'lot_id'): _NOT_READ,
}
