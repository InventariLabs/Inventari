"""Equipment's cases: every id its request bodies carry, of another organization."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import select

from app.modules.equipment.models import AuditResponse
from tests.integration._foreign_ids import Case, Org, R, Text, record

_API = '/api/v1/equipment'


async def _asset_named(org: Org, serial: str) -> Any:
    made = await org.post(
        f'{_API}/items/bulk',
        {
            'name': 'Laptop',
            'location_id': await org.get('location'),
            'entries': [{'serial_number': serial}],
        },
    )
    return made['items'][0]


async def _checked_out(org: Org, item_id: str) -> Any:
    made = await org.post(
        f'{_API}/assignments',
        {
            'item_id': item_id,
            'assigned_to_name': 'Holder',
            'assigned_to_email': 'holder@example.com',
        },
    )
    return made['id']


@record('asset_location')
async def _asset_location(org: Org) -> Any:
    await org.get('asset')
    return await org.get('location')


@record('asset_category')
async def _asset_category(org: Org) -> Any:
    made = await org.post(
        '/api/v1/categories', {'name': 'Tools', 'context_tag': 'equipment'}
    )
    await org.post(
        f'{_API}/items/bulk',
        {
            'name': 'Saw',
            'location_id': await org.get('location'),
            'category_id': made['id'],
            'entries': [{'serial_number': 'SN-7'}],
        },
    )
    return made['id']


@record('asset')
async def _asset(org: Org) -> Any:
    return await _asset_named(org, 'SN-1')


@record('assigned_asset')
async def _assigned_asset(org: Org) -> Any:
    item_id = await _asset_named(org, 'SN-2')
    await _checked_out(org, item_id)
    return item_id


@record('approvable_asset')
async def _approvable_asset(org: Org) -> Any:
    await org.get('checkout_workflow')
    return await _asset_named(org, 'SN-5')


@record('second_approvable_asset')
async def _second_approvable_asset(org: Org) -> Any:
    await org.get('checkout_workflow')
    return await _asset_named(org, 'SN-6')


@record('assignment')
async def _assignment(org: Org) -> Any:
    return await _checked_out(org, await _asset_named(org, 'SN-3'))


@record('maintenance_log')
async def _maintenance_log(org: Org) -> Any:
    made = await org.post(
        f'{_API}/maintenance',
        {
            'item_id': await org.get('asset'),
            'maintenance_type': 'REPAIR',
            'title': 'New battery',
            'performed_at': date.today().isoformat(),
        },
    )
    return made['id']


@record('planned_asset')
async def _planned_asset(org: Org) -> Any:
    return await _asset_named(org, 'SN-4')


@record('inspection_plan')
async def _inspection_plan(org: Org) -> Any:
    made = await org.post(
        f'{_API}/inspections/plans',
        {**_PLAN, 'item_id': await org.get('planned_asset')},
    )
    return made['id']


@record('equipment_model')
async def _equipment_model(org: Org) -> Any:
    return (await org.post(f'{_API}/models', {'name': 'ThinkPad'}))['id']


@record('attestation')
async def _attestation(org: Org) -> Any:
    """The link a holder answers about the assets they are recorded as having."""
    await org.get('assignment')
    campaign = await org.post(
        f'{_API}/campaigns',
        {
            'name': 'Yearly check',
            'deadline': (datetime.now(UTC) + timedelta(days=30)).isoformat(),
        },
    )
    await org.post(f'{_API}/campaigns/{campaign["id"]}/launch')
    async with org.db() as db:
        response = (
            await db.scalars(
                select(AuditResponse).where(AuditResponse.campaign_id == campaign['id'])
            )
        ).one()
        return response.token


_PLAN = {
    'name': 'Electrical safety',
    'interval_months': 12,
    'first_due_date': date.today().isoformat(),
}

_PASSED_OVER = 'a bulk action passes over an asset it does not find'
_NOTHING_MATCHES = 'a filter naming a place or category nobody has matches nothing'


def _import_form(**ids: Any) -> Case:
    return Case(
        f'POST {_API}/import/execute',
        {
            'mapping_json': json.dumps({'name': 'name', 'serial_number': 'serial'}),
            **ids,
        },
        files={'file': ('assets.csv', b'name,serial\nDrill,SN-9\n', 'text/csv')},
        quiet='an import answers with the reason each row was refused',
        journals=('audit_log',),
    )


CASES = [
    Case(
        f'PATCH {_API}/assets/bulk',
        {
            'item_ids': [R('asset')],
            'action': 'change_status',
            'data': {'status': 'IN_REPAIR'},
        },
        quiet=_PASSED_OVER,
    ),
    Case(
        f'PATCH {_API}/assets/bulk',
        {
            'item_ids': [R('asset')],
            'action': 'change_location',
            'data': {'location_id': R('location2')},
        },
        quiet=_PASSED_OVER,
    ),
    Case(
        f'PATCH {_API}/assets/bulk',
        {
            'item_ids': [R('asset')],
            'action': 'assign_to',
            'data': {'partner_id': R('partner')},
        },
        quiet=_PASSED_OVER,
    ),
    *(
        Case(
            f'POST {_API}/assets/matching/{action}',
            {name: R(kind)},
            quiet=_NOTHING_MATCHES,
        )
        for action in ('archive', 'retire')
        for name, kind in (
            ('category_id', 'asset_category'),
            ('location_id', 'asset_location'),
        )
    ),
    Case(
        f'POST {_API}/assignments',
        {
            'item_id': R('asset'),
            'assignee_partner_id': R('partner'),
        },
    ),
    Case(
        f'POST {_API}/assignments',
        {'item_id': R('asset'), 'checkout_location_id': R('location2')},
    ),
    Case(
        f'POST {_API}/assignments/{{assignment_id}}/checkin',
        {'return_location_id': R('location2')},
        at={'assignment_id': 'assignment'},
    ),
    Case(
        f'POST {_API}/campaigns',
        {
            'name': 'Spring check',
            'scope_type': 'STORAGE',
            'scope_filter_id': R('location'),
            'deadline': (datetime.now(UTC) + timedelta(days=30)).isoformat(),
        },
    ),
    Case(
        f'POST {_API}/campaigns',
        {
            'name': 'Spring check',
            'scope_type': 'CATEGORY',
            'scope_filter_id': R('category'),
            'deadline': (datetime.now(UTC) + timedelta(days=30)).isoformat(),
        },
    ),
    _import_form(default_location_id=R('location'), default_category_id=R('category')),
    Case(f'POST {_API}/inspections/plans', {**_PLAN, 'item_id': R('asset')}),
    Case(f'POST {_API}/inspections/plans', {**_PLAN, 'category_id': R('category')}),
    Case(
        f'PUT {_API}/inspections/plans/{{plan_id}}',
        {**_PLAN, 'item_id': R('asset')},
        at={'plan_id': 'inspection_plan'},
    ),
    Case(
        f'PUT {_API}/inspections/plans/{{plan_id}}',
        {**_PLAN, 'category_id': R('category')},
        at={'plan_id': 'inspection_plan'},
    ),
    Case(
        f'POST {_API}/items/bulk',
        {
            'name': 'Monitor',
            'location_id': R('location'),
            'category_id': R('category'),
            'entries': [{'serial_number': 'SN-10'}],
        },
        quiet='a bulk create answers with the reason each serial was refused',
    ),
    Case(
        f'POST {_API}/items/bulk-archive',
        {'item_ids': [R('asset')]},
        bare=True,
        quiet=_PASSED_OVER,
    ),
    Case(
        f'POST {_API}/items/bulk-purge',
        {'item_ids': [R('asset')]},
        bare=True,
        quiet=_PASSED_OVER,
    ),
    Case(
        f'POST {_API}/items/bulk-retire',
        {'item_ids': [R('asset')]},
        bare=True,
        quiet=_PASSED_OVER,
    ),
    Case(
        f'POST {_API}/items/bulk-return',
        {'item_ids': [R('assigned_asset')], 'return_location_id': R('location2')},
        quiet=_PASSED_OVER,
    ),
    Case(
        f'POST {_API}/maintenance',
        {
            'item_id': R('asset'),
            'maintenance_type': 'REPAIR',
            'title': 'New screen',
            'performed_at': date.today().isoformat(),
            'service_partner_id': R('partner'),
        },
    ),
    Case(
        f'PUT {_API}/maintenance/{{log_id}}',
        {'service_partner_id': R('partner')},
        at={'log_id': 'maintenance_log'},
    ),
    Case(f'POST {_API}/models', {'name': 'Latitude', 'category_id': R('category')}),
    Case(
        f'PUT {_API}/models/{{model_id}}',
        {'category_id': R('category')},
        at={'model_id': 'equipment_model'},
    ),
    Case(
        'POST /public/equipment/attestation/{token}/dispute',
        {
            'dispute_type': 'MISSING',
            'reason': 'Not with me',
            'assignment_id': R('assignment'),
        },
        at={'token': 'attestation'},
    ),
    Case(
        f'POST {_API}/inspections/records',
        {
            'entries': [
                Text(
                    '{plan}:{asset}',
                    {'plan': R('inspection_plan'), 'asset': R('planned_asset')},
                )
            ],
            'result': 'PASSED',
            'performed_at': date.today().isoformat(),
            'record_key': str(uuid.uuid4()),
        },
        form=True,
        quiet='each entry is saved or refused on its own',
    ),
    # Last: the workflow its asset brings would hold the checkouts above.
    Case(
        f'POST {_API}/{{item_id}}/request-approval',
        {'assignee_partner_id': R('partner')},
        at={'item_id': 'approvable_asset'},
    ),
    Case(
        f'POST {_API}/{{item_id}}/request-approval',
        {'checkout_location_id': R('location2')},
        at={'item_id': 'second_approvable_asset'},
    ),
]

NO_CASE = {
    (f'POST {_API}/inspections/records', 'record_key'): (
        "the form's own key, made up by the sender and looked for only among the "
        "organization's records; it names none before it is sent"
    ),
}
