"""The upgrade recounts orders whose receipts named another unit.

``quantity_received`` holds the goods received, counted in the unit its order
line names. A receipt line can name another unit, so the migration reads the
number back from the completed receipts, converts each into the order line's
unit and adds those: an order that received 10 kg against a line of 10000 g
reads 10000. The running readers do the same count when a receipt completes.
"""

from __future__ import annotations

import importlib.util
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.uom import Uom
from app.models.user import User
from app.modules.purchase_orders.models import PurchaseOrder, PurchaseOrderLine
from app.modules.warehouse.models import Document, DocumentLine

pytestmark = pytest.mark.integration

_MIGRATION = (
    Path(__file__).resolve().parents[2]
    / 'migrations'
    / 'versions'
    / 'po_received_unit01_recount_in_order_unit.py'
)


def _load_migration() -> Any:
    spec = importlib.util.spec_from_file_location('po_received_unit01', _MIGRATION)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _order_with_a_wrong_count(
    db: Session,
    *,
    org: Organization,
    user: User,
    template: ProductTemplate,
    order_uom: Uom | None,
    receipt_uom: Uom | None,
    ordered: str,
    wrong_received: str,
    received: str,
    status: str,
    number: str,
) -> tuple[PurchaseOrder, PurchaseOrderLine]:
    """An order line and one completed receipt line in another unit."""
    order = PurchaseOrder(
        organization_id=org.id,
        number=number,
        status=status,
        created_by=user.id,
    )
    db.add(order)
    db.flush()
    line = PurchaseOrderLine(
        purchase_order_id=order.id,
        product_template_id=template.id,
        name=template.name,
        quantity_ordered=Decimal(ordered),
        quantity_received=Decimal(wrong_received),
        uom_id=order_uom.id if order_uom is not None else None,
        line_number=1,
    )
    db.add(line)
    db.flush()
    document = Document(
        organization_id=org.id,
        type='IN',
        number=f'IN-{number}',
        status='COMPLETED',
        created_by=user.id,
    )
    document.lines.append(
        DocumentLine(
            quantity=Decimal(received),
            expected_quantity=Decimal(received),
            done_quantity=Decimal(received),
            product_template_id=template.id,
            source_po_line_id=line.id,
            uom_id=receipt_uom.id if receipt_uom is not None else None,
            line_number=1,
        )
    )
    db.add(document)
    db.flush()
    return order, line


def test_the_upgrade_recounts_mixed_units_and_repairs_the_status(
    db_session: Session,
    h: ModuleTestHelper,
    po_org: Organization,
    po_user: User,
    po_template_with_uom: ProductTemplate,
    po_uom_kg: Uom,
) -> None:
    half, half_line = _order_with_a_wrong_count(
        db_session,
        org=po_org,
        user=po_user,
        template=po_template_with_uom,
        order_uom=po_uom_kg,
        receipt_uom=h.get_uom('g'),
        ordered='10',
        wrong_received='5000',
        received='5000',
        status='COMPLETED',
        number='PO-MIG-HALF',
    )
    whole, whole_line = _order_with_a_wrong_count(
        db_session,
        org=po_org,
        user=po_user,
        template=po_template_with_uom,
        order_uom=h.get_uom('g'),
        receipt_uom=po_uom_kg,
        ordered='10000',
        wrong_received='10',
        received='10',
        status='CONFIRMED',
        number='PO-MIG-WHOLE',
    )

    migration = _load_migration()
    migration._recount(db_session.connection())

    db_session.expire_all()
    db_session.refresh(half_line)
    db_session.refresh(whole_line)
    db_session.refresh(half)
    db_session.refresh(whole)
    assert half_line.quantity_received == Decimal('5')
    assert half.status == 'CONFIRMED'
    assert whole_line.quantity_received == Decimal('10000')
    assert whole.status == 'COMPLETED'


def test_a_receipt_in_the_same_unit_keeps_its_figure(
    db_session: Session,
    po_org: Organization,
    po_user: User,
    po_template_with_uom: ProductTemplate,
    po_uom_kg: Uom,
) -> None:
    """The recount is not a conversion of already-correct rows."""
    order, line = _order_with_a_wrong_count(
        db_session,
        org=po_org,
        user=po_user,
        template=po_template_with_uom,
        order_uom=po_uom_kg,
        receipt_uom=po_uom_kg,
        ordered='10',
        wrong_received='4',
        received='4',
        status='CONFIRMED',
        number='PO-MIG-SAME',
    )

    migration = _load_migration()
    migration._recount(db_session.connection())

    db_session.expire_all()
    db_session.refresh(line)
    db_session.refresh(order)
    assert line.quantity_received == Decimal('4')
    assert order.status == 'CONFIRMED'


def test_a_receipt_whose_unit_cannot_convert_keeps_the_stored_figure(
    db_session: Session,
    po_org: Organization,
    po_user: User,
    po_template_with_uom: ProductTemplate,
    po_uom_kg: Uom,
    h: ModuleTestHelper,
) -> None:
    """Pieces do not become kilograms; the migration does not guess one."""
    order, line = _order_with_a_wrong_count(
        db_session,
        org=po_org,
        user=po_user,
        template=po_template_with_uom,
        order_uom=po_uom_kg,
        receipt_uom=h.get_uom('pcs'),
        ordered='10',
        wrong_received='3',
        received='3',
        status='CONFIRMED',
        number='PO-MIG-PCS',
    )

    migration = _load_migration()
    migration._recount(db_session.connection())

    db_session.expire_all()
    db_session.refresh(line)
    db_session.refresh(order)
    assert line.quantity_received == Decimal('3')
    assert order.status == 'CONFIRMED'


def test_a_line_whose_unit_is_unstated_on_one_side_keeps_the_number_as_written(
    db_session: Session,
    po_org: Organization,
    po_user: User,
    po_template: ProductTemplate,
    po_uom_kg: Uom,
) -> None:
    """A number with no unit on one side is not converted on a guessed one.

    The running readers pass such a figure through, so the recount must read
    the same: a product with no stock unit that received 10 against an order
    line in kilograms still reads 10, not 0.010 from the base gram; a product
    with no stock unit whose order line names no unit either still reads 10,
    not 10 000.
    """
    kg_order, kg_line = _order_with_a_wrong_count(
        db_session,
        org=po_org,
        user=po_user,
        template=po_template,
        order_uom=po_uom_kg,
        receipt_uom=None,
        ordered='10',
        wrong_received='10',
        received='10',
        status='COMPLETED',
        number='PO-MIG-RECEIPT-NO-UNIT',
    )
    unitless_order, unitless_line = _order_with_a_wrong_count(
        db_session,
        org=po_org,
        user=po_user,
        template=po_template,
        order_uom=None,
        receipt_uom=po_uom_kg,
        ordered='10',
        wrong_received='10',
        received='10',
        status='COMPLETED',
        number='PO-MIG-ORDER-NO-UNIT',
    )

    migration = _load_migration()
    migration._recount(db_session.connection())

    db_session.expire_all()
    db_session.refresh(kg_line)
    db_session.refresh(kg_order)
    db_session.refresh(unitless_line)
    db_session.refresh(unitless_order)
    assert kg_line.quantity_received == Decimal('10')
    assert kg_order.status == 'COMPLETED'
    assert unitless_line.quantity_received == Decimal('10')
    assert unitless_order.status == 'COMPLETED'
