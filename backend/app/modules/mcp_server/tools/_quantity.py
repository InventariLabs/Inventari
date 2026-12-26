"""The quantity argument of the write tools: the number meant, or a refusal.

A quantity is stored to three decimals. A finer number would be rounded in silence, and
``1e3`` or ``1_000`` may not be what its writer meant, so neither is accepted, as a text
or as a JSON number.
"""

from __future__ import annotations

import re
from decimal import Decimal
from typing import Annotated

from pydantic import AfterValidator, BeforeValidator, WithJsonSchema

#: The scale and the ceiling of every quantity column: ``numeric(12, 3)``.
_PLACES = 3
_LARGEST = Decimal('999999999.999')

_PLAIN = re.compile(r'\s*-?[0-9]+(\.[0-9]+)?\s*')
#: A number written the way half of the maintained languages write it.
_DECIMAL_COMMA = re.compile(r'\s*-?[0-9]+,[0-9]+\s*')


class QuantityError(ValueError):
    """A quantity refused, by the key of its sentence in the module's catalog.

    Pydantic keeps the exception in the ``ctx`` of its error, where the server finds the
    key.
    """

    def __init__(self, key: str) -> None:
        super().__init__(key)
        self.key = key


class WrittenNumber(float):
    """A JSON number with the literal it was sent as, which a float loses."""

    def __init__(self, literal: str) -> None:
        super().__init__()
        self.literal = literal


def _written_plainly(value: object) -> object:
    if isinstance(value, WrittenNumber):
        value = value.literal
    if isinstance(value, str):
        if _DECIMAL_COMMA.fullmatch(value):
            raise QuantityError('argument_decimal_comma')
        if not _PLAIN.fullmatch(value):
            raise QuantityError('argument_not_a_number')
    elif isinstance(value, bool) or not isinstance(value, int | float | Decimal):
        raise QuantityError('argument_not_a_number')
    return value


def _storable(value: Decimal) -> Decimal:
    """*value* when the store keeps it as it is; a negative one is the tool's to refuse."""
    if abs(value) > _LARGEST:
        raise QuantityError('argument_too_large')
    if value != round(value, _PLACES):
        raise QuantityError('argument_too_many_decimals')
    return value


#: Published as a number alone; a text that is one plain number is still understood.
StockQuantity = Annotated[
    Decimal,
    AfterValidator(_storable),
    BeforeValidator(_written_plainly),
    WithJsonSchema({'type': 'number'}),
]
