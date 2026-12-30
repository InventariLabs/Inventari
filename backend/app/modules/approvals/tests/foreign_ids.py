"""Approvals' cases: every id its request bodies carry, of another organization."""

from __future__ import annotations

from typing import Any

from tests.integration._foreign_ids import Case, Org, R, record

_API = '/api/v1/approvals'


async def _workflow(org: Org, target_type: str, holds: str) -> Any:
    made = await org.post(
        f'{_API}/workflows',
        {
            'target_type': target_type,
            'name': f'Sign-off of a {target_type}',
            'is_active': True,
            'expected_scope': {'holds': holds},
            'requester_scope': {'everyone': True},
            'stages': [
                {
                    'order': 1,
                    'label': 'Manager',
                    'approver_user_ids': [await org.get('approver')],
                }
            ],
        },
    )
    return made['id']


@record('order_workflow')
async def _order_workflow(org: Org) -> Any:
    return await _workflow(org, 'purchase_order', holds='nothing')


@record('checkout_workflow')
async def _checkout_workflow(org: Org) -> Any:
    return await _workflow(org, 'equipment_checkout', holds='all')


@record('order_to_approve')
async def _order_to_approve(org: Org) -> Any:
    await org.get('order_workflow')
    return await org.get('purchase_order')


_SCOPE = {
    'everyone': False,
    'user_ids': [R('member')],
    'role_ids': [R('role')],
}
_STAGES = [{'order': 1, 'label': 'Manager', 'approver_user_ids': [R('approver')]}]

CASES = [
    Case(
        f'POST {_API}/requests',
        {'target_type': 'purchase_order', 'target_id': R('order_to_approve')},
    ),
    Case(
        f'POST {_API}/workflows',
        {
            'target_type': 'document',
            'name': 'Documents',
            'requester_scope': _SCOPE,
            'stages': _STAGES,
        },
    ),
    Case(
        f'PATCH {_API}/workflows/{{workflow_id}}',
        {'requester_scope': _SCOPE, 'stages': _STAGES},
        at={'workflow_id': 'checkout_workflow'},
    ),
]
