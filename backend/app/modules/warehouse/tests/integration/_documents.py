"""Take a warehouse document through its states the way the screens do: over the API.

Every helper and fixture in this suite that needs a document created,
confirmed or completed sends the request through here, so the requests and
the answer each step owes are written once. A test that is *about* one of
these endpoints sends its own request and asserts what it expects.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any, NamedTuple, Protocol, cast

from fastapi import status
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization import Organization
from app.models.user import User
from app.modules.warehouse.models import Document, DocumentLine, DocumentStatus

DOCUMENTS = '/api/v1/warehouse/documents'

#: The completion body that answers no line itself: each line stands as the
#: scanning session wrote it, and a line no session answered is refused
#: instead of booked in full. The endpoint reads it as it reads no body.
AS_SCANNED: dict[str, Any] = {}


def create_document(
    client: TestClient, headers: dict[str, str], payload: dict[str, Any]
) -> dict[str, Any]:
    """Create a draft from *payload*; returns the document the API answered with."""
    response = client.post(DOCUMENTS, headers=headers, json=payload)
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return cast(dict[str, Any], response.json())


def ask_to_create_confirmed(
    client: TestClient, headers: dict[str, str], payload: dict[str, Any]
) -> Response:
    """Create and confirm in one request, as the phone does; its answer unchecked."""
    return client.post(
        DOCUMENTS, headers=headers, params={'confirm': True}, json=payload
    )


def confirm_document(
    client: TestClient, headers: dict[str, str], document_id: Any
) -> dict[str, Any]:
    """Confirm a draft; returns the confirmed document."""
    response = client.patch(f'{DOCUMENTS}/{document_id}/confirm', headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    return cast(dict[str, Any], response.json())


def ask_to_confirm(
    client: TestClient, headers: dict[str, str], document_id: Any
) -> Response:
    """Send the confirmation and hand back its answer unchecked, refusal or not."""
    return client.patch(f'{DOCUMENTS}/{document_id}/confirm', headers=headers)


def ask_to_complete(
    client: TestClient,
    headers: dict[str, str],
    document_id: Any,
    body: dict[str, Any] | None = None,
) -> Response:
    """Send the completion, as planned unless *body* says otherwise, unchecked.

    As planned books every unanswered line in full; a test of what a
    session counted passes :data:`AS_SCANNED`. The answer is handed back as
    it came, so a test can assert a refusal itself instead of tripping on an
    assertion here.
    """
    return client.patch(
        f'{DOCUMENTS}/{document_id}/complete',
        headers=headers,
        json={'complete_as_planned': True} if body is None else body,
    )


class _Caller(Protocol):
    """An asynchronous client that fails on a refusal and returns the body."""

    async def call(self, method: str, url: str, **kwargs: Any) -> Any: ...


async def send_draft(caller: _Caller, payload: dict[str, Any]) -> str:
    """Create a draft from *payload* through *caller*; returns its id."""
    made = await caller.call('POST', DOCUMENTS, json=payload)
    return str(made['id'])


async def send_confirmation(caller: _Caller, document_id: str) -> None:
    await caller.call('PATCH', f'{DOCUMENTS}/{document_id}/confirm')


def complete_document(
    client: TestClient,
    headers: dict[str, str],
    document_id: Any,
    body: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Complete a confirmed document, as planned unless *body* says otherwise."""
    response = ask_to_complete(client, headers, document_id, body)
    assert response.status_code == status.HTTP_200_OK, response.text
    return cast(dict[str, Any], response.json())


class Completion(NamedTuple):
    """What the completion of :func:`run_document` answered."""

    status_code: int
    id: str
    text: str


def run_document(
    client: TestClient, headers: dict[str, str], payload: dict[str, Any]
) -> Completion:
    """Create and confirm a document from *payload*, then ask to complete it.

    Creation and confirmation must succeed; the completion is handed back
    unchecked, so a test can assert a refusal itself.
    """
    document_id = str(create_document(client, headers, payload)['id'])
    confirm_document(client, headers, document_id)
    response = ask_to_complete(client, headers, document_id)
    return Completion(response.status_code, document_id, response.text)


#: One line of :func:`add_completed_document`: ``quantity`` and ``done_quantity``.
LineSpec = dict[str, Decimal | str]


async def add_completed_document(
    db: AsyncSession,
    org: Organization,
    user: User,
    *,
    doc_type: str,
    line_specs: list[LineSpec],
    status: str = DocumentStatus.COMPLETED.value,
    source_location_id: uuid.UUID | None = None,
    target_location_id: uuid.UUID | None = None,
) -> Document:
    """A document row with its lines, written straight to *db* for a service test."""
    document = Document(
        organization_id=org.id,
        type=doc_type,
        number=f'{doc_type}-{uuid.uuid4().hex[:8]}',
        status=status,
        source_location_id=source_location_id,
        target_location_id=target_location_id,
        created_by=user.id,
    )
    for number, spec in enumerate(line_specs, start=1):
        document.lines.append(
            DocumentLine(
                quantity=Decimal(str(spec['quantity'])),
                expected_quantity=Decimal(str(spec['quantity'])),
                done_quantity=Decimal(str(spec['done_quantity'])),
                line_number=number,
            )
        )
    db.add(document)
    await db.flush()
    return document
