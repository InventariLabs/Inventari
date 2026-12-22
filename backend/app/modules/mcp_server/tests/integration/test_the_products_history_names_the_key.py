"""What the product's own history says about a change an API key made.

The row's author is the key's owner, so the key's name travels on the history
row and on the movement, with the caller's words beside a correction.
"""

from __future__ import annotations

from io import BytesIO
from typing import Any
from uuid import UUID

import pandas as pd
from fastapi.testclient import TestClient

from app.core.testing import auth_headers_for, bearer
from app.models.item import Item
from app.models.storage_location import StorageLocation
from app.models.user import User

_WHY = 'Two bottles broke in the cold room'


def _history(client: TestClient, key: str, item_id: str) -> list[dict[str, Any]]:
    response = client.get(f'/api/v1/items/{item_id}/history', headers=bearer(key))
    assert response.status_code == 200, response.text
    return response.json()['items']


def _moves(client: TestClient, user: User, template_id: str) -> list[dict[str, Any]]:
    response = client.get(
        '/api/v1/stock-moves',
        params={'product_template_id': template_id},
        headers=auth_headers_for(user),
    )
    assert response.status_code == 200, response.text
    return response.json()['items']


def test_a_correction_names_the_key_and_the_reason(
    mcp_tool,
    client: TestClient,
    mcp_user: User,
    mcp_write_key: str,
    item: Item,
) -> None:
    mcp_tool(
        mcp_write_key,
        'correct_stock',
        {'item_id': str(item.id), 'quantity': 3, 'reason': _WHY},
    )

    (row,) = _history(client, mcp_write_key, str(item.id))
    assert row['changes']['api_key_name'] == 'MCP test key'
    assert row['changes']['reason_text'] == _WHY
    (move,) = _moves(client, mcp_user, str(item.template_id))
    assert (move['api_key_name'], move['note']) == ('MCP test key', _WHY)

    sheet = client.get(
        '/api/v1/stock-moves/export/xlsx', headers=auth_headers_for(mcp_user)
    )
    assert sheet.status_code == 200, sheet.text
    (exported,) = pd.read_excel(BytesIO(sheet.content)).to_dict('records')
    assert (exported['API key'], exported['Note']) == ('MCP test key', _WHY)


def test_a_record_an_assistant_created_names_the_key(
    mcp_tool,
    client: TestClient,
    mcp_user: User,
    mcp_write_key: str,
    shelf: StorageLocation,
) -> None:
    result = mcp_tool(
        mcp_write_key,
        'create_item',
        {'name': 'MCP Basil', 'quantity': 4, 'location_id': str(shelf.id)},
    )
    item_id = result['structuredContent']['id']

    rows = _history(client, mcp_write_key, item_id)
    assert [row['changes']['api_key_name'] for row in rows] == ['MCP test key']
    template_id = client.get(
        f'/api/v1/items/{item_id}', headers=bearer(mcp_write_key)
    ).json()['template_id']
    (move,) = _moves(client, mcp_user, str(UUID(template_id)))
    assert (move['api_key_name'], move['note']) == ('MCP test key', None)


def test_a_persons_own_change_names_no_key(
    client: TestClient, mcp_user: User, mcp_key: str, item: Item
) -> None:
    mcp_user.role = 'admin'
    response = client.patch(
        f'/api/v1/items/{item.id}/quantity',
        json={'quantity': 2},
        headers=auth_headers_for(mcp_user),
    )
    assert response.status_code == 200, response.text

    (row,) = _history(client, mcp_key, str(item.id))
    assert 'api_key_name' not in row['changes']
    (move,) = _moves(client, mcp_user, str(item.template_id))
    assert (move['api_key_name'], move['note']) == (None, None)
