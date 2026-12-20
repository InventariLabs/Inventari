"""A line says it is partly reserved only while something is held for it.

A line with part of its goods gone out and nothing held for the rest read
"Partly reserved" beside "0 reserved".
"""

from decimal import Decimal

from app.modules.sales._state import reserve_state
from app.modules.sales.models import SalesOrderLine


def _line(reserved: str, shipped: str) -> SalesOrderLine:
    return SalesOrderLine(
        is_stock=True,
        quantity=Decimal('10'),
        quantity_reserved=Decimal(reserved),
        quantity_shipped=Decimal(shipped),
        quantity_returned=Decimal('0'),
    )


def test_a_partly_shipped_line_with_nothing_held_is_not_reserved() -> None:
    assert reserve_state(_line('0', '4')) == 'none'


def test_what_is_held_beside_what_left_is_a_part() -> None:
    assert reserve_state(_line('2', '4')) == 'partial'


def test_held_and_shipped_together_covering_the_line_is_full() -> None:
    assert reserve_state(_line('6', '4')) == 'full'
