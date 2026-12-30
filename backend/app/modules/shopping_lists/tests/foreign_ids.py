"""Shopping lists' cases: every id its request bodies carry, of another organization."""

from __future__ import annotations

from typing import Any

from tests.integration._foreign_ids import Case, Org, R, record

_API = '/api/v1/shopping-lists'


@record('shopping_list')
async def _shopping_list(org: Org) -> Any:
    return (await org.post(_API, {'name': 'Weekly'}))['id']


@record('order_list')
async def _order_list(org: Org) -> Any:
    made = await org.post(_API, {'name': 'To order'})
    await org.post(
        f'{_API}/{made["id"]}/items',
        {'name': 'Flour', 'template_id': await org.get('product'), 'quantity': 1},
    )
    return made['id']


@record('shopping_line')
async def _shopping_line(org: Org) -> Any:
    made = await org.post(
        f'{_API}/{await org.get("shopping_list")}/items', {'name': 'Soap'}
    )
    return made['id']


_ENTRY = {
    'name': 'Rice',
    'quantity': 1,
    'uom_id': R('mass_unit'),
    'item_id': R('item'),
    'category_id': R('category'),
    'template_id': R('product'),
}

CASES = [
    Case(
        f'POST {_API}/{{list_id}}/convert-to-po',
        {'supplier_id': R('partner')},
        at={'list_id': 'order_list'},
    ),
    Case(f'POST {_API}/{{list_id}}/items', _ENTRY, at={'list_id': 'shopping_list'}),
    Case(
        f'POST {_API}/{{list_id}}/items/bulk',
        [_ENTRY],
        at={'list_id': 'shopping_list'},
    ),
    Case(
        f'PUT {_API}/{{list_id}}/items/{{item_id}}',
        {'uom_id': R('mass_unit')},
        at={'list_id': 'shopping_list', 'item_id': 'shopping_line'},
    ),
]
