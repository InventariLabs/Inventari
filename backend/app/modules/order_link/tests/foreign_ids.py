"""The order link's cases: every id the customer's page sends, of another organization.

The page asks with no account: the link's token says whose customer it is.
"""

from __future__ import annotations

from datetime import date, timedelta

from tests.integration._foreign_ids import Case, Org, R, record

_PUBLIC = '/public/order-link'

_HEADERS = {'X-Order-Link': 'order_link_token'}


def _wanted_date() -> str:
    return (date.today() + timedelta(days=7)).isoformat()


@record('order_link_token')
async def _order_link_token(org: Org):
    made = await org.post(
        f'/api/v1/order-link/partners/{await org.get("customer")}/link', {}
    )
    return made['url'].split('#')[1]


@record('link_order')
async def _link_order(org: Org):
    """An order the customer sent through the link, still waiting."""
    made = await org.post(
        f'{_PUBLIC}/orders',
        {
            'lines': [{'product_id': await org.get('sold_sugar'), 'quantity': 1}],
            'key': 'already-waiting',
            'wanted_date': _wanted_date(),
        },
        headers={**org.headers, 'X-Order-Link': await org.get('order_link_token')},
    )
    return made['order_id']


_LINES = [{'product_id': R('sold_flour'), 'quantity': 1}]

CASES = [
    Case(f'POST {_PUBLIC}/basket', {'lines': _LINES}, headers=_HEADERS),
    Case(
        f'POST {_PUBLIC}/orders',
        {
            'lines': _LINES,
            'key': 'sent-by-the-case',
            'wanted_date': _wanted_date(),
            'replaces': R('link_order'),
        },
        headers=_HEADERS,
    ),
]
