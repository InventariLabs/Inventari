"""An order's totals are the sums of the amounts its lines print.

A line's net is rounded to money and its tax is charged on that rounded net.
An order's net, VAT and gross are the sums of those rounded line amounts, so
the form, the saved order, the list, the order page and the printout show one
set of numbers and the lines add up to the footer. A receipt made from the
order keeps the same rule, so the warehouse books what the order stated.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.modules.purchase_orders._po_render_context import build_po_context
from app.modules.purchase_orders.models import PurchaseOrder
from app.modules.purchase_orders.po_pdf_service import _svc
from app.modules.warehouse.tests.integration._documents import complete_document

pytestmark = pytest.mark.integration

URL = '/api/v1/purchase-orders'

TOTALS = {
    'total_net': Decimal('774.00'),
    'total_tax': Decimal('178.03'),
    'total_gross': Decimal('952.03'),
}

#: The order from the report: two lines whose tax lands on a half-grosz.
LINES: list[dict[str, Any]] = [
    {
        'name': 'Ethiopia',
        'quantity_ordered': '5',
        'unit_price': '78.90',
        'tax_rate': '23',
    },
    {
        'name': 'Colombia',
        'quantity_ordered': '3',
        'unit_price': '64.50',
        'tax_rate': '23',
    },
    {'name': 'Syrup', 'quantity_ordered': '6', 'unit_price': '23.50', 'tax_rate': '23'},
    {
        'name': 'Filters',
        'quantity_ordered': '500',
        'unit_price': '0.09',
        'tax_rate': '23',
    },
]

#: Each line's rounded net, tax and gross, as the screens print them.
LINE_AMOUNTS = [
    (Decimal('394.50'), Decimal('90.74'), Decimal('485.24')),
    (Decimal('193.50'), Decimal('44.51'), Decimal('238.01')),
    (Decimal('141.00'), Decimal('32.43'), Decimal('173.43')),
    (Decimal('45.00'), Decimal('10.35'), Decimal('55.35')),
]


def _create_order(
    client: TestClient,
    headers: dict[str, str],
    partner_id: Any,
    lines: list[dict[str, Any]],
) -> dict[str, Any]:
    response = client.post(
        URL,
        headers=headers,
        json={'partner_id': str(partner_id), 'lines': lines},
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return cast(dict[str, Any], response.json())


def _assert_totals(shown: dict[str, Any]) -> None:
    for field, expected in TOTALS.items():
        assert Decimal(shown[field]) == expected, (field, shown[field])


def _list_row(
    client: TestClient, headers: dict[str, str], po_id: str
) -> dict[str, Any]:
    listing = client.get(URL, headers=headers)
    assert listing.status_code == status.HTTP_200_OK, listing.text
    return next(row for row in listing.json()['items'] if row['id'] == po_id)


def test_the_saved_order_the_list_and_the_printout_show_one_set_of_totals(
    client: TestClient,
    db_session: Session,
    po_auth_headers: dict[str, str],
    po_partner: Any,
) -> None:
    made = _create_order(client, po_auth_headers, po_partner.id, LINES)
    _assert_totals(made)

    card = client.get(f'{URL}/{made["id"]}', headers=po_auth_headers)
    assert card.status_code == status.HTTP_200_OK, card.text
    _assert_totals(card.json())

    _assert_totals(_list_row(client, po_auth_headers, made['id']))

    db_session.expire_all()
    po = db_session.scalars(
        select(PurchaseOrder).where(PurchaseOrder.id == made['id'])
    ).one()
    context = build_po_context(po, 'en')

    assert [context[field] for field in TOTALS] == list(TOTALS.values())
    rows = context['lines']
    assert [(row['net'], row['tax'], row['gross']) for row in rows] == LINE_AMOUNTS
    assert sum((row['gross'] for row in rows), Decimal('0.00')) == TOTALS['total_gross']

    html = _svc.render_filesystem_template('po_standard.html', context)
    assert '952.03' in html
    assert '238.01' in html
    assert '238.00' not in html


def test_an_order_line_priced_per_millilitre_multiplies_the_full_rate(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_partner: Any,
) -> None:
    """6000 ml at 0.01998 is 119.88 net; a two-place rate would say 120.00."""
    made = _create_order(
        client,
        po_auth_headers,
        po_partner.id,
        [
            {
                'name': 'Rapeseed oil',
                'quantity_ordered': '6000',
                'unit_price': '0.01998',
                'tax_rate': '23',
            }
        ],
    )

    assert (
        Decimal(made['total_net']),
        Decimal(made['total_tax']),
        Decimal(made['total_gross']),
    ) == (Decimal('119.88'), Decimal('27.57'), Decimal('147.45'))


def test_a_receipt_made_from_the_order_books_the_same_totals(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_org: Organization,
    po_partner: Any,
    po_location: Any,
    h: ModuleTestHelper,
) -> None:
    uoms = {symbol: h.get_uom(symbol) for symbol in ('kg', 'l', 'pcs')}
    templates = [
        h.create_template(po_org, name=name, uom_id=uoms[unit].id)
        for name, unit in (
            ('Ethiopia', 'kg'),
            ('Colombia', 'kg'),
            ('Syrup', 'l'),
            ('Filters', 'pcs'),
        )
    ]
    lines = [
        {
            **line,
            'product_template_id': str(template.id),
            'uom_id': str(uoms[unit].id),
        }
        for line, template, unit in zip(
            LINES, templates, ('kg', 'kg', 'l', 'pcs'), strict=True
        )
    ]
    made = _create_order(client, po_auth_headers, po_partner.id, lines)
    confirmed = client.post(f'{URL}/{made["id"]}/confirm', headers=po_auth_headers)
    assert confirmed.status_code == status.HTTP_200_OK, confirmed.text

    receipt = client.post(
        f'{URL}/{made["id"]}/create-receipt',
        headers=po_auth_headers,
        json={'target_location_id': str(po_location.id)},
    )
    assert receipt.status_code == status.HTTP_201_CREATED, receipt.text
    completed = complete_document(client, po_auth_headers, receipt.json()['id'])

    _assert_totals(completed)
    assert [
        (
            Decimal(line['line_value']),
            Decimal(line['line_tax']),
            Decimal(line['line_gross']),
        )
        for line in completed['lines']
    ] == LINE_AMOUNTS
