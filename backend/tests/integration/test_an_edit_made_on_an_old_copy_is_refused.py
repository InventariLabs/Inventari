"""An edit made on an old copy of a product is refused, not written over the new one.

The record counts its writes in ``version`` and the API sends that number as
the ETag. An edit that names the copy it was made on (``If-Match``) is
refused with 409 ``EDIT_CONFLICT`` once somebody else has saved, and the
refusal says where the record stands now. An edit that names no copy is
applied as it always was. Underneath, the ORM puts the version it read into
the UPDATE's WHERE clause, so a write over a row that moved since it was read
updates nothing; a door that reads the record again under the stock lock
reads the version with it and is not refused for having waited.
"""

from __future__ import annotations

import uuid

import pytest
from fastapi import status
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.models.item import Item

pytestmark = pytest.mark.integration


def _create(client, auth_headers, storage_id) -> dict:
    response = client.post(
        '/api/v1/items',
        headers=auth_headers,
        json={
            'name': f'Patch cable {uuid.uuid4().hex[:6]}',
            'quantity': 1,
            'location_id': str(storage_id),
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return response.json()


def _edit(client, auth_headers, item_id, if_match=None, **fields):
    headers = dict(auth_headers)
    if if_match is not None:
        headers['If-Match'] = if_match
    return client.put(f'/api/v1/items/{item_id}', headers=headers, json=fields)


def test_the_record_is_sent_with_its_version_as_the_etag(
    client, auth_headers, test_storage_location
):
    record = _create(client, auth_headers, test_storage_location.id)

    response = client.get(f'/api/v1/items/{record["id"]}', headers=auth_headers)

    assert response.status_code == status.HTTP_200_OK
    assert response.headers['ETag'] == f'"{record["version"]}"'
    assert response.json()['version'] == record['version']


def test_two_edits_of_one_copy_the_first_lands_and_the_second_is_refused(
    client, auth_headers, test_storage_location, test_user
):
    record = _create(client, auth_headers, test_storage_location.id)
    copy = f'"{record["version"]}"'

    first = _edit(client, auth_headers, record['id'], copy, name='Saved first')
    second = _edit(client, auth_headers, record['id'], copy, name='Saved second')

    assert first.status_code == status.HTTP_200_OK, first.text
    assert first.json()['version'] == record['version'] + 1
    assert first.headers['ETag'] == f'"{record["version"] + 1}"'
    assert second.status_code == status.HTTP_409_CONFLICT, second.text
    detail = second.json()['detail']
    assert detail['code'] == 'EDIT_CONFLICT'
    assert detail['current_version'] == record['version'] + 1
    assert detail['changed_by'] == str(test_user.id)
    assert detail['updated_at'] == first.json()['updated_at']
    now = client.get(f'/api/v1/items/{record["id"]}', headers=auth_headers).json()
    assert now['name'] == 'Saved first'


def test_an_edit_naming_the_current_copy_or_any_copy_is_applied(
    client, auth_headers, test_storage_location
):
    record = _create(client, auth_headers, test_storage_location.id)

    named = _edit(
        client, auth_headers, record['id'], f'"{record["version"]}"', name='Named'
    )
    starred = _edit(client, auth_headers, record['id'], '*', name='Any copy')

    assert named.status_code == status.HTTP_200_OK, named.text
    assert starred.status_code == status.HTTP_200_OK, starred.text
    assert starred.json()['name'] == 'Any copy'


def test_an_edit_naming_no_copy_is_applied_over_a_newer_one(
    client, auth_headers, test_storage_location
):
    """The contract is additive: a client that never read an ETag is not refused."""
    record = _create(client, auth_headers, test_storage_location.id)
    _edit(client, auth_headers, record['id'], f'"{record["version"]}"', name='Newer')

    response = _edit(client, auth_headers, record['id'], name='Without a copy')

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()['name'] == 'Without a copy'


def test_a_refused_edit_writes_nothing_even_when_it_carries_a_quantity(
    client, auth_headers, test_storage_location
):
    record = _create(client, auth_headers, test_storage_location.id)
    _edit(client, auth_headers, record['id'], f'"{record["version"]}"', name='Newer')

    response = _edit(
        client,
        auth_headers,
        record['id'],
        f'"{record["version"]}"',
        quantity=7,
    )

    assert response.status_code == status.HTTP_409_CONFLICT, response.text
    now = client.get(f'/api/v1/items/{record["id"]}', headers=auth_headers).json()
    assert float(now['quantity']) == 1


#: Two edits of one thing the record keeps on its product card, made on one copy.
CARD_EDITS = [
    pytest.param({'min_quantity': 3}, {'min_quantity': 9}, id='threshold'),
    pytest.param({'weight_value': 2}, {'weight_value': 5}, id='unit-weight'),
    pytest.param(
        {'removal_strategy': 'FEFO'},
        {'removal_strategy': 'FIFO'},
        id='removal-strategy',
    ),
    pytest.param({'sku': 'CARD-FIRST'}, {'sku': 'CARD-SECOND'}, id='sku'),
    pytest.param({'shelf_life_days': 3}, {'shelf_life_days': 9}, id='shelf-life'),
    # A code typed for a record whose card has none goes to the card.
    pytest.param({'barcode': '5901234123457'}, {'barcode': None}, id='code'),
]


@pytest.mark.parametrize(('saved_first', 'saved_second'), CARD_EDITS)
def test_an_edit_of_the_product_card_alone_moves_the_records_version(
    client, auth_headers, test_storage_location, test_user, saved_first, saved_second
):
    record = _create(client, auth_headers, test_storage_location.id)
    copy = f'"{record["version"]}"'

    first = _edit(client, auth_headers, record['id'], copy, **saved_first)
    second = _edit(client, auth_headers, record['id'], copy, **saved_second)

    assert first.status_code == status.HTTP_200_OK, first.text
    assert first.json()['version'] == record['version'] + 1
    assert first.headers['ETag'] == f'"{record["version"] + 1}"'
    assert second.status_code == status.HTTP_409_CONFLICT, second.text
    detail = second.json()['detail']
    assert detail['code'] == 'EDIT_CONFLICT'
    assert detail['current_version'] == record['version'] + 1
    assert detail['changed_by'] == str(test_user.id)
    assert detail['updated_at'] == first.json()['updated_at']
    now = client.get(f'/api/v1/items/{record["id"]}', headers=auth_headers).json()
    assert now['template'] == first.json()['template']


@pytest.mark.parametrize(
    'own_field', [{'name': 'Renamed'}, {'quantity': 4}], ids=['name', 'quantity']
)
def test_an_edit_of_the_record_and_its_card_moves_the_version_once(
    client, auth_headers, test_storage_location, own_field
):
    record = _create(client, auth_headers, test_storage_location.id)

    response = _edit(client, auth_headers, record['id'], min_quantity=3, **own_field)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()['version'] == record['version'] + 1


def test_an_edit_repeating_what_the_card_says_leaves_the_version(
    client, auth_headers, test_storage_location
):
    """A form posts its whole state, so sending the card's value moves nothing."""
    record = _create(client, auth_headers, test_storage_location.id)
    saved = _edit(client, auth_headers, record['id'], min_quantity=3).json()

    repeated = _edit(client, auth_headers, record['id'], min_quantity=3)

    assert repeated.status_code == status.HTTP_200_OK, repeated.text
    assert repeated.json()['version'] == saved['version']


def test_a_batch_edit_of_the_card_refuses_a_copy_read_before_it(
    client, auth_headers, test_storage_location
):
    record = _create(client, auth_headers, test_storage_location.id)
    copy = f'"{record["version"]}"'

    batch = client.patch(
        '/api/v1/items/bulk',
        headers=auth_headers,
        json={'item_ids': [record['id']], 'update_data': {'min_quantity': 4}},
    )
    stale = _edit(client, auth_headers, record['id'], copy, min_quantity=8)

    assert batch.status_code == status.HTTP_200_OK, batch.text
    assert stale.status_code == status.HTTP_409_CONFLICT, stale.text
    now = client.get(f'/api/v1/items/{record["id"]}', headers=auth_headers).json()
    assert now['min_quantity'] == 4


def _two_records_of_one_product(client, auth_headers, storage_id) -> tuple[dict, dict]:
    first = _create(client, auth_headers, storage_id)
    response = client.post(
        '/api/v1/items',
        headers=auth_headers,
        json={
            'name': first['name'],
            'quantity': 1,
            'location_id': str(storage_id),
            'template_id': first['template_id'],
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    assert response.json()['template_id'] == first['template_id']
    return _read(client, auth_headers, first['id']), response.json()


def _read(client, auth_headers, item_id) -> dict:
    response = client.get(f'/api/v1/items/{item_id}', headers=auth_headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    return response.json()


def _batch(client, auth_headers, records, **fields):
    return client.patch(
        '/api/v1/items/bulk',
        headers=auth_headers,
        json={'item_ids': [r['id'] for r in records], 'update_data': fields},
    )


@pytest.mark.parametrize(('saved_first', 'saved_second'), CARD_EDITS)
def test_a_card_edited_through_one_record_refuses_an_old_copy_of_another(
    client, auth_headers, test_storage_location, saved_first, saved_second
):
    edited, other = _two_records_of_one_product(
        client, auth_headers, test_storage_location.id
    )

    first = _edit(
        client, auth_headers, edited['id'], f'"{edited["version"]}"', **saved_first
    )
    second = _edit(
        client, auth_headers, other['id'], f'"{other["version"]}"', **saved_second
    )

    assert first.status_code == status.HTTP_200_OK, first.text
    assert first.json()['version'] == edited['version'] + 1
    assert second.status_code == status.HTTP_409_CONFLICT, second.text
    detail = second.json()['detail']
    assert detail['code'] == 'EDIT_CONFLICT'
    assert detail['current_version'] == other['version'] + 1
    now = _read(client, auth_headers, other['id'])
    assert now['template'] == first.json()['template']
    # Nothing of the other record itself was edited: it was not last touched now.
    assert now['updated_at'] == other['updated_at']


def test_a_batch_edit_of_the_card_refuses_an_old_copy_of_a_record_outside_it(
    client, auth_headers, test_storage_location
):
    selected, other = _two_records_of_one_product(
        client, auth_headers, test_storage_location.id
    )

    batch = _batch(client, auth_headers, [selected], min_quantity=4)
    stale = _edit(
        client, auth_headers, other['id'], f'"{other["version"]}"', min_quantity=8
    )

    assert batch.status_code == status.HTTP_200_OK, batch.text
    assert stale.status_code == status.HTTP_409_CONFLICT, stale.text
    assert _read(client, auth_headers, other['id'])['min_quantity'] == 4


@pytest.mark.parametrize(
    'own_field', [{}, {'brand': 'Northwind'}], ids=['card-only', 'card-and-records']
)
def test_a_batch_edit_of_two_records_of_one_product_lands_on_both(
    client, auth_headers, test_storage_location, own_field
):
    """The version one record's turn moved is the one the other is written over."""
    records = _two_records_of_one_product(
        client, auth_headers, test_storage_location.id
    )

    batch = _batch(client, auth_headers, records, min_quantity=4, **own_field)

    assert batch.status_code == status.HTTP_200_OK, batch.text
    for record in records:
        now = _read(client, auth_headers, record['id'])
        assert now['version'] > record['version']
        assert now['min_quantity'] == 4
        assert now['brand'] == own_field.get('brand', record['brand'])


@pytest.mark.parametrize(
    'change',
    [{'name': 'Renamed'}, {'min_quantity': 3}],
    ids=['own-field', 'card-value-repeated'],
)
def test_an_edit_that_leaves_the_card_alone_leaves_the_other_records_version(
    client, auth_headers, test_storage_location, change
):
    edited, other = _two_records_of_one_product(
        client, auth_headers, test_storage_location.id
    )
    _edit(client, auth_headers, edited['id'], min_quantity=3)
    before = _read(client, auth_headers, other['id'])

    response = _edit(client, auth_headers, edited['id'], **change)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert _read(client, auth_headers, other['id'])['version'] == before['version']


def test_a_card_edit_leaves_the_version_of_another_products_record(
    client, auth_headers, test_storage_location
):
    edited = _create(client, auth_headers, test_storage_location.id)
    unrelated = _create(client, auth_headers, test_storage_location.id)

    response = _edit(client, auth_headers, edited['id'], min_quantity=3)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert (
        _read(client, auth_headers, unrelated['id'])['version'] == unrelated['version']
    )


#: What a new record of the same product writes to its card, and what an edit
#: opened before that write would put back over it.
CARD_WRITES_BY_A_NEW_RECORD = [
    pytest.param({'min_quantity': 7}, {'min_quantity': 2}, id='threshold'),
    pytest.param({'weight_value': 5}, {'weight_value': 2}, id='unit-weight'),
    pytest.param(
        {'removal_strategy': 'FEFO'},
        {'removal_strategy': 'FIFO'},
        id='removal-strategy',
    ),
    pytest.param({'sku': 'CARD-SAVED'}, {'sku': 'CARD-STALE'}, id='sku'),
    pytest.param({'shelf_life_days': 9}, {'shelf_life_days': 3}, id='shelf-life'),
]


@pytest.mark.parametrize(
    ('written_on_create', 'stale_write'), CARD_WRITES_BY_A_NEW_RECORD
)
def test_a_card_rewritten_by_a_new_record_refuses_an_old_copy(
    client,
    auth_headers,
    test_storage_location,
    written_on_create,
    stale_write,
):
    existing = _create(client, auth_headers, test_storage_location.id)
    copy = f'"{existing["version"]}"'

    created = client.post(
        '/api/v1/items',
        headers=auth_headers,
        json={
            'name': existing['name'],
            'quantity': 1,
            'location_id': str(test_storage_location.id),
            'template_id': existing['template_id'],
            **written_on_create,
        },
    )
    stale = _edit(client, auth_headers, existing['id'], copy, **stale_write)

    assert created.status_code == status.HTTP_201_CREATED, created.text
    assert stale.status_code == status.HTTP_409_CONFLICT, stale.text
    now = _read(client, auth_headers, existing['id'])
    newborn = _read(client, auth_headers, created.json()['id'])
    assert now['version'] == existing['version'] + 1
    # The card stays what the new record wrote; nothing of the old copy came
    # back over it. The new record itself was born on that card, so its own
    # version is the first one.
    assert now['template'] == newborn['template']
    assert now['min_quantity'] == newborn['min_quantity']
    assert newborn['version'] == 1
    # The record itself was not edited: it was not last touched now.
    assert now['updated_at'] == existing['updated_at']


def test_a_card_matched_by_name_is_stamped_too(
    client, auth_headers, test_storage_location
):
    """A create that names no card still joins, and rewrites, the one it matches."""
    existing = _create(client, auth_headers, test_storage_location.id)
    copy = f'"{existing["version"]}"'

    created = client.post(
        '/api/v1/items',
        headers=auth_headers,
        json={
            'name': existing['name'],
            'quantity': 1,
            'location_id': str(test_storage_location.id),
            'min_quantity': 7,
        },
    )
    stale = _edit(client, auth_headers, existing['id'], copy, min_quantity=2)

    assert created.status_code == status.HTTP_201_CREATED, created.text
    assert stale.status_code == status.HTTP_409_CONFLICT, stale.text
    now = _read(client, auth_headers, existing['id'])
    assert now['version'] == existing['version'] + 1
    assert now['min_quantity'] == 7


def test_a_code_given_by_a_new_record_refuses_an_old_copy(
    client, auth_headers, test_storage_location
):
    existing = _create(client, auth_headers, test_storage_location.id)
    copy = f'"{existing["version"]}"'
    assert _read(client, auth_headers, existing['id'])['template']['barcode'] is None

    created = client.post(
        '/api/v1/items',
        headers=auth_headers,
        json={
            'name': existing['name'],
            'quantity': 1,
            'location_id': str(test_storage_location.id),
            'barcode': '5901234123457',
        },
    )
    stale = _edit(client, auth_headers, existing['id'], copy, barcode=None)

    assert created.status_code == status.HTTP_201_CREATED, created.text
    assert stale.status_code == status.HTTP_409_CONFLICT, stale.text
    now = _read(client, auth_headers, existing['id'])
    assert now['version'] == existing['version'] + 1
    assert now['template']['barcode'] == '5901234123457'


def test_a_new_record_that_repeats_the_card_leaves_the_other_records_version(
    client, auth_headers, test_storage_location
):
    """A create posts the card it was shown, so sending it back moves nothing."""
    existing = _create(client, auth_headers, test_storage_location.id)
    edited = _edit(
        client,
        auth_headers,
        existing['id'],
        min_quantity=3,
        weight_value=2,
        removal_strategy='FEFO',
        shelf_life_days=9,
    )
    before = _read(client, auth_headers, existing['id'])

    created = client.post(
        '/api/v1/items',
        headers=auth_headers,
        json={
            'name': existing['name'],
            'quantity': 1,
            'location_id': str(test_storage_location.id),
            'template_id': existing['template_id'],
            'min_quantity': before['min_quantity'],
            'weight_value': before['template']['weight_value'],
            'weight_uom_id': before['template']['weight_uom_id'],
            'removal_strategy': before['template']['removal_strategy'],
            'sku': before['template']['sku'],
            'shelf_life_days': before['template']['shelf_life_days'],
        },
    )

    assert edited.status_code == status.HTTP_200_OK, edited.text
    assert created.status_code == status.HTTP_201_CREATED, created.text
    assert _read(client, auth_headers, existing['id'])['version'] == before['version']


def test_a_new_record_of_another_product_leaves_the_version(
    client, auth_headers, test_storage_location
):
    existing = _create(client, auth_headers, test_storage_location.id)

    _create(client, auth_headers, test_storage_location.id)

    assert _read(client, auth_headers, existing['id'])['version'] == existing['version']


def _somebody_else_writes(db, item: Item):
    """A write the session's own copy of *item* does not see, as another's would be."""
    return db.execute(
        update(Item.__table__)
        .where(Item.__table__.c.id == item.id)
        .values(version=Item.__table__.c.version + 1)
    )


def test_a_write_over_a_row_moved_since_it_was_read_updates_nothing(
    db_session: Session, test_item: Item
):
    """The version read is the UPDATE's condition: a moved row is not overwritten."""
    _somebody_else_writes(db_session, test_item)
    test_item.name = 'Written over the newer row'

    with pytest.raises(StaleDataError):
        db_session.flush()


async def test_a_door_that_waited_for_the_stock_lock_reads_the_version_again(
    real_async_db_session: AsyncSession, async_test_item: Item
):
    """A stock write reads the record again under its lock, the version included.

    Without it the write would carry the version read before the lock and be
    refused for having waited behind the writer it waited for.
    """
    from app.services.items._stock_quant import lock_record_stock_async

    db = real_async_db_session
    await _somebody_else_writes(db, async_test_item)

    await lock_record_stock_async(db, async_test_item)
    async_test_item.name = 'Written after the lock'
    await db.flush()

    assert async_test_item.version == 3
