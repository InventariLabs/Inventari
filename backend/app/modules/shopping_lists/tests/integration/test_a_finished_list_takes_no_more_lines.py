"""A finished list takes no more changes to its lines.

The page hides the tick, the quantity and the delete on a completed or
archived list and says nothing there can be changed. The server holds the
same rule: every endpoint that adds, edits, ticks or removes a line asks
``_require_writable_list`` first, so a stale tab or an API client gets the
refusal the screen promised instead of a write the frozen list accepted.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.user import User
from app.modules.shopping_lists.models import ShoppingList, ShoppingListItem

pytestmark = pytest.mark.integration


@pytest.fixture(params=['completed', 'archived'])
def finished_list(
    request: pytest.FixtureRequest, db_session: Session, test_user: User
) -> ShoppingList:
    shopping_list = ShoppingList(
        organization_id=test_user.organization_id,
        created_by=test_user.id,
        name='A finished list',
        status=request.param,
    )
    db_session.add(shopping_list)
    db_session.commit()
    db_session.refresh(shopping_list)
    return shopping_list


@pytest.fixture
def line(
    db_session: Session, finished_list: ShoppingList, test_category: Any
) -> ShoppingListItem:
    item = ShoppingListItem(
        shopping_list_id=finished_list.id,
        name='Leeks',
        quantity=2,
        category_id=test_category.id,
        priority=0,
    )
    db_session.add(item)
    db_session.commit()
    db_session.refresh(item)
    return item


@pytest.mark.parametrize(
    'method, path, body',
    [
        pytest.param('PUT', 'items/{line}', {'quantity': 900}, id='edit a line'),
        pytest.param('PATCH', 'items/{line}/purchase', None, id='tick a line'),
        pytest.param('PATCH', 'items/{line}/unpurchase', None, id='untick a line'),
        pytest.param('DELETE', 'items/{line}', None, id='delete a line'),
        pytest.param('DELETE', 'items/purchased', None, id='clear the ticked lines'),
        pytest.param('POST', 'suggestions/add-all', None, id='add the suggestions'),
    ],
)
def test_a_change_to_the_lines_of_a_finished_list_is_refused(
    client: TestClient,
    auth_headers: dict[str, str],
    finished_list: ShoppingList,
    line: ShoppingListItem,
    method: str,
    path: str,
    body: dict[str, Any] | None,
) -> None:
    url = f'/api/v1/shopping-lists/{finished_list.id}/{path.format(line=line.id)}'

    response = client.request(method, url, json=body, headers=auth_headers)

    assert response.status_code == status.HTTP_409_CONFLICT, response.text
    assert response.json()['detail']['code'] == 'SHOPPING_LIST_NOT_EDITABLE'
