"""The API keys' cases: every id their request bodies carry, of another organization."""

from __future__ import annotations

from typing import Any

from tests.integration._foreign_ids import Case, Org, R, record

_API = '/api/v1/api-keys/assistants'


@record('assistant')
async def _assistant(org: Org) -> Any:
    made = await org.post(_API, {'name': 'Helper', 'role_id': await org.get('role')})
    return made['assistant']['id']


@record('assistant_key')
async def _assistant_key(org: Org) -> Any:
    made = await org.post(f'{_API}/{await org.get("assistant")}/keys', {})
    return made['id']


CASES = [
    Case(f'POST {_API}', {'name': 'Second helper', 'role_id': R('role')}),
    Case(
        f'POST {_API}/{{assistant_id}}/keys',
        {'replaces': R('assistant_key')},
        at={'assistant_id': 'assistant'},
    ),
]
