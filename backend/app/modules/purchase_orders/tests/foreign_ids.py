"""Purchasing's cases: every id its request bodies carry, of another organization."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from tests.integration._foreign_ids import Case, Org, Own, R, record

_API = '/api/v1/purchase-orders'


async def _order(org: Org) -> Any:
    return await org.post(
        _API,
        {
            'partner_id': await org.get('partner'),
            'scheduled_date': (date.today() + timedelta(days=7)).isoformat(),
            'lines': [
                {
                    'product_template_id': await org.get('product'),
                    'quantity_ordered': 5,
                }
            ],
        },
    )


@record('purchase_order')
async def _purchase_order(org: Org) -> Any:
    return (await _order(org))['id']


@record('confirmed_order')
async def _confirmed_order(org: Org) -> Any:
    order = await _order(org)
    await org.post(f'{_API}/{order["id"]}/confirm')
    return order['id']


@record('confirmed_order_line')
async def _confirmed_order_line(org: Org) -> Any:
    order_id = await org.get('confirmed_order')
    order = await org.call('GET', f'{_API}/{order_id}')
    return order['lines'][0]['id']


@record('typed_order')
async def _typed_order(org: Org) -> Any:
    """A confirmed order with a line typed by hand, which names no product."""
    order = await org.post(
        _API,
        {
            'partner_id': await org.get('partner'),
            'lines': [{'name': 'Spare part', 'quantity_ordered': 5}],
        },
    )
    await org.post(f'{_API}/{order["id"]}/confirm')
    return order['id']


@record('typed_order_line')
async def _typed_order_line(org: Org) -> Any:
    order_id = await org.get('typed_order')
    order = await org.call('GET', f'{_API}/{order_id}')
    return order['lines'][0]['id']


@record('reorder_rule')
async def _reorder_rule(org: Org) -> Any:
    made = await org.post(
        f'{_API}/reorder-rules',
        {
            'product_template_id': await org.get('product'),
            'location_id': await org.get('location'),
            'min_quantity': 10,
            'max_quantity': 20,
            'preferred_partner_id': await org.get('partner'),
        },
    )
    return made['id']


@record('price_entry')
async def _price_entry(org: Org) -> Any:
    made = await org.post(
        f'{_API}/pricelist',
        {
            'partner_id': await org.get('partner'),
            'product_template_id': await org.get('product'),
            'unit_price': 2,
            'valid_from': date.today().isoformat(),
        },
    )
    return made['id']


_LINE = {
    'product_template_id': R('product'),
    'quantity_ordered': 3,
    'uom_id': R('mass_unit'),
    'source_reorder_rule_id': R('reorder_rule'),
}

CASES = [
    Case(f'POST {_API}', {'partner_id': R('partner'), 'lines': [_LINE]}),
    Case(
        f'PATCH {_API}/{{po_id}}',
        {'partner_id': R('partner'), 'lines': [_LINE]},
        at={'po_id': 'purchase_order'},
    ),
    Case(
        f'POST {_API}/pricelist',
        {
            'partner_id': R('partner'),
            'product_template_id': R('product2'),
            'unit_price': 3,
            'uom_id': R('mass_unit'),
            'valid_from': date.today().isoformat(),
        },
    ),
    Case(
        f'PATCH {_API}/pricelist/{{entry_id}}',
        {'uom_id': R('mass_unit')},
        at={'entry_id': 'price_entry'},
    ),
    Case(
        f'POST {_API}/reorder-rules',
        {
            'product_template_id': R('product2'),
            'location_id': R('location2'),
            'min_quantity': 1,
            'max_quantity': 2,
            'preferred_partner_id': R('partner'),
        },
    ),
    Case(
        f'PATCH {_API}/reorder-rules/{{rule_id}}',
        {'preferred_partner_id': R('partner')},
        at={'rule_id': 'reorder_rule'},
    ),
    Case(
        f'POST {_API}/replenishment/draft-pos',
        {'reorder_rule_ids': [R('reorder_rule')]},
        quiet='a draft lists each rule it could not find',
    ),
    Case(
        f'POST {_API}/{{po_id}}/create-receipt',
        {
            'target_location_id': R('location'),
            'lines': [{'po_line_id': R('confirmed_order_line'), 'quantity': 1}],
        },
        at={'po_id': 'confirmed_order'},
    ),
    Case(
        f'POST {_API}/{{po_id}}/create-receipt',
        {
            'target_location_id': Own('location'),
            'lines': [
                {
                    'po_line_id': R('typed_order_line'),
                    'quantity': 1,
                    'product_template_id': R('product'),
                }
            ],
        },
        at={'po_id': 'typed_order'},
    ),
]
