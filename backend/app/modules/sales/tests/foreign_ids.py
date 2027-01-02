"""Sales' cases: every id its request bodies carry, of another organization."""

from __future__ import annotations

from tests.integration._foreign_ids import Case, Day, Org, Own, R, record

_API = '/api/v1/sales'


async def _priced(org: Org, product: str) -> str:
    product_id = await org.get(product)
    await org.call('PUT', f'{_API}/prices/base/{product_id}', json={'price': 4})
    return product_id


# What the organization sells: the same products, each with a base price.
@record('sold_flour')
async def _sold_flour(org: Org):
    return await _priced(org, 'product')


@record('sold_sugar')
async def _sold_sugar(org: Org):
    return await _priced(org, 'product2')


@record('sold_jam')
async def _sold_jam(org: Org):
    return await _priced(org, 'counted_product')


@record('sold_by_own_unit')
async def _sold_by_own_unit(org: Org):
    """A product kept in a unit of the organization's own, with a base price."""
    made = await org.post(
        '/api/v1/items/product-templates',
        {'name': 'Rye flour', 'uom_id': await org.get('mass_unit')},
    )
    await org.call('PUT', f'{_API}/prices/base/{made["id"]}', json={'price': 4})
    return made['id']


async def _order(org: Org, product: str, quantity: int = 5) -> str:
    made = await org.post(
        f'{_API}/orders',
        {
            'partner_id': await org.get('customer'),
            'lines': [
                {'product_template_id': await org.get(product), 'quantity': quantity}
            ],
        },
    )
    return made['id']


async def _first_line(org: Org, order_id: str) -> str:
    order = await org.call('GET', f'{_API}/orders/{order_id}')
    return order['lines'][0]['id']


@record('sales_order')
async def _sales_order(org: Org):
    return await _order(org, 'sold_sugar')


@record('sales_order_version')
async def _sales_order_version(org: Org):
    order = await org.call('GET', f'{_API}/orders/{await org.get("sales_order")}')
    return order['version']


@record('sales_order_line')
async def _sales_order_line(org: Org):
    return await _first_line(org, await org.get('sales_order'))


@record('supplied_order')
async def _supplied_order(org: Org):
    """An order of the product that purchasing has on its way."""
    return await _order(org, 'sold_flour')


@record('supplied_order_line')
async def _supplied_order_line(org: Org):
    return await _first_line(org, await org.get('supplied_order'))


@record('delivered_order')
async def _delivered_order(org: Org):
    await org.get('counted_item')
    await org.call(
        'PUT',
        f'{_API}/settings',
        json={'dispatch_location_id': await org.get('location')},
    )
    order_id = await _order(org, 'sold_jam', quantity=2)
    await org.post(f'{_API}/orders/{order_id}/confirm', {})
    await org.post(f'{_API}/orders/{order_id}/handover', {})
    return order_id


@record('delivered_order_line')
async def _delivered_order_line(org: Org):
    return await _first_line(org, await org.get('delivered_order'))


@record('price_list')
async def _price_list(org: Org):
    return (await org.post(f'{_API}/price-lists', {'name': 'Wholesale'}))['id']


@record('standing_order')
async def _standing_order(org: Org):
    made = await org.post(
        f'{_API}/partners/{await org.get("customer")}/standing-orders',
        {
            'every_days': 7,
            'next_date': org.day(),
            'lines': [
                {'product_template_id': await org.get('product2'), 'quantity': 1}
            ],
        },
    )
    return made['id']


@record('standing_order_version')
async def _standing_order_version(org: Org):
    listed = await org.call(
        'GET', f'{_API}/partners/{await org.get("customer")}/standing-orders'
    )
    standing_id = await org.get('standing_order')
    return next(
        each['version'] for each in listed['items'] if each['id'] == standing_id
    )


_STANDING = {
    'every_days': 14,
    'next_date': Day(),
    'lines': [{'product_template_id': R('product'), 'quantity': 1}],
}

_LINE = {
    'product_template_id': R('sold_by_own_unit'),
    'quantity': 2,
    'uom_id': R('mass_unit'),
}


def _from_purchase(quantity: int) -> dict:
    return {
        'source_type': 'purchase',
        'source_id': R('confirmed_order_line'),
        'quantity': quantity,
    }


CASES = [
    Case(
        f'POST {_API}/orders/preview',
        {
            'partner_id': R('customer'),
            'lines': [{'product_template_id': R('sold_flour'), 'quantity': 1}],
        },
    ),
    Case(
        f'POST {_API}/orders',
        {
            'partner_id': R('customer'),
            'dispatch_location_id': R('location'),
            'lines': [_LINE],
        },
    ),
    Case(
        f'POST {_API}/orders',
        {
            'partner_id': Own('customer'),
            'lines': [
                {
                    'product_template_id': Own('sold_flour'),
                    'quantity': 1,
                    'promise': _from_purchase(1),
                }
            ],
        },
    ),
    Case(
        f'PATCH {_API}/orders/{{order_id}}',
        {
            'version': Own('sales_order_version'),
            'partner_id': R('customer'),
            'dispatch_location_id': R('location'),
        },
        at={'order_id': 'sales_order'},
    ),
    Case(
        f'POST {_API}/orders/{{order_id}}/lines',
        _LINE,
        at={'order_id': 'sales_order'},
    ),
    Case(
        f'POST {_API}/orders/{{order_id}}/lines',
        {
            'product_template_id': Own('sold_flour'),
            'quantity': 1,
            'promise': _from_purchase(1),
        },
        at={'order_id': 'sales_order'},
    ),
    Case(
        f'POST {_API}/orders/{{order_id}}/lines/{{line_id}}/promises',
        _from_purchase(1),
        at={'order_id': 'supplied_order', 'line_id': 'supplied_order_line'},
    ),
    Case(
        f'POST {_API}/orders/{{order_id}}/returns',
        {
            'lines': [{'line_id': R('delivered_order_line'), 'quantity': 1}],
            'reason_code': 'DAMAGED',
        },
        at={'order_id': 'delivered_order'},
    ),
    Case(
        f'POST {_API}/partners/{{partner_id}}/standing-orders',
        _STANDING,
        at={'partner_id': 'customer'},
    ),
    Case(
        f'PUT {_API}/standing-orders/{{standing_id}}',
        {**_STANDING, 'version': Own('standing_order_version')},
        at={'standing_id': 'standing_order'},
    ),
    Case(
        f'PUT {_API}/partners/{{partner_id}}/terms',
        {'price_list_id': R('price_list')},
        at={'partner_id': 'customer'},
    ),
    Case(
        f'POST {_API}/price-lists/{{list_id}}/rows',
        {'product_template_id': R('product'), 'price': 3},
        at={'list_id': 'price_list'},
    ),
    Case(f'PUT {_API}/settings', {'dispatch_location_id': R('location')}),
]

NO_CASE = {
    (f'POST {_API}/invoice-records/{{record_id}}/outcome', 'invoice_id'): (
        "the accounting program's own number for its invoice; it names no record here"
    ),
}
