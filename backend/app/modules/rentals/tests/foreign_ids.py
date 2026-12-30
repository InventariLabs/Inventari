"""Rentals' cases: every id its request bodies carry, of another organization.

The customer page asks with no account: the link's token says whose things it
shows.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from app.models.item import Item
from tests.integration._foreign_ids import Case, Org, Own, R, record

_API = '/api/v1/rentals'
_PAGE = '/public/rentals/catalogue'
_HEADERS = {'X-Public-Link': 'catalogue_token'}


def _moment(days: int) -> str:
    return (datetime.now(UTC) + timedelta(days=days)).isoformat()


def _day(days: int) -> str:
    return (datetime.now(UTC) + timedelta(days=days)).date().isoformat()


async def _unit(org: Org, model: str, serial: str) -> str:
    """A unit of the fleet; units of one model stand in for each other."""
    item = Item(
        name=f'{model} {serial}',
        organization_id=org.id,
        storage_location_id=uuid.UUID(await org.get('location')),
        category_id=uuid.UUID(await org.get('asset_category')),
        quantity=1,
        meta_data={
            'equipment': {
                'model': model,
                'serial_number': serial,
                'equipment_status': 'AVAILABLE',
            }
        },
    )
    return str((await org.add(item)).id)


async def _booking(org: Org, item_id: str, first: int, last: int) -> dict:
    return await org.post(
        f'{_API}/bookings',
        {
            'borrower_name': 'Borrower',
            'starts_at': _moment(first),
            'ends_at': _moment(last),
            'lines': [{'item_id': item_id}],
        },
    )


@record('rental_unit')
async def _rental_unit(org: Org):
    """A unit nobody has booked."""
    return await _unit(org, 'Projector', 'PR-1')


@record('kit_unit')
async def _kit_unit(org: Org):
    return await _unit(org, 'Screen', 'SC-1')


@record('kit_member')
async def _kit_member(org: Org):
    return await _unit(org, 'Cable', 'CB-1')


@record('rental_kit')
async def _rental_kit(org: Org):
    made = await org.post(
        f'{_API}/kits',
        {'name': 'Cinema', 'members': [{'item_id': await org.get('kit_member')}]},
    )
    return made['id']


@record('reserved_unit')
async def _reserved_unit(org: Org):
    return await _unit(org, 'Speaker', 'SP-1')


@record('unit_booking')
async def _unit_booking(org: Org):
    """A booking of the one speaker, not yet picked up."""
    return (await _booking(org, await org.get('reserved_unit'), 1, 2))['id']


@record('lent_unit')
async def _lent_unit(org: Org):
    return await _unit(org, 'Camera', 'CA-1')


@record('spare_unit')
async def _spare_unit(org: Org):
    return await _unit(org, 'Camera', 'CA-2')


@record('lent_booking')
async def _lent_booking(org: Org):
    """Picked up, with the same unit booked again later."""
    unit = await org.get('lent_unit')
    await org.get('spare_unit')
    booking = await _booking(org, unit, 1, 2)
    await org.post(f'{_API}/bookings/{booking["id"]}/pickup', {'item_ids': [unit]})
    return booking['id']


@record('lent_booking_unit')
async def _lent_booking_unit(org: Org):
    booking = await org.call('GET', f'{_API}/bookings/{await org.get("lent_booking")}')
    return booking['lines'][0]['units'][0]['id']


@record('later_line')
async def _later_line(org: Org):
    await org.get('lent_booking')
    later = await _booking(org, await org.get('lent_unit'), 10, 11)
    return later['lines'][0]['id']


@record('catalogue_token')
async def _catalogue_token(org: Org):
    made = await org.post(f'{_API}/catalogue/public-link')
    return made['url'].partition('#')[2]


@record('catalogue_thing')
async def _catalogue_thing(org: Org):
    """What the customer page shows."""
    await _unit(org, 'Tent', 'TE-1')
    await org.call(
        'PUT', f'{_API}/catalogue/things', json={'keys': ['m:Tent'], 'shown': True}
    )
    page = await org.call(
        'GET',
        _PAGE,
        headers={'X-Public-Link': await org.get('catalogue_token')},
    )
    return page['things'][0]['id']


@record('rental_request')
async def _rental_request(org: Org):
    """A request sent through the customer page, waiting for an answer."""
    await org.post(
        f'{_PAGE}/requests',
        {
            'submission_id': str(uuid.uuid4()),
            'lines': [{'thing_id': await org.get('catalogue_thing'), 'quantity': 1}],
            'start_date': _day(20),
            'end_date': _day(21),
            'name': 'Customer',
            'phone': '600 100 200',
        },
        headers={'X-Public-Link': await org.get('catalogue_token')},
    )
    waiting = await org.call('GET', f'{_API}/requests')
    return waiting['items'][0]['id']


def _window() -> dict:
    return {'starts_at': _moment(30), 'ends_at': _moment(31)}


_KIT = {'name': 'Stage', 'members': [{'item_id': R('kit_unit')}]}

_RETURN = {
    'units': [
        {
            'unit_id': R('lent_booking_unit'),
            'condition': 'NEEDS_REPAIR',
            'service_reason': 'Cracked lens',
            'service_until': _moment(40),
        }
    ],
    'moves': [
        {
            'line_id': R('later_line'),
            'from_item_id': R('lent_unit'),
            'to_item_id': R('spare_unit'),
        }
    ],
}

_SELECTION = {
    'lines': [{'thing_id': R('catalogue_thing'), 'quantity': 1}],
    'start_date': _day(5),
    'end_date': _day(6),
}

CASES = [
    Case(
        f'POST {_API}/blocks',
        {'item_id': R('rental_unit'), 'reason': 'Service', **_window()},
    ),
    Case(
        f'POST {_API}/bookings',
        {
            'borrower_partner_id': R('customer'),
            'request_id': R('rental_request'),
            'lines': [{'item_id': R('rental_unit')}],
            **_window(),
        },
    ),
    Case(
        f'POST {_API}/bookings',
        {
            'borrower_user_id': R('member'),
            'lines': [{'kit_id': R('rental_kit')}],
            **_window(),
        },
    ),
    Case(
        f'POST {_API}/bookings/check',
        {'lines': [{'item_id': R('rental_unit')}], **_window()},
    ),
    Case(
        f'POST {_API}/bookings/check',
        {'lines': [{'kit_id': R('rental_kit')}], **_window()},
    ),
    Case(
        f'POST {_API}/bookings/check',
        {
            'booking_id': R('unit_booking'),
            'lines': [{'item_id': Own('reserved_unit')}],
            'starts_at': _moment(1),
            'ends_at': _moment(2),
        },
        quiet='the booking being edited is only left out of what takes the units',
    ),
    Case(
        f'POST {_API}/bookings/{{booking_id}}/pickup',
        {'item_ids': [R('reserved_unit')]},
        at={'booking_id': 'unit_booking'},
    ),
    Case(
        f'POST {_API}/bookings/{{booking_id}}/return',
        _RETURN,
        at={'booking_id': 'lent_booking'},
    ),
    Case(f'PUT {_API}/buffer-rules', {'category_id': R('asset_category')}),
    Case(f'POST {_API}/kits', _KIT),
    Case(f'PUT {_API}/kits/{{kit_id}}', _KIT, at={'kit_id': 'rental_kit'}),
    Case(
        f'PUT {_API}/price-rules',
        {'category_id': R('asset_category'), 'day': '10.00'},
    ),
    Case(f'POST {_PAGE}/estimate', _SELECTION, headers=_HEADERS),
    Case(
        f'POST {_PAGE}/requests',
        {
            **_SELECTION,
            'submission_id': str(uuid.uuid4()),
            'name': 'Another customer',
            'phone': '700 300 400',
        },
        headers=_HEADERS,
    ),
]

NO_CASE = {
    (f'POST {_API}/clients', 'tax_id'): 'a tax number as the client writes it',
    (f'POST {_PAGE}/requests', 'tax_id'): 'a tax number as the customer writes it',
    (f'POST {_PAGE}/requests', 'submission_id'): (
        "the sender's own number for one press of the button, looked for only "
        "among the organization's own requests; it names no record"
    ),
}
