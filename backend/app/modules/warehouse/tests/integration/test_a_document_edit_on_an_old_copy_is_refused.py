"""A draft edited on an old copy is refused, not written over the newer one.

A document counts its writes in ``version`` and the API sends that number as
the ETag. An edit naming the copy it was made on (``If-Match``) is refused
with 409 ``EDIT_CONFLICT`` once somebody else has saved; an edit naming no
copy is applied as it always was. Every edit moves the version, the lines
alone too: they live in rows of their own, and a form opened before an edit
of the lines must not save over it. That holds for a line's shelf and a
module's fields on a line as much as for the edit form's own save.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.warehouse.tests.integration._documents import (
    DOCUMENTS,
    create_document,
)

pytestmark = pytest.mark.integration


@pytest.fixture
def draft(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    doc_template: ProductTemplate,
) -> dict[str, Any]:
    return create_document(
        client,
        doc_auth_headers,
        {
            'type': 'IN',
            'partner_id': str(doc_partner.id),
            'target_location_id': str(doc_target_location.id),
            'scheduled_date': '2026-04-01',
            'lines': [
                {'product_template_id': str(doc_template.id), 'expected_quantity': '2'}
            ],
        },
    )


def _put(
    client: TestClient,
    headers: dict[str, str],
    doc_id: str,
    payload: dict[str, Any],
    if_match: str | None = None,
) -> Any:
    if if_match is not None:
        headers = {**headers, 'If-Match': if_match}
    return client.put(f'{DOCUMENTS}/{doc_id}', headers=headers, json=payload)


def test_the_document_is_sent_with_its_version_as_the_etag(
    client: TestClient, doc_auth_headers: dict[str, str], draft: dict[str, Any]
) -> None:
    response = client.get(f'{DOCUMENTS}/{draft["id"]}', headers=doc_auth_headers)

    assert response.status_code == status.HTTP_200_OK
    assert response.headers['ETag'] == f'"{draft["version"]}"'
    assert response.json()['version'] == draft['version']


def test_two_edits_of_one_copy_the_first_lands_and_the_second_is_refused(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    draft: dict[str, Any],
    doc_user: User,
) -> None:
    copy = f'"{draft["version"]}"'

    first = _put(client, doc_auth_headers, draft['id'], {'notes': 'first'}, copy)
    second = _put(client, doc_auth_headers, draft['id'], {'notes': 'second'}, copy)

    assert first.status_code == status.HTTP_200_OK, first.text
    assert first.headers['ETag'] == f'"{first.json()["version"]}"'
    assert first.json()['version'] > draft['version']
    assert second.status_code == status.HTTP_409_CONFLICT, second.text
    detail = second.json()['detail']
    assert detail['code'] == 'EDIT_CONFLICT'
    assert detail['current_version'] == first.json()['version']
    assert detail['changed_by'] == str(doc_user.id)
    now = client.get(f'{DOCUMENTS}/{draft["id"]}', headers=doc_auth_headers)
    assert now.json()['notes'] == 'first'


def test_an_edit_of_the_lines_alone_moves_the_version(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    draft: dict[str, Any],
    doc_template: ProductTemplate,
) -> None:
    lines = [{'product_template_id': str(doc_template.id), 'expected_quantity': '5'}]

    edited = _put(client, doc_auth_headers, draft['id'], {'lines': lines})
    late = _put(
        client,
        doc_auth_headers,
        draft['id'],
        {'notes': 'late'},
        f'"{draft["version"]}"',
    )

    assert edited.status_code == status.HTTP_200_OK, edited.text
    assert edited.json()['version'] > draft['version']
    assert late.status_code == status.HTTP_409_CONFLICT, late.text


def test_a_line_s_shelf_named_after_the_copy_was_read_refuses_its_save(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    draft: dict[str, Any],
    doc_target_location: StorageLocation,
) -> None:
    line_id = draft['lines'][0]['id']

    named = client.patch(
        f'{DOCUMENTS}/{draft["id"]}/lines/{line_id}',
        headers=doc_auth_headers,
        json={'target_location_id': str(doc_target_location.id)},
    )
    late = _put(
        client,
        doc_auth_headers,
        draft['id'],
        {'notes': 'late'},
        f'"{draft["version"]}"',
    )

    assert named.status_code == status.HTTP_200_OK, named.text
    assert named.json()['version'] > draft['version']
    assert late.status_code == status.HTTP_409_CONFLICT, late.text


def test_a_module_s_line_fields_written_after_the_copy_was_read_refuse_its_save(
    client: TestClient, doc_auth_headers: dict[str, str], draft: dict[str, Any]
) -> None:
    line_id = draft['lines'][0]['id']

    written = client.put(
        f'{DOCUMENTS}/{draft["id"]}/lines/{line_id}/meta-data/lot_certificates',
        headers=doc_auth_headers,
        json={'certificate': 'C-1'},
    )
    late = _put(
        client,
        doc_auth_headers,
        draft['id'],
        {'notes': 'late'},
        f'"{draft["version"]}"',
    )

    assert written.status_code == status.HTTP_200_OK, written.text
    assert written.json()['version'] > draft['version']
    assert late.status_code == status.HTTP_409_CONFLICT, late.text


def test_an_edit_naming_no_copy_is_applied_over_a_newer_one(
    client: TestClient, doc_auth_headers: dict[str, str], draft: dict[str, Any]
) -> None:
    """The contract is additive: a client that never read an ETag is not refused."""
    _put(
        client,
        doc_auth_headers,
        draft['id'],
        {'notes': 'newer'},
        f'"{draft["version"]}"',
    )

    response = _put(client, doc_auth_headers, draft['id'], {'notes': 'no copy'})

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()['notes'] == 'no copy'
