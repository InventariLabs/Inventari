"""The invoice record's shape is frozen: programs outside read it by these names.

The snapshot holds the version's fields and types, the event's fields and the CSV's
columns. A change a reader would notice needs a new ``INVOICE_SHAPE_VERSION`` and a
snapshot of its own. A test run may not write into the module tree, so a new snapshot
is printed by the failure message: save it as the new version's file and review it.
"""

from __future__ import annotations

import json
import uuid
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any

from app.modules.sales._invoice import CSV_COLUMNS, Shipment, build_record
from app.modules.sales.events import SalesInvoiceReadyPayload
from app.modules.sales.models import SalesOrder, SalesOrderLine
from app.modules.sales.schemas import INVOICE_SHAPE_VERSION, InvoiceRecordData

_SNAPSHOT = (
    Path(__file__).parent.parent
    / 'snapshots'
    / f'invoice_record_v{INVOICE_SHAPE_VERSION}.json'
)


def _bare(node: Any) -> Any:
    """A JSON schema without its prose, which may be reworded freely."""
    if isinstance(node, dict):
        return {
            key: _bare(value)
            for key, value in node.items()
            if key not in ('title', 'description')
        }
    if isinstance(node, list):
        return [_bare(value) for value in node]
    return node


def _shape() -> dict[str, Any]:
    return {
        'record': _bare(InvoiceRecordData.model_json_schema(mode='serialization')),
        'event': _bare(SalesInvoiceReadyPayload.model_json_schema()),
        'csv_columns': list(CSV_COLUMNS),
    }


def test_the_record_has_the_shape_of_its_version() -> None:
    shape = _shape()

    assert _SNAPSHOT.exists() and shape == json.loads(
        _SNAPSHOT.read_text(encoding='utf-8')
    ), f'the shape of {_SNAPSHOT.name} changed:\n{json.dumps(shape, indent=2)}'


def test_a_line_with_no_rate_travels_as_zero_with_the_reason() -> None:
    line = SalesOrderLine(
        id=uuid.uuid4(),
        line_number=1,
        name='Delivery',
        is_stock=False,
        quantity=Decimal('1'),
        unit_price=Decimal('15'),
        tax_rate=None,
    )
    order = SalesOrder(number='SO/1', exchange_rate=None)

    record = build_record(
        order,
        [(line, Decimal('1'))],
        partner=None,
        codes={},
        units={},
        currency='EUR',
        shipment=Shipment(document_id=None, number=None, shipped_on=date(2026, 1, 2)),
    )

    (written,) = record.model_dump(mode='json')['lines']
    assert written['tax_rate_percent'] == '0.00'
    assert written['tax_zero_reason'] == 'not_charged'
    assert written['gross'] == '15.00'
