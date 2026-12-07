"""A receipt prints what its order line asked for, not only what this part brought.

A five-kilogram order received as three and then two prints five in the
ordered column of both papers. The receive sheet writes the count into the
document line's expected quantity, so reading that number as the order makes
a signed short delivery look like the whole order.

The order line keeps what was ordered; the printout reads it from there. A
receipt that names no order keeps its expected quantities.
"""

from __future__ import annotations

import re
from typing import Any, cast
from uuid import UUID

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.models.organization import Organization
from app.modules.warehouse.document_pdf_service import render_document_html
from app.modules.warehouse.document_query_service import get_document
from app.modules.warehouse.models import DocumentProfile
from tests.integration._shelf import run_in_async_session


def _confirmed_order(
    client: TestClient,
    headers: dict[str, str],
    *,
    partner_id: Any,
    template_id: Any,
    quantity: int,
) -> dict[str, Any]:
    created = client.post(
        '/api/v1/purchase-orders',
        headers=headers,
        json={
            'partner_id': str(partner_id),
            'lines': [
                {
                    'product_template_id': str(template_id),
                    'quantity_ordered': quantity,
                    'unit_price': '3.00',
                }
            ],
        },
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    po_id = cast(str, created.json()['id'])
    confirmed = client.post(f'/api/v1/purchase-orders/{po_id}/confirm', headers=headers)
    assert confirmed.status_code == status.HTTP_200_OK, confirmed.text
    return cast(dict[str, Any], confirmed.json())


def _post_receipt(
    client: TestClient,
    headers: dict[str, str],
    *,
    partner_id: Any,
    template_id: Any,
    location_id: Any,
    quantity: str,
    order_line_id: str | None,
) -> dict[str, Any]:
    line: dict[str, Any] = {
        'product_template_id': str(template_id),
        'expected_quantity': quantity,
    }
    if order_line_id is not None:
        line['source_po_line_id'] = order_line_id
    posted = client.post(
        '/api/v1/warehouse/documents/post',
        headers=headers,
        json={
            'type': 'IN',
            'partner_id': str(partner_id),
            'target_location_id': str(location_id),
            'lines': [line],
        },
    )
    assert posted.status_code == status.HTTP_201_CREATED, posted.text
    return cast(dict[str, Any], posted.json())


def _printed(
    async_engine_fixture: AsyncEngine,
    org_id: UUID,
    document_id: str,
    *,
    layout: str = 'pl_pz',
    lang: str = 'pl',
) -> str:
    async def _render(session: AsyncSession) -> str:
        document = await get_document(session, org_id, UUID(document_id))
        assert document is not None
        profile = DocumentProfile(name='Printed receipt')
        profile.print_template = layout
        return render_document_html(document, profile, lang=lang)

    return run_in_async_session(async_engine_fixture, _render)


@pytest.mark.integration
class TestThePrintedReceiptSaysWhatWasOrdered:
    @pytest.mark.parametrize(
        ('layout', 'lang'),
        [('pl_pz', 'pl'), ('standard', 'pl')],
    )
    def test_a_part_delivery_prints_the_whole_order_line(
        self,
        layout: str,
        lang: str,
        client: TestClient,
        async_engine_fixture: AsyncEngine,
        po_auth_headers: dict[str, str],
        po_org: Organization,
        po_partner: Any,
        po_template_with_uom: Any,
        po_location: Any,
    ) -> None:
        """Five kilograms ordered, three and then two received."""
        order = _confirmed_order(
            client,
            po_auth_headers,
            partner_id=po_partner.id,
            template_id=po_template_with_uom.id,
            quantity=5,
        )
        order_line_id = order['lines'][0]['id']
        first = _post_receipt(
            client,
            po_auth_headers,
            partner_id=po_partner.id,
            template_id=po_template_with_uom.id,
            location_id=po_location.id,
            quantity='3',
            order_line_id=order_line_id,
        )
        second = _post_receipt(
            client,
            po_auth_headers,
            partner_id=po_partner.id,
            template_id=po_template_with_uom.id,
            location_id=po_location.id,
            quantity='2',
            order_line_id=order_line_id,
        )

        for receipt, arrived in ((first, '3'), (second, '2')):
            html = _printed(
                async_engine_fixture,
                po_org.id,
                receipt['id'],
                layout=layout,
                lang=lang,
            )
            assert re.search(
                rf'>\s*5\s*</td>\s*<td class="right">(?:<strong>)?{arrived}',
                html,
            ), 'the ordered five kilograms did not print beside what arrived'
            assert 'Zamówiono' in html

    @pytest.mark.parametrize(
        ('layout', 'lang'),
        [('pl_pz', 'pl'), ('standard', 'pl')],
    )
    def test_a_receipt_with_no_order_keeps_its_expected_column(
        self,
        layout: str,
        lang: str,
        client: TestClient,
        async_engine_fixture: AsyncEngine,
        po_auth_headers: dict[str, str],
        po_org: Organization,
        po_partner: Any,
        po_template_with_uom: Any,
        po_location: Any,
    ) -> None:
        """A guard: a line with no order prints the document's expected
        quantity, and must keep doing so.
        """
        receipt = _post_receipt(
            client,
            po_auth_headers,
            partner_id=po_partner.id,
            template_id=po_template_with_uom.id,
            location_id=po_location.id,
            quantity='3',
            order_line_id=None,
        )

        html = _printed(
            async_engine_fixture,
            po_org.id,
            receipt['id'],
            layout=layout,
            lang=lang,
        )

        assert 'Zamówiono' in html
        assert re.search(
            r'<td class="right">3</td>\s*<td class="right">(?:<strong>)?3', html
        )

    @pytest.mark.parametrize(
        ('layout', 'lang'),
        [('pl_pz', 'pl'), ('standard', 'pl')],
    )
    def test_an_unordered_line_prints_no_ordered_quantity(
        self,
        layout: str,
        lang: str,
        client: TestClient,
        async_engine_fixture: AsyncEngine,
        po_auth_headers: dict[str, str],
        po_org: Organization,
        po_partner: Any,
        po_template_with_uom: Any,
        po_location: Any,
    ) -> None:
        """A mixed receipt: five ordered kilograms and three nobody ordered."""
        order = _confirmed_order(
            client,
            po_auth_headers,
            partner_id=po_partner.id,
            template_id=po_template_with_uom.id,
            quantity=5,
        )
        posted = client.post(
            '/api/v1/warehouse/documents/post',
            headers=po_auth_headers,
            json={
                'type': 'IN',
                'partner_id': str(po_partner.id),
                'target_location_id': str(po_location.id),
                'lines': [
                    {
                        'product_template_id': str(po_template_with_uom.id),
                        'expected_quantity': '5',
                        'source_po_line_id': order['lines'][0]['id'],
                    },
                    {
                        'product_template_id': str(po_template_with_uom.id),
                        'expected_quantity': '3',
                    },
                ],
            },
        )
        assert posted.status_code == status.HTTP_201_CREATED, posted.text

        html = _printed(
            async_engine_fixture,
            po_org.id,
            posted.json()['id'],
            layout=layout,
            lang=lang,
        )

        assert re.search(
            r'<td class="right">5</td>\s*<td class="right">(?:<strong>)?5', html
        )
        assert re.search(
            r'<td class="right">—</td>\s*<td class="right">(?:<strong>)?3', html
        )
        if layout == 'pl_pz':
            footer = html.rsplit('<tfoot>', 1)[1].split('</tfoot>', 1)[0]
            assert '<td class="right">5</td>' in footer
            assert '<td class="right">8</td>' in footer

    def test_the_order_quantity_counts_once_in_the_totals_row(
        self,
        client: TestClient,
        async_engine_fixture: AsyncEngine,
        po_auth_headers: dict[str, str],
        po_org: Organization,
        po_partner: Any,
        po_template_with_uom: Any,
        po_location: Any,
    ) -> None:
        """One line ordered at five, three arrived: the totals say 5 and 3."""
        order = _confirmed_order(
            client,
            po_auth_headers,
            partner_id=po_partner.id,
            template_id=po_template_with_uom.id,
            quantity=5,
        )
        receipt = _post_receipt(
            client,
            po_auth_headers,
            partner_id=po_partner.id,
            template_id=po_template_with_uom.id,
            location_id=po_location.id,
            quantity='3',
            order_line_id=order['lines'][0]['id'],
        )

        html = _printed(async_engine_fixture, po_org.id, receipt['id'])

        footer = html.rsplit('<tfoot>', 1)[1].split('</tfoot>', 1)[0]
        assert '<td class="right">5</td>' in footer
        assert '<td class="right">3</td>' in footer
