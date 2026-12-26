"""An import says which stock it will overwrite, and the logs say it did.

A record of 10, 4 sold, then an old sheet imported over it: the stock goes back
to 10. The check before the import names that change, and the history, the
movement and the audit log name the import and its file afterwards.
"""

import json
from contextlib import asynccontextmanager
from decimal import Decimal
from uuid import UUID

import pandas as pd
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import API_KEY_PERMISSIONS, UserContextDTO
from app.core.testing import auth_headers_for
from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.api_keys.api_key_service import create_api_key_async
from app.services.items import _import as importer
from app.services.items import _import_job as import_jobs
from app.services.uom_service import get_uom_by_symbol_async
from tests.integration._shelf import reserve_for_an_order

_PLACE = 'Kitchen Freezer'
_MAPPING = {'name': 'Name', 'quantity': 'Quantity', 'location': 'Location'}
_WITH_UNIT = {**_MAPPING, 'unit': 'Unit'}


def _sheet(*rows: dict) -> bytes:
    return (
        pd.DataFrame([{'Location': _PLACE, **row} for row in rows])
        .to_csv(index=False)
        .encode()
    )


async def _post(
    client: AsyncClient,
    path: str,
    headers: dict[str, str],
    content: bytes,
    filename: str,
    mapping: dict[str, str] = _MAPPING,
) -> dict:
    response = await client.post(
        path,
        headers=headers,
        files={'file': (filename, content, 'text/csv')},
        # The sheets name a place that exists, and an API key may found none.
        data={
            'mapping_json': json.dumps(mapping),
            'create_missing_locations': 'false',
            'create_missing_categories': 'false',
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


async def _import(client, headers, content, filename, mapping=_MAPPING) -> dict:
    return await _post(
        client, '/api/v1/items/import', headers, content, filename, mapping
    )


async def _check(client, headers, content, filename, mapping=_MAPPING) -> dict:
    return await _post(
        client, '/api/v1/items/import/check', headers, content, filename, mapping
    )


async def _records(db: AsyncSession, org_id: UUID) -> dict[UUID, tuple[str, Decimal]]:
    rows = await db.execute(
        select(Item.id, Item.name, Item.quantity).where(Item.organization_id == org_id)
    )
    return {item_id: (name, quantity) for item_id, name, quantity in rows.all()}


def _changed(before: dict, after: dict) -> list[tuple[str, Decimal, Decimal]]:
    """The records that were here already and now hold another number."""
    return sorted(
        (name, quantity, after[item_id][1])
        for item_id, (name, quantity) in before.items()
        if after[item_id][1] != quantity
    )


def _warned(check: dict) -> list[tuple[str, Decimal, Decimal]]:
    return sorted(
        (change['name'], Decimal(change['before']), Decimal(change['after']))
        for change in check['changes']
    )


@pytest.mark.integration
@pytest.mark.asyncio
class TestAnImportOverASale:
    @pytest.mark.parametrize('door', ['person', 'api_key'])
    async def test_the_overwrite_is_warned_about_and_named_in_every_log(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_storage_location,
        door: str,
    ):
        db = real_async_db_session
        client = real_async_client
        person = auth_headers_for(async_test_user)
        headers, key_name = person, None
        await db.commit()
        if door == 'api_key':
            key_name = 'stock script'
            _, raw = await create_api_key_async(
                db,
                organization_id=async_test_user.organization_id,
                user_id=async_test_user.id,
                name=key_name,
                permissions=[p.value for p in API_KEY_PERMISSIONS],
            )
            await db.commit()
            headers = {'X-API-Key': raw}
        sheet = _sheet({'Name': 'Blue mug', 'Quantity': 10})
        await _import(client, person, sheet, 'friday.csv')
        [mug_id] = await _records(db, async_test_user.organization_id)
        sold = await client.patch(
            f'/api/v1/items/{mug_id}/consume',
            headers=person,
            json={'quantity': 4, 'reason': 'USED'},
        )
        assert sold.status_code == 200, sold.text

        check = await _check(client, headers, sheet, 'monday.csv')

        assert (check['changed_products'], check['changed_records']) == (1, 1)
        [change] = check['changes']
        assert (change['name'], change['location']) == ('Blue mug', _PLACE)
        assert Decimal(change['before']) == 6
        assert Decimal(change['after']) == 10
        assert (await _records(db, async_test_user.organization_id))[mug_id][1] == 6

        result = await _import(client, headers, sheet, 'monday.csv')

        assert result['updated'] == 1, result
        history = await client.get(f'/api/v1/items/{mug_id}/history', headers=person)
        [row] = [
            entry
            for entry in history.json()['items']
            if entry['changes'].get('import_file') == 'monday.csv'
        ]
        assert row['changes'].get('api_key_name') == key_name

        product_id = (await db.get(Item, mug_id)).template_id
        moves = '/api/v1/stock-moves'
        register = await client.get(
            moves, headers=person, params={'product_template_id': str(product_id)}
        )
        overwritten = [
            move for move in register.json()['items'] if move['reason'] == 'correction'
        ]
        [move] = overwritten
        assert move['reference_type'] == 'import'
        assert Decimal(move['quantity']) == 4
        assert move['api_key_name'] == key_name
        # A number put right is not goods received.
        received = await client.get(
            moves,
            headers=person,
            params={'product_template_id': str(product_id), 'direction': 'in'},
        )
        assert [m['reason'] for m in received.json()['items']] == [None]

        log = await client.get(
            '/api/v1/audit-log', headers=person, params={'target_type': 'import'}
        )
        entries = {e['snapshot']['name']: e for e in log.json()['items']}
        assert len(log.json()['items']) == 2
        entry = entries['monday.csv']
        assert entry['action'] == 'IMPORT'
        assert entry['user_id'] == str(async_test_user.id)
        assert entry['snapshot'] == {
            'name': 'monday.csv',
            'mode': 'OVERWRITE',
            'created': 0,
            'updated': 1,
            'skipped': 0,
            'failed': 0,
        }
        actor = (entry['meta_data'] or {}).get('actor') or {}
        assert actor.get('key_name') == key_name
        record_log = await client.get(
            '/api/v1/audit-log', headers=person, params={'target_id': str(mug_id)}
        )
        assert {'file': 'monday.csv'} in [
            (e['meta_data'] or {}).get('import') for e in record_log.json()['items']
        ]


@pytest.mark.integration
@pytest.mark.asyncio
class TestTheWarningNamesWhatTheImportThenDoes:
    async def test_for_a_sheet_that_names_another_unit(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_storage_location,
    ):
        db = real_async_db_session
        client = real_async_client
        headers = auth_headers_for(async_test_user)
        org_id = async_test_user.organization_id
        await db.commit()
        await _import(
            client,
            headers,
            _sheet(
                {'Name': 'Butter', 'Quantity': 4, 'Unit': 'pcs'},
                {'Name': 'Flour', 'Quantity': 3, 'Unit': 'kg'},
            ),
            'first.csv',
            _WITH_UNIT,
        )
        butter = await db.scalar(select(Item).where(Item.name == 'Butter'))
        card = await db.get(ProductTemplate, butter.template_id)
        gram = await get_uom_by_symbol_async(db, 'g', org_id)
        card.weight_value, card.weight_uom_id = Decimal('500'), gram.id
        await db.commit()
        # A kilogram of 500 g packets is two of them; 'pcs' is no unit for
        # stock kept in kilograms, so that row is refused.
        sheet = _sheet(
            {'Name': 'Butter', 'Quantity': 1, 'Unit': 'kg'},
            {'Name': 'Flour', 'Quantity': 5, 'Unit': 'pcs'},
        )

        check = await _check(client, headers, sheet, 'second.csv', _WITH_UNIT)
        before = await _records(db, org_id)
        result = await _import(client, headers, sheet, 'second.csv', _WITH_UNIT)

        assert (result['updated'], result['failed']) == (1, 1), result
        done = _changed(before, await _records(db, org_id))
        assert done == [('Butter', Decimal('4'), Decimal('2'))]
        assert _warned(check) == done

    async def test_for_two_rows_that_name_one_record(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_storage_location,
    ):
        db = real_async_db_session
        client = real_async_client
        headers = auth_headers_for(async_test_user)
        org_id = async_test_user.organization_id
        await db.commit()
        await _import(
            client, headers, _sheet({'Name': 'Rice', 'Quantity': 10}), 'first.csv'
        )
        sheet = _sheet({'Name': 'Rice', 'Quantity': 7}, {'Name': 'Rice', 'Quantity': 3})

        check = await _check(client, headers, sheet, 'second.csv')
        before = await _records(db, org_id)
        result = await _import(client, headers, sheet, 'second.csv')

        assert (result['updated'], result['imported']) == (1, 1), result
        done = _changed(before, await _records(db, org_id))
        assert done == [('Rice', Decimal('10'), Decimal('7'))]
        assert _warned(check) == done

    async def test_for_a_row_that_an_orders_hold_refuses(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_storage_location,
    ):
        db = real_async_db_session
        client = real_async_client
        headers = auth_headers_for(async_test_user)
        org_id = async_test_user.organization_id
        await db.commit()
        rows = ({'Name': 'Rice', 'Quantity': 10}, {'Name': 'Salt', 'Quantity': 10})
        await _import(client, headers, _sheet(*rows), 'first.csv')
        rice = await db.scalar(
            select(ProductTemplate)
            .join(Item, Item.template_id == ProductTemplate.id)
            .where(Item.organization_id == org_id, Item.name == 'Rice')
        )
        await reserve_for_an_order(db, rice, async_test_storage_location.id, 8)
        await db.commit()
        sheet = _sheet({'Name': 'Rice', 'Quantity': 5}, {'Name': 'Salt', 'Quantity': 5})

        check = await _check(client, headers, sheet, 'second.csv')
        before = await _records(db, org_id)
        result = await _import(client, headers, sheet, 'second.csv')

        assert (result['updated'], result['failed']) == (1, 1), result
        done = _changed(before, await _records(db, org_id))
        assert done == [('Salt', Decimal('10'), Decimal('5'))]
        assert _warned(check) == done

    async def test_a_sheet_that_changes_no_number_warns_of_nothing(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_storage_location,
    ):
        client = real_async_client
        headers = auth_headers_for(async_test_user)
        await real_async_db_session.commit()
        sheet = _sheet({'Name': 'Rice', 'Quantity': 10})
        await _import(client, headers, sheet, 'first.csv')

        check = await _check(client, headers, sheet, 'first.csv')

        assert (check['changed_records'], check['changes']) == (0, [])


@pytest.mark.integration
@pytest.mark.asyncio
async def test_a_job_that_stops_part_way_logs_the_rows_it_kept(
    real_async_db_session: AsyncSession,
    async_test_user: User,
    async_test_storage_location,
    monkeypatch: pytest.MonkeyPatch,
):
    db = real_async_db_session
    org_id = async_test_user.organization_id
    user = UserContextDTO(id=async_test_user.id, organization_id=org_id, role='admin')
    job = await import_jobs.start_job_async(db, user, 'long.csv', 5)
    await db.commit()
    read_row = importer._process_import_row

    async def _stop_at_the_fourth_row(ctx, row, index):
        if index == 3:
            raise RuntimeError('the worker ran out of something')
        return await read_row(ctx, row, index)

    monkeypatch.setattr(importer, '_BATCH_ROWS', 2)
    monkeypatch.setattr(importer, '_process_import_row', _stop_at_the_fourth_row)

    @asynccontextmanager
    async def _this_session():
        yield db

    await import_jobs.run_job_async(
        job.id,
        _this_session,
        file_content=_sheet(*({'Name': f'Row {n}', 'Quantity': n} for n in range(5))),
        filename='long.csv',
        mapping=_MAPPING,
        user=user,
        create_missing_locations=False,
        create_missing_categories=False,
        on_label_match='add',
    )

    await db.refresh(job)
    assert job.status == 'failed'
    assert len(await _records(db, org_id)) == 2
    entry = await db.scalar(
        select(AuditLog).where(
            AuditLog.organization_id == org_id, AuditLog.target_type == 'import'
        )
    )
    assert entry.snapshot['created'] == 2
