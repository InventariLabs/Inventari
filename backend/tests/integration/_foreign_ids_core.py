"""Core's cases, and the records more than one module's cases start from."""

from __future__ import annotations

from decimal import Decimal
from unittest.mock import AsyncMock
from uuid import UUID

from sqlalchemy import select

from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from app.services.storage._codes import REPRINT_KEY
from app.services.token_service import get_password_hash
from tests.integration._foreign_ids import Case, Org, Own, R, record
from tests.integration._shelf import put_on_shelf, shelf_keeper

# ─── records ──────────────────────────────────────────────────────


async def _location_named(org: Org, name: str) -> str:
    return (await org.post('/api/v1/locations', {'name': name}))['id']


@record('location')
async def _location(org: Org):
    return await _location_named(org, 'Cold Storage')


@record('location2')
async def _location2(org: Org):
    return await _location_named(org, 'Receiving')


@record('empty_location')
async def _empty_location(org: Org):
    return await _location_named(org, 'Spare Shelf')


@record('relabelled_location')
async def _relabelled_location(org: Org):
    location_id = await _location_named(org, 'Old Stickers')
    async with org.db() as db:
        location = await db.get(StorageLocation, location_id)
        location.settings = {**(location.settings or {}), REPRINT_KEY: 'OLD-1'}
    return location_id


@record('category')
async def _category(org: Org):
    made = await org.post(
        '/api/v1/categories', {'name': 'Fasteners', 'group_label': 'Hardware'}
    )
    return made['id']


@record('category_group')
async def _category_group(org: Org):
    await org.get('category')
    return 'Hardware'


async def _shared_unit(org: Org, symbol: str) -> Uom:
    async with org.db() as db:
        return (
            await db.scalars(
                select(Uom).where(Uom.symbol == symbol, Uom.organization_id.is_(None))
            )
        ).one()


@record('gram')
async def _gram(org: Org):
    return (await _shared_unit(org, 'g')).id


@record('piece')
async def _piece(org: Org):
    return (await _shared_unit(org, 'pcs')).id


async def _own_unit(org: Org, like: str, symbol: str, factor: int):
    """The organization's own unit beside a shared one; no endpoint makes one."""
    shared = await _shared_unit(org, like)
    unit = Uom(
        organization_id=org.id,
        category_id=shared.category_id,
        name=f'Own {symbol}',
        symbol=symbol,
        factor=Decimal(factor),
    )
    return (await org.add(unit)).id


@record('count_unit')
async def _count_unit(org: Org):
    return await _own_unit(org, 'pcs', 'owntray', 1)


@record('mass_unit')
async def _mass_unit(org: Org):
    return await _own_unit(org, 'g', 'ownlb', 500)


@record('volume_unit')
async def _volume_unit(org: Org):
    return await _own_unit(org, 'ml', 'owncup', 250)


async def _product_of(org: Org, name: str, unit: str = 'gram', **extra) -> str:
    made = await org.post(
        '/api/v1/items/product-templates',
        {'name': name, 'uom_id': await org.get(unit), **extra},
    )
    return made['id']


@record('product')
async def _product(org: Org):
    return await _product_of(org, 'Flour')


@record('product2')
async def _product2(org: Org):
    return await _product_of(org, 'Sugar')


@record('unstocked_product')
async def _unstocked_product(org: Org):
    return await _product_of(org, 'Salt')


@record('bare_product')
async def _bare_product(org: Org):
    return await _product_of(org, 'Yeast')


@record('counted_product')
async def _counted_product(org: Org):
    return await _product_of(org, 'Jam jar', unit='piece')


@record('lot')
async def _lot(org: Org):
    """A batch of ``product`` standing on a shelf."""
    product_id = await org.get('product')
    location_id = await org.get('location')
    async with org.db() as db:
        lot = StockLot(
            organization_id=org.id, product_template_id=product_id, name='LOT-1'
        )
        db.add(lot)
        await db.flush()
        await put_on_shelf(
            db,
            await shelf_keeper(db, org.id),
            await db.get(ProductTemplate, product_id),
            UUID(location_id),
            5000,
            lot_id=lot.id,
        )
        return str(lot.id)


@record('item')
async def _item(org: Org):
    made = await org.post(
        '/api/v1/items',
        {
            'name': 'Flour',
            'template_id': await org.get('product'),
            'location_id': await org.get('location'),
            'quantity': 5000,
            'uom_id': await org.get('gram'),
        },
    )
    return made['id']


@record('unstocked_item')
async def _unstocked_item(org: Org):
    made = await org.post(
        '/api/v1/items',
        {
            'name': 'Salt',
            'template_id': await org.get('unstocked_product'),
            'location_id': await org.get('location'),
            'quantity': 0,
        },
    )
    return made['id']


@record('counted_item')
async def _counted_item(org: Org):
    made = await org.post(
        '/api/v1/items',
        {
            'name': 'Jam jar',
            'template_id': await org.get('counted_product'),
            'location_id': await org.get('location'),
            'quantity': 12,
            'uom_id': await org.get('piece'),
        },
    )
    return made['id']


async def _partner_of(org: Org, name: str, kind: str) -> str:
    return (await org.post('/api/v1/partners', {'name': name, 'type': kind}))['id']


@record('partner')
async def _partner(org: Org):
    return await _partner_of(org, 'Corner Supplier', 'SUPPLIER')


@record('customer')
async def _customer(org: Org):
    return await _partner_of(org, 'Corner Client', 'CUSTOMER')


@record('location_type')
async def _location_type(org: Org):
    made = await org.post(
        '/api/v1/location-types', {'name': 'Bay', 'icon': 'Box', 'type_code': 'BAY'}
    )
    return made['id']


@record('role')
async def _role(org: Org):
    made = await org.post(
        '/api/v1/roles', {'name': 'Picker', 'permissions': ['items:read']}
    )
    return made['id']


async def _user_of(org: Org, name: str, role: str) -> str:
    user = User(
        email=f'{name}-{org.id}@example.com',
        hashed_password=get_password_hash('testpassword123'),
        full_name=name.title(),
        organization_id=org.id,
        role=role,
        is_active=True,
    )
    return (await org.add(user)).id


@record('member')
async def _member(org: Org):
    return await _user_of(org, 'member', 'user')


@record('approver')
async def _approver(org: Org):
    return await _user_of(org, 'approver', 'admin')


@record('ai_connection')
async def _ai_connection(org: Org):
    made = await org.post(
        '/api/v1/ai-connections',
        {'name': 'Own model', 'provider': 'openai', 'api_key': 'sk-test'},
    )
    return made['id']


@record('ai_purpose')
async def _ai_purpose(org: Org):
    listed = await org.call('GET', '/api/v1/ai-connections/purposes')
    return next(p['key'] for p in listed['items'] if p['capability'] == 'text')


@record('label_code')
async def _label_code(org: Org):
    made = await org.post('/api/v1/labels/pool/generate', {'count': 1})
    return made[0]['short_code']


# ─── cases ────────────────────────────────────────────────────────

_TEMPLATE = '/api/v1/items/product-templates'

_ITEMS = [
    Case(
        'POST /api/v1/items',
        {
            'name': 'Rice',
            'location_id': R('location'),
            'category_id': R('category'),
            'uom_id': R('mass_unit'),
            'weight_uom_id': R('mass_unit'),
            'volume_uom_id': R('volume_unit'),
            'quantity': 1,
        },
    ),
    Case(
        'POST /api/v1/items',
        {
            'name': 'Flour',
            'location_id': Own('location'),
            'template_id': R('product'),
            'quantity': 1,
        },
    ),
    Case(
        'PUT /api/v1/items/{item_id}',
        {
            'location_id': R('location2'),
            'category_id': R('category'),
            'uom_id': R('mass_unit'),
            'weight_uom_id': R('mass_unit'),
            'unit_confirmed_over_template': True,
        },
        at={'item_id': 'unstocked_item'},
    ),
    Case(
        'PATCH /api/v1/items/bulk',
        {'item_ids': [R('item')], 'update_data': {'location_id': Own('location2')}},
        quiet='a bulk change passes over an item it does not find',
    ),
    Case(
        'PATCH /api/v1/items/bulk',
        {
            'item_ids': [Own('item')],
            'update_data': {
                'location_id': R('location2'),
                'category_id': R('category'),
                'weight_uom_id': R('mass_unit'),
            },
        },
    ),
    Case(
        'PATCH /api/v1/items/bulk',
        {
            'item_ids': [Own('unstocked_item')],
            'update_data': {
                'uom_id': R('mass_unit'),
                'unit_confirmed_over_template': True,
            },
        },
    ),
    Case(
        'PATCH /api/v1/items/{item_id}/consume',
        {'quantity': 1, 'uom_id': R('mass_unit')},
        at={'item_id': 'item'},
    ),
    Case(
        'PATCH /api/v1/items/{item_id}/discard',
        {'quantity': 1, 'uom_id': R('mass_unit'), 'reason': 'damaged'},
        at={'item_id': 'item'},
    ),
    Case(
        'PATCH /api/v1/items/{item_id}/move',
        {'to_location_id': R('location2')},
        at={'item_id': 'item'},
    ),
    Case(
        'POST /api/v1/items/{item_id}/use-partially',
        {'left': 1, 'left_uom_id': R('count_unit')},
        at={'item_id': 'counted_item'},
    ),
    Case(
        f'POST {_TEMPLATE}',
        {
            'name': 'Oats',
            'uom_id': R('mass_unit'),
            'weight_uom_id': R('mass_unit'),
            'volume_uom_id': R('volume_unit'),
        },
    ),
    Case(
        f'PATCH {_TEMPLATE}/{{template_id}}',
        {
            'uom_id': R('mass_unit'),
            'weight_value': 1,
            'weight_uom_id': R('mass_unit'),
            'volume_value': 1,
            'volume_uom_id': R('volume_unit'),
        },
        at={'template_id': 'bare_product'},
    ),
    Case(
        f'POST {_TEMPLATE}/{{template_id}}/merge',
        {'merged_template_id': R('product2')},
        at={'template_id': 'product'},
    ),
    Case(
        'PATCH /api/v1/categories/groups',
        {
            'current_name': Own('category_group'),
            'new_name': 'Tools',
            'category_ids': [R('category')],
        },
    ),
]

_PLACES = [
    Case(
        'POST /api/v1/locations',
        {
            'name': 'Bin',
            'parent_id': R('location'),
            'location_type_id': R('location_type'),
            'partner_id': R('partner'),
        },
    ),
    Case(
        'PUT /api/v1/locations/{location_id}',
        {
            'parent_id': R('location'),
            'location_type_id': R('location_type'),
            'partner_id': R('partner'),
        },
        at={'location_id': 'empty_location'},
    ),
    Case(
        'POST /api/v1/locations/hierarchy',
        {
            'parent_id': R('location'),
            'steps': [{'name': 'Aisle'}],
            'location_type_id': R('location_type'),
        },
    ),
    Case(
        'POST /api/v1/locations/hierarchy',
        {'steps': [{'id': R('location')}, {'name': 'Aisle'}]},
    ),
    Case(
        'POST /api/v1/locations/reorg',
        {
            'operations': [
                {
                    'op': 'move',
                    'id': R('empty_location'),
                    'parent_id': R('location'),
                }
            ]
        },
        quiet='a batch refused is answered 207, each operation with its reason',
    ),
    Case(
        'POST /api/v1/locations/reprinted',
        {'location_ids': [R('relabelled_location')]},
        quiet='marking stickers printed passes over a location it does not find',
    ),
    Case(
        'POST /api/v1/locations/{location_id}/archive',
        {'move_items_to': R('location2')},
        at={'location_id': 'location'},
    ),
    Case(
        'POST /api/v1/labels/pool/generate',
        {'count': 1, 'target_location_id': R('location')},
    ),
    Case(
        'POST /api/v1/labels/scan/{short_code:path}/assign',
        {
            'name': 'Beans',
            'location_id': R('location'),
            'category_id': R('category'),
            'uom_id': R('mass_unit'),
            'weight_uom_id': R('mass_unit'),
        },
        at={'short_code': 'label_code'},
    ),
]

_PEOPLE_AND_SETTINGS = [
    Case(
        'PUT /api/v1/ai-connections/bindings',
        {'purpose_key': Own('ai_purpose'), 'connection_id': R('ai_connection')},
    ),
    Case(
        'POST /api/v1/ai-connections/test',
        {'connection_id': R('ai_connection')},
        quiet='a connection not found is reported in the body',
        patches={
            'app.core.llm.openai_client.OpenAiCompatibleClient.list_models': (
                AsyncMock(return_value=['a-model'])
            )
        },
    ),
    Case(
        'POST /api/v1/organizations/my/invitation-code',
        {'email': 'invited@example.com', 'role_id': R('role')},
    ),
    Case(
        'PATCH /api/v1/organizations/my/members/{user_id}/role',
        {'role_id': R('role')},
        at={'user_id': 'member'},
    ),
]

CASES = [*_ITEMS, *_PLACES, *_PEOPLE_AND_SETTINGS]

_A_TAX_NUMBER = 'a tax number, not the id of a record'
_A_SEED_PROFILE = 'a profile shipped with the installation, shared by everyone'
_A_PROVIDERS_CLIENT = "the sign-in provider's name for this installation"

NO_CASE = {
    ('PUT /api/v1/admin/sign-in-provider', 'client_id'): _A_PROVIDERS_CLIENT,
    ('POST /api/v1/admin/sign-in-provider/test', 'client_id'): _A_PROVIDERS_CLIENT,
    ('POST /api/v1/auth/login', 'client_id'): _A_PROVIDERS_CLIENT,
    ('POST /api/v1/onboarding/setup', 'profile_id'): _A_SEED_PROFILE,
    ('POST /api/v1/onboarding/switch-profile', 'profile_id'): _A_SEED_PROFILE,
    ('PUT /api/v1/organizations', 'tax_id'): _A_TAX_NUMBER,
    ('POST /api/v1/partners', 'tax_id'): _A_TAX_NUMBER,
    ('PUT /api/v1/partners/{partner_id}', 'tax_id'): _A_TAX_NUMBER,
    ('POST /api/v1/locations/reorg', 'operations.temporary_id'): (
        'a name the request gives a location it is about to create'
    ),
}
