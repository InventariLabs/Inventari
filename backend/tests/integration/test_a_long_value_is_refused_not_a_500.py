"""A text longer than its column is refused in words, never answered with a 500.

A schema that states the limit names the field. A field whose schema states
none is answered by the handler for the database's own refusal.
"""

from __future__ import annotations

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.exc import DBAPIError

pytestmark = pytest.mark.integration


def _workflow(name: str) -> dict:
    return {
        'target_type': 'purchase_order',
        'name': name,
        'stages': [{'order': 1, 'label': 'Manager'}],
        'requester_scope': {'everyone': True},
    }


@pytest.mark.parametrize(
    ('path', 'payload', 'field', 'limit'),
    [
        ('/api/v1/approvals/workflows', _workflow('x' * 201), 'name', 200),
        ('/api/v1/shopping-lists', {'name': 'x' * 256}, 'name', 255),
        (
            '/api/v1/locations/hierarchy',
            {'steps': [{'name': 'x' * 101}]},
            'name',
            100,
        ),
        ('/api/v1/locations', {'name': 'x' * 101}, 'name', 100),
    ],
)
def test_a_long_name_is_refused_on_its_field(
    client: TestClient,
    auth_headers: dict[str, str],
    path: str,
    payload: dict,
    field: str,
    limit: int,
) -> None:
    response = client.post(path, headers=auth_headers, json=payload)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, response.text
    [error] = response.json()['detail']
    assert error['loc'][-1] == field
    assert str(limit) in error['msg']


async def test_a_column_no_schema_limits_still_answers_in_words() -> None:
    from starlette.requests import Request

    from app.main import unstorable_value_handler

    class _TruncationError(Exception):
        sqlstate = '22001'

    error = DBAPIError('INSERT', {}, _TruncationError())
    request = Request({'type': 'http', 'method': 'POST', 'path': '/', 'headers': []})

    response = await unstorable_value_handler(request, error)

    assert response.status_code == status.HTTP_400_BAD_REQUEST
    assert b'TEXT_TOO_LONG_TO_STORE' in response.body
