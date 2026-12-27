"""A link in a customer's mailbox opens whatever the release issuing it was.

The row is written here byte for byte as such a release left it, not by the
functions that write one now.
"""

from __future__ import annotations

import hashlib
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.modules.order_link.models import OrderLink
from app.modules.order_link.tests.conftest import API

from ._page import read

pytestmark = [pytest.mark.integration]


class TestALinkAlreadySent:
    def test_it_opens_the_page_and_is_copied_unchanged(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        sales_org: Organization,
        headers: dict[str, str],
        customer: Partner,
        trading: dict[str, Any],
    ) -> None:
        token = 'mM2c1u-an-address-in-somebodys-mailbox_9QeZ'
        h.db.add(
            OrderLink(
                organization_id=sales_org.id,
                partner_id=customer.id,
                token_sha256=hashlib.sha256(token.encode()).hexdigest(),
                token_sealed=core_api.secrets.encrypt_for_module('order_link', token),
                status='ACTIVE',
            )
        )
        h.db.commit()

        page = read(client, token)
        copied = client.post(f'{API}/partners/{customer.id}/link/copy', headers=headers)

        assert page['status'] == 'live'
        assert copied.json()['url'].endswith(f'/public/order#{token}')
