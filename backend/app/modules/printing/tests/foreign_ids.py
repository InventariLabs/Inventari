"""Printing's cases: every id its request bodies carry, of another organization."""

from __future__ import annotations

from typing import Any

from app.modules.printing.services.print_queue_service import PROTOCOL_VERSION
from tests.integration._foreign_ids import Case, Org, R, record

_API = '/api/v1/printing'
_AGENT = f'{_API}/agent'


@record('print_agent')
async def _print_agent(org: Org) -> Any:
    made = await org.post(
        f'{_AGENT}/register',
        {
            'name': 'Desk printer',
            'printer_type': 'thermal',
            'protocol_version': PROTOCOL_VERSION,
        },
    )
    return made['id']


@record('pool_label')
async def _pool_label(org: Org) -> Any:
    made = await org.post('/api/v1/labels/pool/generate', {'count': 1})
    return made[0]['id']


@record('claimed_job')
async def _claimed_job(org: Org) -> Any:
    """A job an agent holds and has not reported yet."""
    agent = await org.get('print_agent')
    job = await org.post(
        f'{_API}/jobs',
        {'agent_id': agent, 'location_ids': [await org.get('location')]},
    )
    await org.post(f'{_AGENT}/{agent}/claim')
    return job['id']


CASES = [
    *(
        Case(f'POST {_API}/jobs', {'agent_id': R('print_agent'), **target})
        for target in (
            {'label_ids': [R('pool_label')]},
            {'location_ids': [R('location')]},
            {'item_ids': [R('item')]},
            {'lot_ids': [R('lot')]},
        )
    ),
    Case(f'POST {_API}/location-labels/png', {'location_ids': [R('location')]}),
    Case(f'POST {_API}/lot-labels/png', {'lot_ids': [R('lot')]}),
    Case(f'POST {_API}/product-labels/png', {'item_ids': [R('item')]}),
    Case(
        f'POST {_AGENT}/jobs/{{job_id}}/report',
        {'agent_id': R('print_agent'), 'attempt': 1, 'printed': True},
        at={'job_id': 'claimed_job'},
    ),
]
