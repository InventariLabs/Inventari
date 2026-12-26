"""The handover document names an assistant that issued an asset, without an address."""

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.user import ASSISTANT_EMAIL_DOMAIN, UNUSABLE_HASH, User

from ...models import EquipmentAssignment


def _protocol_of_a_checkout_by(
    client: TestClient,
    db_session: Session,
    headers: dict[str, str],
    item: Item,
    issuer: User,
) -> str:
    created = client.post(
        '/api/v1/equipment/assignments',
        headers=headers,
        json={'item_id': str(item.id), 'assigned_to_name': 'Jan Kowalski'},
    )
    assert created.status_code == status.HTTP_201_CREATED
    assignment = db_session.get_one(EquipmentAssignment, created.json()['id'])
    assignment.checked_out_by = issuer.id
    db_session.commit()

    rendered = client.get(
        f'/api/v1/equipment/assignments/{assignment.id}/protocol/html',
        headers=headers,
    )
    assert rendered.status_code == status.HTTP_200_OK
    return rendered.text


@pytest.mark.integration
@pytest.mark.parametrize(
    ('full_name', 'printed'),
    [('Stock bot (assistant)', 'Stock bot (assistant)'), (None, 'Assistant')],
)
def test_an_assistant_is_named_and_its_address_is_not_printed(
    client: TestClient,
    db_session: Session,
    h: ModuleTestHelper,
    eq_org: Organization,
    eq_auth_headers: dict[str, str],
    eq_item: Item,
    full_name: str | None,
    printed: str,
) -> None:
    assistant = h.create_user(
        eq_org, email=f'assistant-1@{ASSISTANT_EMAIL_DOMAIN}', role='viewer'
    )
    assistant.is_assistant = True
    assistant.hashed_password = UNUSABLE_HASH
    assistant.full_name = full_name
    db_session.commit()

    html = _protocol_of_a_checkout_by(
        client, db_session, eq_auth_headers, eq_item, assistant
    )

    assert ASSISTANT_EMAIL_DOMAIN not in html
    assert f'<td>{printed} </td>' in html
    assert f'({printed})</div>' in html


@pytest.mark.integration
def test_a_person_is_printed_with_the_address(
    client: TestClient,
    db_session: Session,
    eq_auth_headers: dict[str, str],
    eq_user: User,
    eq_item: Item,
) -> None:
    eq_user.full_name = 'Anna Nowak'
    db_session.commit()

    html = _protocol_of_a_checkout_by(
        client, db_session, eq_auth_headers, eq_item, eq_user
    )

    assert '<td>Anna Nowak (equipment@example.com)</td>' in html
