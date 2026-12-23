"""The quantity argument of the write tools: the number meant, or a refusal.

A quantity is stored to three decimals and counted by people. A finer number
would be rounded in silence, and ``1e3`` or ``1_000`` reads as a number to a
parser where its writer may have meant something else, so neither is accepted,
as a text or as a JSON number.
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

    Pydantic keeps the exception in the ``ctx`` of the error it reports, so the
    server words the refusal from it.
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


#: Published as a number alone: a client that sends a text is still understood
#: when the text is one plain number, but a number is what it is asked for.
StockQuantity = Annotated[
    Decimal,
    AfterValidator(_storable),
    BeforeValidator(_written_plainly),
    WithJsonSchema({'type': 'number'}),
]
