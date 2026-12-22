"""An agent is told what the screens show.

The person checks an answer against the screen in front of them: the places
and records the general lists keep, a unit and a place path as written there,
the products already past their date, and labels in their own language.
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import bearer
from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from tests.integration._shelf import anchor_pending_records

pytestmark = pytest.mark.usefixtures('frozen_clock')

_META = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': {},
}


def _rpc(client, key: str, method: str, params: dict, name: str) -> dict:
    response = client.post(
        '/api/v1/mcp-server/mcp',
        json={
            'jsonrpc': '2.0',
            'id': 3,
            'method': method,
            'params': {**params, '_meta': _META},
        },
        headers={
            'Content-Type': 'application/json',
            'Accept-Language': 'pl',
            **bearer(key),
            'Mcp-Protocol-Version': '2026-07-28',
            'Mcp-Method': method,
            'Mcp-Name': name,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()['result']


def _call(client, key: str, name: str, arguments: dict | None = None) -> dict:
    params = {'name': name, 'arguments': arguments or {}}
    return _rpc(client, key, 'tools/call', params, name)


def _answer(client, key: str, name: str, arguments: dict | None = None) -> dict:
    result = _call(client, key, name, arguments)
    assert result.get('isError') is not True, result
    return result['structuredContent']


def _names(nodes: list[dict]) -> list[str]:
    """Every name in a tree of places, or in a flat list of them."""
    return [
        name
        for node in nodes
        for name in [node['name'], *_names(node.get('children', []))]
    ]


@pytest.fixture
def home(
    db_session: Session, mcp_org: Organization, mcp_user: User
) -> dict[str, StorageLocation | Item]:
    """A kitchen, and an office whose places and laptop the equipment module claims."""

    def place(name: str, parent: StorageLocation | None = None, **more):
        location = StorageLocation(
            organization_id=mcp_org.id,
            created_by=mcp_user.id,
            name=name,
            parent_id=parent.id if parent else None,
            **more,
        )
        db_session.add(location)
        db_session.flush()
        return location

    pieces = db_session.scalars(select(Uom).where(Uom.symbol == 'pcs')).one()
    computers = Category(
        organization_id=mcp_org.id, name='Computers', context_tag='equipment'
    )
    db_session.add(computers)
    db_session.flush()

    warehouse = place('Main Warehouse')
    cold = place('Cold Storage', warehouse)
    fridge = place('Fridge A', cold)
    office = place('Office Building', context_tag='equipment')
    server_room = place('Server Room', office, context_tag='equipment')
    customers = place('Customers', usage='customer')

    products = {
        name: ProductTemplate(organization_id=mcp_org.id, name=name, uom_id=pieces.id)
        for name in ('Plum Butter', 'Classic Hummus', 'Work Laptop', 'Spare Laptop')
    }
    db_session.add_all(products.values())
    db_session.flush()

    def record(name: str, location: StorageLocation, days: int, **more) -> Item:
        row = Item(
            organization_id=mcp_org.id,
            storage_location_id=location.id,
            template_id=products[name].id,
            name=name,
            quantity=Decimal('4'),
            uom_id=pieces.id,
            expiry_date=date.today() + timedelta(days=days),
            **more,
        )
        db_session.add(row)
        return row

    rows = {
        'butter': record('Plum Butter', fridge, 5, shelf_location='Bottom'),
        'hummus': record('Classic Hummus', fridge, -3),
        'laptop': record('Work Laptop', server_room, 2, category_id=computers.id),
        'old_laptop': record('Spare Laptop', server_room, -2, category_id=computers.id),
    }
    anchor_pending_records(db_session)
    db_session.commit()
    return {
        **rows,
        'warehouse': warehouse,
        'fridge': fridge,
        'office': office,
        'server_room': server_room,
        'customers': customers,
    }


_PATH = 'Main Warehouse › Cold Storage › Fridge A'


def _show_module_data(db_session: Session, org: Organization) -> None:
    org.settings = {**org.settings, 'show_module_data': True}
    db_session.commit()


class TestHiddenModuleData:
    def test_the_places_leave_it_out_and_say_so(
        self, client, mcp_key: str, home
    ) -> None:
        tree = _answer(client, mcp_key, 'get_location_tree')
        listed = _answer(client, mcp_key, 'list_locations')
        resource = _rpc(
            client,
            mcp_key,
            'resources/read',
            {'uri': 'inventari://locations/tree'},
            'inventari://locations/tree',
        )
        read = json.loads(resource['contents'][0]['text'])

        kept = ['Cold Storage', 'Fridge A', 'Main Warehouse']
        assert sorted(_names(tree['roots'])) == kept
        assert sorted(_names(listed['locations'])) == kept
        assert sorted(_names(read['roots'])) == kept
        for answer in (tree, listed, read):
            assert 'Dane modułów na ogólnych listach' in answer['notice']
            assert 'miejsca: 2, wpisy: 2' in answer['notice']

    def test_a_hidden_place_is_refused_as_a_root(
        self, client, mcp_key: str, home
    ) -> None:
        result = _call(
            client,
            mcp_key,
            'get_location_tree',
            {'root_id': str(home['office'].id)},
        )

        assert result['isError'] is True
        assert result['content'][0]['text'].startswith('LOCATION_HIDDEN: ')

    def test_the_virtual_places_are_listed_only_on_request(
        self, client, mcp_key: str, home
    ) -> None:
        everything = _answer(client, mcp_key, 'list_locations', {'usage': 'all'})
        customers = _answer(client, mcp_key, 'list_locations', {'usage': 'customer'})

        assert 'Customers' in _names(everything['locations'])
        assert _names(customers['locations']) == ['Customers']

    def test_search_and_stock_leave_the_records_out(
        self, client, mcp_key: str, home
    ) -> None:
        search = _answer(client, mcp_key, 'search_items', {'query': 'Laptop'})
        levels = _answer(client, mcp_key, 'get_stock_levels')
        shelf = _answer(
            client,
            mcp_key,
            'get_stock_levels',
            {'shelf_id': str(home['server_room'].id)},
        )

        assert search['stock'] == []
        assert search['records'] == []
        assert sorted(row['product_name'] for row in levels['rows']) == [
            'Classic Hummus',
            'Plum Butter',
        ]
        assert shelf['shelf_totals'] == []
        assert all(answer['notice'] for answer in (search, levels, shelf))

    def test_expiring_stock_leaves_the_records_out(
        self, client, mcp_key: str, home
    ) -> None:
        answer = _answer(
            client,
            mcp_key,
            'get_expiring_soon',
            {'days': 30, 'shelf_id': str(home['server_room'].id)},
        )

        assert answer['items'] == []
        assert answer['expired'] == []
        assert answer['shelf_count'] == 0
        assert answer['notice']

    def test_shown_module_data_is_answered_in_full(
        self, client, db_session, mcp_org, mcp_key: str, home
    ) -> None:
        _show_module_data(db_session, mcp_org)

        tree = _answer(client, mcp_key, 'get_location_tree')
        search = _answer(client, mcp_key, 'search_items', {'query': 'Work Laptop'})

        assert {'Office Building', 'Server Room'} <= set(_names(tree['roots']))
        assert [row['name'] for row in search['stock']] == ['Work Laptop']
        assert tree['notice'] is None
        assert search['notice'] is None


class TestAsTheScreensWriteIt:
    def test_a_record_carries_the_unit_label_the_path_and_a_plain_number(
        self, client, mcp_key: str, home
    ) -> None:
        found = _answer(client, mcp_key, 'search_items', {'query': 'Plum'})
        read = _answer(client, mcp_key, 'get_item', {'item_id': str(home['butter'].id)})

        for row in (found['stock'][0], read['item']):
            assert (row['quantity'], row['uom_symbol'], row['unit_label']) == (
                '4',
                'pcs',
                'szt.',
            )
            assert row['shelf_location'] == f'{_PATH} › Bottom'
        assert found['stock'][0]['offered_quantity'] == '4'

    def test_stock_levels_write_the_same_unit_and_number(
        self, client, mcp_key: str, home
    ) -> None:
        levels = _answer(client, mcp_key, 'get_stock_levels')
        totals = _answer(
            client, mcp_key, 'get_stock_levels', {'shelf_id': str(home['fridge'].id)}
        )

        for row in [*levels['rows'], *totals['shelf_totals']]:
            assert (row['quantity'], row['unit_label']) == ('4', 'szt.')

    def test_a_batch_names_the_path_of_each_shelf(
        self, client, mcp_key: str, shelf, item
    ) -> None:
        answer = _answer(client, mcp_key, 'list_lots', {'lot_id': str(item.lot_id)})

        lot = answer['detail']
        assert [place['location_path'] for place in lot['locations']] == [shelf.name]
        assert lot['on_hand'] == '5'


class TestExpiry:
    def test_the_products_past_their_date_are_named(
        self, client, mcp_key: str, home
    ) -> None:
        answer = _answer(client, mcp_key, 'get_expiring_soon', {'days': 30})

        assert [row['name'] for row in answer['items']] == ['Plum Butter']
        assert [
            (row['name'], row['days_left'], row['shelf_location'])
            for row in answer['expired']
        ] == [('Classic Hummus', -3, _PATH)]

    def test_a_named_place_answers_its_stock_whatever_the_place_is_for(
        self, client, db_session, mcp_key: str, home
    ) -> None:
        with db_session.no_autoflush:
            for row in ('butter', 'hummus'):
                home[row].storage_location_id = home['customers'].id
            anchor_pending_records(db_session)
        db_session.commit()

        everywhere = _answer(client, mcp_key, 'get_expiring_soon', {'days': 30})
        there = _answer(
            client,
            mcp_key,
            'get_expiring_soon',
            {'days': 30, 'shelf_id': str(home['customers'].id)},
        )

        assert (everywhere['items'], everywhere['expired']) == ([], [])
        assert [row['name'] for row in there['items']] == ['Plum Butter']
        assert [row['name'] for row in there['expired']] == ['Classic Hummus']
        assert there['shelf_count'] == 1

    def test_the_buckets_are_labelled_in_the_readers_language(
        self, client, mcp_key: str, home
    ) -> None:
        answer = _answer(client, mcp_key, 'get_expiring_soon')

        labels = {bucket['period']: bucket['label'] for bucket in answer['forecast']}
        assert labels == {
            'Expired': 'Przeterminowane',
            'Today': 'Dzisiaj',
            'Tomorrow': 'Jutro',
            'This week': 'Ten tydzień',
            'Next 2 weeks': 'Najbliższe 2 tygodnie',
            'This month': 'Ten miesiąc',
        }
