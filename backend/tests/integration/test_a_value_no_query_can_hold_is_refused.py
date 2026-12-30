"""A number or a date past what the database or the label can hold is refused.

The answer is a client error with a code, never an internal one.
"""

from __future__ import annotations

from datetime import date
from typing import Any
from uuid import uuid4

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.main import app
from app.models.item import Item
from app.models.storage_location import StorageLocation
from app.models.user import User

pytestmark = pytest.mark.integration

PAST_64_BITS = str(2**64)


def _paged_reads() -> list[tuple[str, str]]:
    """Every list without a path parameter that takes an offset."""
    return sorted(
        (path, parameter['name'])
        for path, operations in app.openapi()['paths'].items()
        if '{' not in path
        for parameter in operations.get('get', {}).get('parameters', [])
        if parameter['name'] in {'offset', 'skip'}
    )


def _assert_refused(response: Any) -> None:
    assert 400 <= response.status_code < 500, response.text
    detail = response.json()['detail']
    codes = (
        [entry.get('code') or entry.get('type') for entry in detail]
        if (isinstance(detail, list))
        else [detail['code']]
    )
    assert all(codes), response.text


@pytest.mark.usefixtures('frozen_clock')
@pytest.mark.parametrize(('path', 'name'), _paged_reads())
def test_an_offset_past_the_database_is_never_a_server_error(
    client: TestClient,
    db_session: Session,
    test_user: User,
    test_storage_location: StorageLocation,
    auth_headers: dict[str, str],
    path: str,
    name: str,
) -> None:
    """A list sliced in Python is empty; a refusal names the value."""
    test_user.is_superuser = True
    db_session.commit()
    # Stock as of a date answers only once there is history to read.
    received = client.post(
        '/api/v1/items',
        headers=auth_headers,
        json={
            'name': 'Flour',
            'quantity': 1,
            'location_id': str(test_storage_location.id),
        },
    )
    assert received.status_code == status.HTTP_201_CREATED, received.text
    required = {
        'template_id': str(uuid4()),
        'as_of': date.today().isoformat(),
        'date_from': '2026-01-01',
        'date_to': '2026-01-31',
    }

    response = client.get(
        path, headers=auth_headers, params={**required, name: PAST_64_BITS}
    )

    assert response.status_code < 500, response.text
    if response.is_error:
        assert response.json()['detail']['code'] == 'VALUE_OUT_OF_RANGE'


def test_the_refused_offset_has_a_code(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    response = client.get(
        '/api/v1/items', headers=auth_headers, params={'offset': PAST_64_BITS}
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert response.json()['detail']['code'] == 'VALUE_OUT_OF_RANGE'


@pytest.mark.parametrize('days', ['9999999', '-9999999'])
@pytest.mark.parametrize('path', ['/api/v1/items', '/api/v1/items/export/xlsx'])
def test_an_expiry_window_past_the_calendar_is_refused(
    client: TestClient, auth_headers: dict[str, str], path: str, days: str
) -> None:
    response = client.get(
        path,
        headers={**auth_headers, 'Accept-Language': 'pl'},
        params={'expiring_days': days},
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'VALUE_OUT_OF_RANGE'
    assert detail['message'].startswith('Któraś z wartości')


def test_an_expiry_window_of_a_century_is_searched(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    response = client.get(
        '/api/v1/items', headers=auth_headers, params={'expiring_days': '36500'}
    )

    assert response.status_code == status.HTTP_200_OK, response.text


@pytest.mark.parametrize('bound', ['since', 'until'])
@pytest.mark.parametrize(
    'moment', ['9999-12-31T23:59:59-12:00', '9999-12-31', '0001-01-01T00:00:00+12:00']
)
@pytest.mark.parametrize('path', ['/api/v1/audit-log', '/api/v1/stock-moves'])
def test_a_date_at_the_end_of_the_calendar_is_not_a_server_error(
    client: TestClient,
    auth_headers: dict[str, str],
    path: str,
    bound: str,
    moment: str,
) -> None:
    response = client.get(path, headers=auth_headers, params={bound: moment})

    assert response.status_code < 500, response.text


@pytest.mark.parametrize(
    'params',
    [
        {'height': 'NaN'},
        {'width': 'NaN'},
        {'height': 'inf'},
        {'width': '1000000'},
        {'base_url': 'https://example.com/' + 'a' * 5000},
    ],
    ids=['height-nan', 'width-nan', 'height-inf', 'width-huge', 'base-url-long'],
)
def test_a_label_that_cannot_be_drawn_is_refused(
    client: TestClient,
    db_session: Session,
    test_storage_location: StorageLocation,
    auth_headers: dict[str, str],
    params: dict[str, str],
) -> None:
    test_storage_location.short_code = 'FREEZER-1'
    db_session.commit()
    url = f'/api/v1/locations/{test_storage_location.id}/print'
    drawn = client.get(url, headers=auth_headers)
    assert drawn.status_code == status.HTTP_200_OK, drawn.text

    response = client.get(url, headers=auth_headers, params=params)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, response.text


def test_a_sheet_of_labels_takes_no_longer_an_address(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    response = client.get(
        '/api/v1/labels/pool/export/png',
        headers=auth_headers,
        params={'base_url': 'https://example.com/' + 'a' * 5000},
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, response.text


@pytest.mark.parametrize('unit', [None, 'kg'])
@pytest.mark.parametrize('added', ['1e30', '999999999.999'])
def test_more_than_a_record_can_hold_is_not_added(
    client: TestClient,
    db_session: Session,
    h: ModuleTestHelper,
    test_item: Item,
    auth_headers: dict[str, str],
    added: str,
    unit: str | None,
) -> None:
    if unit:
        test_item.uom_id = h.get_uom(unit).id
        db_session.commit()

    response = client.patch(
        f'/api/v1/items/{test_item.id}/add',
        headers=auth_headers,
        json={'quantity': added},
    )

    _assert_refused(response)
    db_session.refresh(test_item)
    assert test_item.quantity == 2
